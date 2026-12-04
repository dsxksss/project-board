const ACTIVATION_DISTANCE = 7;
const EDGE = 44;
const MAX_SCROLL_SPEED = 720;

// Keep the cards in normal layout. Measure their base positions once per gesture.
function measure(board, source) {
  const origin = board.getBoundingClientRect();
  const lanes = Array.from(board.children, lane => {
    const bounds = lane.getBoundingClientRect();
    const list = lane.querySelector('.lane-cards');
    const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
    const rows = Array.from(list.children, node => ({
      node, top:node.offsetTop, height:node.offsetHeight,
    }));
    const removed = rows.find(row=>row.node===source);
    const add = rows.pop();
    const cards = rows.filter(row=>row!==removed);
    const removedSpace = removed ? removed.height+gap : 0;
    for (const row of [...cards,add]) {
      row.base = removed && row.top>removed.top ? -removedSpace : 0;
      row.shift = 0;
    }
    return {
      id:lane.dataset.laneId, lane, list, gap, cards, add,
      x:bounds.left-origin.left, right:bounds.right-origin.left,
      top:bounds.top-origin.top, bottom:bounds.bottom-origin.top,
      listTop:bounds.top-origin.top+lane.clientTop+list.offsetTop+list.clientTop,
      removed, index:rows.indexOf(removed), room:0,
    };
  });
  return {origin,lanes};
}

function setShift(row, shift, animate = false) {
  if (row.shift===shift) return;
  row.shift = shift;
  row.node.style.transitionDuration = animate ? '' : '0s';
  row.node.style.translate = shift ? '0 '+shift+'px' : '';
}

function nearestSlot(lane, y, previous, cardHeight) {
  const {cards,gap,add} = lane;
  const space = cardHeight+gap;
  const startAt = index => {
    const row = cards[index] ?? add;
    return row.top+row.base;
  };
  if (previous!==null && y>=startAt(previous)-gap/2 && y<=startAt(previous)+cardHeight+gap/2) {
    return previous;
  }
  let low = 0;
  let high = cards.length;
  while (low<high) {
    const at = (low+high) >>> 1;
    const midpoint = startAt(at)+cards[at].height/2+(previous!==null && at>=previous ? space : 0);
    if (y<midpoint) high = at;
    else low = at+1;
  }
  return low;
}

function edgeSpeed(value, start, end) {
  if (value<start || value>end) return 0;
  if (value<start+EDGE) return -MAX_SCROLL_SPEED*(start+EDGE-value)/EDGE;
  if (value>end-EDGE) return MAX_SCROLL_SPEED*(value-(end-EDGE))/EDGE;
  return 0;
}

