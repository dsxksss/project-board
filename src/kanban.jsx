import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GripVertical, Plus } from 'lucide-react';
import { Button } from './arc/button/button';
import { ScrollArea } from './arc/scroll-area/scroll-area';
import { beginKanbanDrag } from './kanban-drag';

const ORDER_KEY = 'project-board:kanban-order';

function loadOrder() {
  try {
    const ids = JSON.parse(localStorage.getItem(ORDER_KEY));
    if (Array.isArray(ids)) return ids.filter(id => typeof id === 'string');
  } catch {}
  return [];
}

function orderTasks(tasks, order) {
  const ranks = new Map(order.map((id,index) => [id,index]));
  return [...tasks].sort((a,b) => (ranks.get(a.id) ?? order.length) - (ranks.get(b.id) ?? order.length));
}

function placeTask(tasks, order, id, cards, index) {
  const ids = orderTasks(tasks,order).map(task=>task.id).filter(item=>item!==id);
  const target = cards[index] ? ids.indexOf(cards[index].id)
    : cards.length ? ids.indexOf(cards.at(-1).id) + 1 : ids.length;
  ids.splice(target < 0 ? ids.length : target, 0, id);
  return ids;
}

const CardContent = memo(function CardContent({task, lane, renderTask}) {
  return renderTask(task,lane);
});

const KanbanCard = memo(function KanbanCard({task, lane, title, renderTask, lifted, disabled, instructions}) {
  return <div className="lane-task" data-task-id={task.id} data-lifted={lifted || undefined}>
    <CardContent task={task} lane={lane} renderTask={renderTask}/>
    {!disabled && <button className="task-grip" type="button" data-grip={task.id}
      aria-label={'移动 '+title} aria-describedby={instructions}>
      <GripVertical aria-hidden="true"/>
    </button>}
  </div>;
});

function Landing({height, title}) {
  return <div className="lane-landing" data-keyboard="true" style={{height}} aria-hidden="true">
    {title}
  </div>;
}

const LaneCards = memo(function LaneCards({lane, cards, liftedId, target, placeholderHeight, placeholderTitle, disabled, instructions, titleOf, renderTask}) {
  const rows = cards.map(task=><KanbanCard key={task.id} task={task} lane={lane} title={titleOf(task)}
    lifted={task.id===liftedId} disabled={disabled}
    instructions={instructions} renderTask={renderTask}/>);
  if (target !== null) {
    const before = cards.filter(task=>task.id!==liftedId)[target];
    rows.splice(before ? cards.indexOf(before) : rows.length,0,
      <Landing key="landing" height={placeholderHeight} title={placeholderTitle}/>);
  }
  return rows;
});

const Lane = memo(function Lane({lane, cards, target, onNew, ...dragProps}) {
  return <section aria-label={lane.name} className="lane" data-lane-id={lane.id} data-tone={lane.color}
    data-target={target !== null || undefined}>
    <div className="lane-head"><span className={'stage-mark '+lane.color}/><h2>{lane.name}</h2><span className="lane-count">{cards.length}</span></div>
    <div className="lane-cards">
      <LaneCards lane={lane} cards={cards} target={target} {...dragProps}/>
      <Button type="button" size="sm" variant="ghost" className="lane-add" onClick={()=>onNew(lane.stages[0])}>
        <Plus aria-hidden="true"/>添加任务
      </Button>
    </div>
  </section>;
});

