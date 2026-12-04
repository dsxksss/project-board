/*! @license dnd-kit (core, accessibility and utilities)
MIT License

Copyright (c) 2021, Claudéric Demers

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, DragOverlay, MeasuringStrategy, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { motion, useReducedMotion } from 'motion/react';
import { GripVertical, Plus } from 'lucide-react';
import { Button } from './arc/button/button';
import { ScrollArea } from './arc/scroll-area/scroll-area';

const ORDER_KEY = 'project-board:kanban-order';
const slide = {type:'spring', stiffness:390, damping:37, mass:.72};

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

function KanbanCard({task, lane, title, renderTask, lifted, disabled, keyboardDragging, instructions, layoutKey}) {
  const {listeners, setNodeRef, setActivatorNodeRef} = useDraggable({
    id:task.id, data:{laneId:lane.id}, disabled:disabled || keyboardDragging,
  });
  const reducedMotion = useReducedMotion();
  return <motion.div className="lane-task" data-task-id={task.id} data-lifted={lifted || undefined}
    ref={setNodeRef} layout={reducedMotion ? false : 'position'} layoutDependency={layoutKey}
    transition={{layout:slide}} {...listeners}>
    <CardContent task={task} lane={lane} renderTask={renderTask}/>
    {!disabled && <button className="task-grip" type="button" data-grip={task.id} ref={setActivatorNodeRef}
      aria-label={'移动 '+title} aria-describedby={instructions}>
      <GripVertical aria-hidden="true"/>
    </button>}
  </motion.div>;
}

function Landing({height, keyboard, title}) {
  return <div className="lane-landing" data-keyboard={keyboard || undefined} style={{height}} aria-hidden="true">
    {keyboard && title}
  </div>;
}

const LaneCards = memo(function LaneCards({lane, cards, liftedId, target, placeholderHeight, placeholderTitle, keyboardDragging, disabled, instructions, titleOf, renderTask}) {
  const layoutKey = cards.map(task=>task.id).join(',')+'|'+liftedId+'|'+(target ?? '');
  const rows = cards.map(task=><KanbanCard key={task.id} task={task} lane={lane} title={titleOf(task)}
    lifted={task.id===liftedId} disabled={disabled} keyboardDragging={keyboardDragging}
    instructions={instructions} layoutKey={layoutKey} renderTask={renderTask}/>);
  if (target !== null) {
    const before = cards.filter(task=>task.id!==liftedId)[target];
    rows.splice(before ? cards.indexOf(before) : rows.length,0,
      <Landing key="landing" height={placeholderHeight} keyboard={keyboardDragging} title={placeholderTitle}/>);
  }
  return rows;
});

const Lane = memo(function Lane({lane, cards, target, onNew, ...dragProps}) {
  const {setNodeRef} = useDroppable({id:lane.id});
  return <section ref={setNodeRef} aria-label={lane.name} className="lane" data-lane-id={lane.id} data-tone={lane.color}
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

function measureLanes(board) {
  const measurements = new Map();
  for (const lane of board.children) {
    const list = lane.querySelector('.lane-cards');
    const sizes = new Map();
    for (const card of list.children) {
      if (card.dataset.taskId) sizes.set(card.dataset.taskId, card.getBoundingClientRect().height);
    }
    measurements.set(lane.dataset.laneId, {
      top: lane.clientTop + list.offsetTop,
      gap: parseFloat(getComputedStyle(list).rowGap) || 0,
      sizes,
    });
  }
  return measurements;
}

function findInsertion(cards, geometry, y, placeholder, height) {
  let top = geometry.top;
  for (let index=0; index<cards.length; index++) {
    if (index === placeholder) {
      if (y <= top + height) return index;
      top += height + geometry.gap;
    }
    const size = geometry.sizes.get(cards[index].id) ?? 0;
    if (y < top + size/2) return index;
    top += size + geometry.gap;
  }
  return cards.length;
}

export function Kanban({lanes, tasks, allTasks, onMove, onNew, selection, titleOf, renderTask, renderCard}) {
  const [order, setOrder] = useState(loadOrder);
  const [drag, setDrag] = useState(null);
  const [saving, setSaving] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const dragRef = useRef(null);
  const board = useRef(null);
  const focusAfterDrop = useRef('');
  const instructions = useId();
  const reducedMotion = useReducedMotion();
  const sensors = useSensors(useSensor(PointerSensor,{activationConstraint:{distance:7}}));
  const grouped = useMemo(()=>{
    const ordered = orderTasks(tasks,order);
    return new Map(lanes.map(lane=>[lane.id,ordered.filter(task=>lane.stages.includes(task.stage))]));
  },[tasks,order,lanes]);
  const inLane = (laneId,id) => (grouped.get(laneId) ?? []).filter(task=>task.id!==id);
  const currentTask = drag && tasks.find(task=>task.id===drag.id);
  const originalLane = drag && lanes.find(lane=>lane.id===drag.sourceLane);

  function showDrag(next) {
    dragRef.current = next;
    setDrag(next);
  }
  function lift(task,laneId,rect,keyboard) {
    const index = grouped.get(laneId).findIndex(item=>item.id===task.id);
    const measurements = keyboard ? null : measureLanes(board.current);
    showDrag({id:task.id,sourceLane:laneId,rect,keyboard,measurements,target:{laneId,index}});
    if (keyboard) setAnnouncement('已提起 '+titleOf(task));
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
  function collision(args) {
    const current = dragRef.current;
    if (!current) return [];
    const [lane] = pointerWithin(args);
    if (!lane) return [];
    const laneId = lane.id;
    const geometry = current.measurements?.get(laneId);
    if (!geometry) return [];
    const cards = inLane(laneId,current.id);
    const y = args.pointerCoordinates.y - args.droppableRects.get(laneId).top;
    const placeholder = current.target?.laneId===laneId ? current.target.index : -1;
    const index = findInsertion(cards,geometry,y,placeholder,current.rect.height);
    return [{...lane,data:{...lane.data,target:{laneId,index}}}];
  }
  async function drop(target) {
    const current = dragRef.current;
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
      lift(task,lane.id,grip.closest('.lane-task').getBoundingClientRect(),true);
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
    function measureCurrent() {
      const current = dragRef.current;
      if (current?.measurements) current.measurements = measureLanes(board.current);
    }
    measureCurrent();
    window.addEventListener('resize',measureCurrent);
    return ()=>window.removeEventListener('resize',measureCurrent);
  },[grouped]);

  const measureCard = useCallback(node=>{
    const current = dragRef.current;
    // The source leaves the grid when lifted, so the overlay uses its original bounds.
    return current && node.dataset.taskId===current.id ? current.rect : node.getBoundingClientRect();
  },[]);
  return <DndContext sensors={sensors} collisionDetection={collision}
    measuring={{draggable:{measure:measureCard},droppable:{strategy:MeasuringStrategy.WhileDragging}}}
    onDragStart={({active})=>{
      const task = tasks.find(item=>item.id===active.id);
      const source = board.current?.querySelector('[data-grip="'+CSS.escape(active.id)+'"]')?.closest('.lane-task');
      const rect = source?.getBoundingClientRect();
      if (task && rect) lift(task,active.data.current.laneId,rect,false);
    }}
    onDragMove={event=>aim(event.collisions?.[0]?.data.target ?? null)}
    onDragOver={event=>aim(event.collisions?.[0]?.data.target ?? null)}
    onDragCancel={()=>drop(null)}
    onDragEnd={event=>drop(event.collisions?.[0]?.data.target ?? null)}
    accessibility={{screenReaderInstructions:{draggable:''}}}>
    <p className="kanban-sr" id={instructions}>空格提起卡片，方向键调整位置，回车确认，Esc 取消。</p>
    <p className="kanban-sr" role="status">{announcement}</p>
    <ScrollArea label="任务看板" orientation="horizontal" viewportClassName="lane-scroll" wheelToHorizontal={false} fade={0}>
      <div ref={board} className="lanes" style={{'--lane-columns':lanes.length}} data-dragging={Boolean(drag) || undefined} onKeyDown={onKey}>
        {lanes.map(lane=>{
          const active = drag?.target?.laneId===lane.id;
          return <Lane key={lane.id} lane={lane} cards={grouped.get(lane.id)} onNew={onNew} renderTask={renderTask}
            liftedId={drag?.sourceLane===lane.id ? drag.id : ''} target={active ? drag.target.index : null}
            placeholderHeight={active ? drag.rect.height : undefined} placeholderTitle={active && drag.keyboard && currentTask ? titleOf(currentTask) : ''}
            disabled={Boolean(selection || saving)} keyboardDragging={Boolean(drag?.keyboard)} instructions={instructions} titleOf={titleOf}/>;
        })}
      </div>
    </ScrollArea>
    {createPortal(<DragOverlay dropAnimation={null} zIndex={12}>
      {currentTask && originalLane && !drag.keyboard && <motion.div className="task-card task-drag-overlay" aria-hidden="true"
        initial={false} animate={reducedMotion ? undefined : {rotate:1.8,scale:1.025}} transition={slide}>
        {renderCard(currentTask,originalLane)}
      </motion.div>}
    </DragOverlay>,document.body)}
  </DndContext>;
}