export function beginKanbanDrag(event, {board, source, onDrop}) {
  const {pointerId,pointerType,clientX:startX,clientY:startY} = event;
  const viewport = board.closest('.lane-scroll');
  const listening = new AbortController();
  const {signal} = listening;
  let x = startX;
  let y = startY;
  let frame = 0;
  let priorTime = 0;
  let scrolled = false;
  let geometry;
  let viewportBounds;
  let scrollLimits;
  let sourceRect;
  let original;
  let target = null;
  let slot = null;
  let overlay;
  let landing;
  let ended = false;

  function inBounds() {
    return x>=viewportBounds.left && x<=viewportBounds.right &&
      y>=Math.max(0,viewportBounds.top) && y<=Math.min(window.innerHeight,viewportBounds.bottom);
  }

  function shiftLane(lane, start, space) {
    const top = geometry.origin.top+lane.listTop;
    const viewportTop = Math.max(0,viewportBounds.top);
    const viewportBottom = Math.min(window.innerHeight,viewportBounds.bottom);
    function shiftRow(row, shift) {
      const first = top+row.top+Math.min(shift,row.shift);
      const last = top+row.top+Math.max(shift,row.shift)+row.height;
      setShift(row,shift,first<viewportBottom && last>viewportTop);
    }
    lane.cards.forEach((row,index)=>shiftRow(row,row.base+(index>=start ? space : 0)));
    shiftRow(lane.add,lane.add.base+space);
  }

  function updateTarget() {
    const localX = x-geometry.origin.left;
    const localY = y-geometry.origin.top;
    const next = inBounds() ? (geometry.lanes.find(lane=>
      localX>=lane.x && localX<=lane.right && localY>=lane.top && localY<=lane.bottom+lane.room) ?? null) : null;
    const index = next ? nearestSlot(next,localY-next.listTop,next===target ? slot : null,sourceRect.height) : null;
    if (next===target && index===slot) return;
    if (target && target!==next) {
      target.lane.removeAttribute('data-target');
      target.list.style.removeProperty('--drag-room');
      target.room = 0;
      shiftLane(target,Infinity,0);
    }
    const entering = next!==target;
    target = next;
    slot = index;
    if (!target) {
      landing.remove();
      return;
    }
    const space = sourceRect.height+target.gap;
    if (entering) target.lane.dataset.target = 'true';
    if (entering && target!==original) {
      const baselineBottom = target.listTop+target.add.top+target.add.height+10;
      target.room = Math.max(0,baselineBottom+space-target.bottom);
      if (target.room && !target.list.style.getPropertyValue('--drag-room')) {
        target.list.style.setProperty('--drag-room',space+'px');
        scrolled = true;
      }
    }
    shiftLane(target,slot,space);
    const at = target.cards[slot] ?? target.add;
    landing.dataset.slot = String(slot);
    landing.style.translate = '0 '+(at.top+at.base)+'px';
    if (landing.parentElement!==target.list) target.list.prepend(landing);
  }

  function positionPreview() {
    overlay.style.transform = 'translate3d('+(sourceRect.left+x-startX)+'px,'+(sourceRect.top+y-startY)+'px,0)';
  }

  // One position update per browser frame, even when several pointer events arrive.
  function tick(now) {
    frame = 0;
    if (scrolled) {
      geometry.origin = board.getBoundingClientRect();
      viewportBounds = viewport.getBoundingClientRect();
      scrollLimits.y = Math.max(0,document.scrollingElement.scrollHeight-window.innerHeight);
      scrolled = false;
    }
    positionPreview();
    updateTarget();

    if (!inBounds()) { priorTime = 0; return; }
    const elapsed = priorTime ? Math.min(now-priorTime,32)/1000 : 1/60;
    const speedX = edgeSpeed(x,viewportBounds.left,viewportBounds.right);
    const speedY = edgeSpeed(y,0,window.innerHeight);
    const dx = Math.round(speedX*elapsed);
    const dy = Math.round(speedY*elapsed);
    if (!dx && !dy) { priorTime = 0; return; }
    const oldX = dx ? viewport.scrollLeft : 0;
    const oldY = dy ? window.scrollY : 0;
    if (dx && (dx<0 ? oldX>0 : oldX<scrollLimits.x)) viewport.scrollLeft = oldX+dx;
    if (dy && (dy<0 ? oldY>0 : oldY<scrollLimits.y)) window.scrollBy(0,dy);
    if ((dx && oldX!==viewport.scrollLeft) || (dy && oldY!==window.scrollY)) {
      priorTime = now;
      scrolled = true;
      schedule();
    } else {
      priorTime = 0;
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function start() {
    if (!source.isConnected) return false;
    geometry = measure(board,source);
    sourceRect = source.getBoundingClientRect();
    original = geometry.lanes.find(lane=>lane.removed);
    viewportBounds = viewport.getBoundingClientRect();
    scrollLimits = {x:viewport.scrollWidth-viewport.clientWidth,y:Math.max(0,document.scrollingElement.scrollHeight-window.innerHeight)};
    overlay = document.createElement('div');
    overlay.className = 'task-drag-position';
    overlay.style.width = sourceRect.width+'px';
    overlay.setAttribute('aria-hidden','true');
    overlay.inert = true;
    const card = source.querySelector('.task-card').cloneNode(true);
    card.classList.add('task-drag-overlay');
    overlay.append(card);
    positionPreview();
    document.body.append(overlay);
    landing = document.createElement('div');
    landing.className = 'lane-landing lane-pointer-landing';
    landing.style.height = sourceRect.height+'px';
    landing.setAttribute('aria-hidden','true');
    target = original;
    slot = original.index;
    landing.dataset.slot = String(slot);
    landing.style.translate = '0 '+original.removed.top+'px';
    original.list.prepend(landing);
    original.lane.dataset.target = 'true';
    source.dataset.pointerLifted = 'true';
    board.dataset.pointerDrag = 'true';
    shiftLane(original,slot,sourceRect.height+original.gap);
    if (pointerType==='mouse') board.setPointerCapture(pointerId);
    return true;
  }

  function move(next) {
    if (next.pointerId!==pointerId) return;
    x = next.clientX;
    y = next.clientY;
    if (!overlay && Math.hypot(x-startX,y-startY)<ACTIVATION_DISTANCE) return;
    if (!overlay && !start()) { finish(false); return; }
    if (pointerType==='mouse') next.preventDefault();
    schedule();
  }

  function finish(commit, endEvent) {
    if (ended) return;
    ended = true;
    if (overlay && commit) {
      x = endEvent.clientX;
      y = endEvent.clientY;
      geometry.origin = board.getBoundingClientRect();
      viewportBounds = viewport.getBoundingClientRect();
      updateTarget();
    }
    const destination = overlay && commit && target ? {laneId:target.id,index:slot} : null;
    listening.abort();
    if (!endEvent && board.hasPointerCapture(pointerId)) board.releasePointerCapture(pointerId);
    cancelAnimationFrame(frame);
    if (overlay) {
      overlay.remove();
      landing.remove();
      delete source.dataset.pointerLifted;
      delete board.dataset.pointerDrag;
      for (const lane of geometry.lanes) {
        lane.lane.removeAttribute('data-target');
        lane.list.style.removeProperty('--drag-room');
        for (const {node,shift} of [...lane.cards,lane.add]) {
          if (shift) node.style.translate = '';
          if (node.style.transitionDuration) node.style.transitionDuration = '';
        }
      }
    }
    onDrop(destination);
  }

  function rescheduleOnScroll() {
    if (!overlay) return;
    scrolled = true;
    schedule();
  }

  if (pointerType==='touch') {
    document.addEventListener('touchstart',touch=>{
      if (source.contains(touch.target)) touch.preventDefault();
    },{signal,passive:false});
  }
  document.addEventListener('selectstart',selection=>{if(overlay)selection.preventDefault();},{signal});
  document.addEventListener('pointermove',move,{signal,passive:false});
  document.addEventListener('pointerup',next=>{if(next.pointerId===pointerId)finish(true,next);},{signal});
  document.addEventListener('pointercancel',next=>{if(next.pointerId===pointerId)finish(false);},{signal});
  board.addEventListener('lostpointercapture',next=>{if(next.pointerId===pointerId)finish(false);},{signal});
  document.addEventListener('keydown',next=>{
    if (next.key==='Escape') { if (overlay) next.preventDefault(); finish(false); }
  },{signal,capture:true});
  window.addEventListener('blur',()=>finish(false),{signal});
  window.addEventListener('resize',()=>finish(false),{signal});
  window.addEventListener('scroll',rescheduleOnScroll,{signal,capture:true,passive:true});
  return () => finish(false);
}