export function Kanban({lanes, tasks, allTasks, onMove, onNew, selection, titleOf, renderTask}) {
  const [order, setOrder] = useState(loadOrder);
  const [drag, setDrag] = useState(null);
  const [saving, setSaving] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const dragRef = useRef(null);
  const board = useRef(null);
  const pointer = useRef(null);
  const dropLatest = useRef(null);
  const focusAfterDrop = useRef('');
  const instructions = useId();
  const grouped = useMemo(()=>{
    const ordered = orderTasks(tasks,order);
    return new Map(lanes.map(lane=>[lane.id,ordered.filter(task=>lane.stages.includes(task.stage))]));
  },[tasks,order,lanes]);
  const inLane = (laneId,id) => (grouped.get(laneId) ?? []).filter(task=>task.id!==id);
  const currentTask = drag && tasks.find(task=>task.id===drag.id);

  function showDrag(next) {
    dragRef.current = next;
    setDrag(next);
  }
  function lift(task,laneId,rect) {
    pointer.current?.();
    const index = grouped.get(laneId).findIndex(item=>item.id===task.id);
    showDrag({id:task.id,sourceLane:laneId,rect,keyboard:true,target:{laneId,index}});
    setAnnouncement('已提起 '+titleOf(task));
  }
  function aim(target) {
    const current = dragRef.current;
    if (!current || (current.target?.laneId===target?.laneId && current.target?.index===target?.index)) return;
    showDrag({...current,target});
    if (current.keyboard && target) {
      const lane = lanes.find(item=>item.id===target.laneId);
      setAnnouncement(lane.name+'，位置 '+(target.index+1));
    }
  }
  async function drop(target,current=dragRef.current) {
    if (!current) return;
    const task = tasks.find(item=>item.id===current.id);
    const lane = target && lanes.find(item=>item.id===target.laneId);
    if (current.keyboard) focusAfterDrop.current = current.id;
    if (!task || !lane) {
      showDrag(null);
      if (current.keyboard) setAnnouncement('已取消移动');
      return;
    }
    const cards = inLane(lane.id,task.id);
    if (lane.id===current.sourceLane && grouped.get(lane.id).indexOf(task)===target.index) {
      showDrag(null);
      if (current.keyboard) setAnnouncement('已放回原位置');
      return;
    }
    const nextOrder = placeTask(allTasks,order,task.id,cards,target.index);
    const changesStage = !lane.stages.includes(task.stage);
    if (changesStage) setSaving(true);
    try {
      const ok = !changesStage || await onMove(task,lane.stages[0]);
      if (!ok) {
        if (current.keyboard) setAnnouncement('移动失败，已返回原位置');
        return;
      }
      setOrder(nextOrder);
      try { localStorage.setItem(ORDER_KEY,JSON.stringify(nextOrder)); } catch {}
      if (current.keyboard) setAnnouncement('已放到'+lane.name+'，位置 '+(target.index+1));
    } finally {
      setSaving(false);
      showDrag(null);
    }
  }
  function onKey(event) {
    const grip = event.target.closest('[data-grip]');
    if (!grip || saving) return;
    const laneId = grip.closest('.lane').dataset.laneId;
    const lane = lanes.find(item=>item.id===laneId);
    const task = grouped.get(laneId).find(item=>item.id===grip.dataset.grip);
    if (!lane || !task) return;
    const current = dragRef.current;
    if (!current && event.key===' ') {
      event.preventDefault();
      lift(task,lane.id,grip.closest('.lane-task').getBoundingClientRect());
      return;
    }
    if (!current?.keyboard || current.id!==task.id) return;
    const key = event.key;
    if (![' ','Enter','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key)) return;
    event.preventDefault();
    if (key==='Escape' || key===' ' || key==='Enter') {
      drop(key==='Escape' ? null : current.target); return;
    }
    const {laneId:targetLaneId,index} = current.target;
    const laneIndex = lanes.findIndex(item=>item.id===targetLaneId);
    const nextLane = lanes[laneIndex+(key==='ArrowLeft' ? -1 : key==='ArrowRight' ? 1 : 0)];
    if (!nextLane) return;
    const nextIndex = index+(key==='ArrowUp' ? -1 : key==='ArrowDown' ? 1 : 0);
    aim({laneId:nextLane.id,index:Math.max(0,Math.min(inLane(nextLane.id,current.id).length,nextIndex))});
  }

  useLayoutEffect(()=>{
    if (drag?.keyboard && drag.target) {
      board.current?.querySelector('[data-target="true"] .lane-landing')?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    if (drag || !focusAfterDrop.current) return;
    const id = focusAfterDrop.current;
    focusAfterDrop.current = '';
    board.current?.querySelector('[data-grip="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});
  },[drag]);

  useLayoutEffect(()=>{
    dropLatest.current = drop;
  });
  const geometryVersion = JSON.stringify(Array.from(grouped,([id,cards])=>[id,cards.map(task=>[task.id,task.revision])]));
  useLayoutEffect(()=>{
    pointer.current?.();
  },[geometryVersion,selection,saving]);
  useLayoutEffect(()=>()=>pointer.current?.(),[]);

  function onPointerDown(event) {
    if (selection || saving || pointer.current || dragRef.current || event.button!==0 || !event.isPrimary) return;
    if (event.pointerType!=='mouse' && !event.target.closest('[data-grip]')) return;
    const source = event.target.closest('.lane-task');
    if (!source) return;
    const current = {id:source.dataset.taskId,sourceLane:source.closest('.lane').dataset.laneId};
    pointer.current = beginKanbanDrag(event,{
      board:board.current,
      source,
      onDrop:target=>{
        pointer.current = null;
        if (target) dropLatest.current(target,current);
      },
    });
  }

  return <>
    <p className="kanban-sr" id={instructions}>空格提起卡片，方向键调整位置，回车确认，Esc 取消。</p>
    <p className="kanban-sr" role="status">{announcement}</p>
    <ScrollArea label="任务看板" orientation="horizontal" viewportClassName="lane-scroll" wheelToHorizontal={false} fade={0}>
      <div ref={board} className="lanes" style={{'--lane-columns':lanes.length}} data-dragging={Boolean(drag) || undefined} onKeyDown={onKey} onPointerDown={onPointerDown}>
        {lanes.map(lane=>{
          const active = drag?.target?.laneId===lane.id;
          return <Lane key={lane.id} lane={lane} cards={grouped.get(lane.id)} onNew={onNew} renderTask={renderTask}
            liftedId={drag?.sourceLane===lane.id ? drag.id : ''} target={active ? drag.target.index : null}
            placeholderHeight={active ? drag.rect.height : undefined} placeholderTitle={active && drag.keyboard && currentTask ? titleOf(currentTask) : ''}
            disabled={Boolean(selection || saving)} instructions={instructions} titleOf={titleOf}/>;
        })}
      </div>
    </ScrollArea>
  </>;
}
