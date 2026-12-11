// A drag only changes compositor transforms and the current drop outline.
// Selection and revisions are captured once, before the first move.
export function beginListDrag(event, root, items, onDrop) {
  if (!event.isPrimary || event.button !== 0 || !items.length) return;
  const id = event.pointerId;
  const startX = event.clientX, startY = event.clientY;
  let stopped = false;
  let x = startX, y = startY, ghost, target, frame = 0, last = 0;
  const sourceRows = [];
  const hit = () => {
    const el = document.elementFromPoint(x, y)?.closest('.task-group');
    return el && root.contains(el) && el.dataset.groupTarget ? el : null;
  };
  function tick(now) {
    frame = 0;
    if (!root.isConnected) { stop(); return; }
    const next = hit();
    if (next !== target) {
      target?.removeAttribute('data-drop-active');
      target = next;
      target?.setAttribute('data-drop-active', '');
    }
    ghost.style.transform = 'translate3d(' + Math.max(4,Math.min(innerWidth-ghost.offsetWidth-4,x+14)) + 'px,' +
      Math.max(4,Math.min(innerHeight-ghost.offsetHeight-4,y+14)) + 'px,0)';
    const edge = 72, top = Math.max(0, document.querySelector('.board-toolbar')?.getBoundingClientRect().bottom || 0);
    const speed = y < top+edge ? -Math.min(1,(top+edge-y)/edge) : Math.max(0,Math.min(1,(y-innerHeight+edge)/edge));
    if (speed && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight) {
      window.scrollBy(0,speed * Math.min(now-last || 16,35) * 0.85);
      frame = requestAnimationFrame(tick);
    }
    last = now;
  }
  function move(e) {
    if (e.pointerId !== id) return;
    x=e.clientX; y=e.clientY;
    if (!ghost) {
      if (Math.hypot(x-startX,y-startY)<6) return;
      ghost = document.createElement('div');
      ghost.className='list-drag-ghost';
      ghost.textContent=items.length > 1 ? '移动 '+items.length+' 项任务' : items[0].title;
      document.body.append(ghost);
      document.body.classList.add('list-dragging');
      const ids = new Set(items.map(task=>task.id));
      for (const handle of root.querySelectorAll('[data-list-task]')) {
        if (ids.has(handle.dataset.listTask)) {
          const row=handle.closest('tr');
          row.dataset.listDragging=''; sourceRows.push(row);
        }
      }
      window.getSelection()?.removeAllRanges();
    }
    e.preventDefault();
    if (!frame) frame=requestAnimationFrame(tick);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    window.removeEventListener('pointermove',move,true);
    window.removeEventListener('pointerup',up,true);
    window.removeEventListener('pointercancel',cancel,true);
    window.removeEventListener('keydown',key,true);
    window.removeEventListener('blur',stop);
    root.removeEventListener('dragstart',native,true);
    cancelAnimationFrame(frame);
    if (ghost) {
      // Pointerup can synthesize a click on a link or a selectable row.
      const swallow=e=>{e.preventDefault();e.stopImmediatePropagation();};
      window.addEventListener('click',swallow,true);
      setTimeout(()=>window.removeEventListener('click',swallow,true),0);
      ghost.remove(); document.body.classList.remove('list-dragging');
      target?.removeAttribute('data-drop-active');
      sourceRows.forEach(row=>delete row.dataset.listDragging);
    }
  }
  function up(e) {
    if(e.pointerId!==id) return;
    x=e.clientX; y=e.clientY;
    const dest=ghost && hit();
    stop();
    if(dest) onDrop(items,JSON.parse(dest.dataset.groupTarget));
  }
  function cancel(e) { if(e.pointerId===id) stop(); }
  function key(e) { if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();stop();} }
  function native(e) {e.preventDefault();}
  window.addEventListener('pointermove',move,{capture:true,passive:false});
  window.addEventListener('pointerup',up,true);
  window.addEventListener('pointercancel',cancel,true);
  window.addEventListener('keydown',key,true);
  window.addEventListener('blur',stop);
  root.addEventListener('dragstart',native,true);
  return stop;
}
