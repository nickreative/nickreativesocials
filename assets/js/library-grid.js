export function createGridControls({ grid, readOrder, movePost, deletePost }) {
  let drag;
  let suppressClick;
  let scrollRequest;

  function finishDrag() {
    if (!drag) return;
    drag.source.classList.remove('is-dragging');
    drag.target?.classList.remove('is-drop-target');
    drag = null;
    cancelAnimationFrame(scrollRequest);
    scrollRequest = null;
  }

  function button(label, description, action, className = '') {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.setAttribute('aria-label', description);
    control.title = description;
    control.className = className;
    control.onclick = action;
    return control;
  }

  function markTarget(x, y) {
    const over = document.elementFromPoint(x, y)?.closest('.grid-entry');
    const target = over && over !== drag.source && grid.contains(over) ? over : null;
    if (target === drag.target) return;
    drag.target?.classList.remove('is-drop-target');
    target?.classList.add('is-drop-target');
    drag.target = target;
  }

  function scrollWhileDragging() {
    scrollRequest = null;
    if (!drag?.moved) return;
    const edge = 65;
    const bottom = innerHeight - edge;
    const offset = drag.clientY < edge ? drag.clientY - edge : Math.max(0, drag.clientY - bottom);
    if (!offset) return;
    const before = scrollY;
    window.scrollBy(0, Math.round(Math.max(-24, Math.min(24, offset / 3))));
    if (scrollY !== before) {
      markTarget(drag.clientX, drag.clientY);
      scrollRequest = requestAnimationFrame(scrollWhileDragging);
    }
  }

  function addDrag(control, tile, id, allowTouch) {
    control.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag || readOrder().length < 2 || (!allowTouch && event.pointerType === 'touch')) return;
      control.setPointerCapture(event.pointerId);
      drag = { source: tile, target: null, pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    });
    control.addEventListener('pointermove', (event) => {
      if (event.pointerId !== drag?.pointer) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
      drag.moved = true;
      tile.classList.add('is-dragging');
      drag.clientX = event.clientX;
      drag.clientY = event.clientY;
      markTarget(event.clientX, event.clientY);
      if (!scrollRequest) scrollRequest = requestAnimationFrame(scrollWhileDragging);
    });
    control.addEventListener('pointerup', (event) => {
      if (event.pointerId !== drag?.pointer) return;
      const destination = drag.target?.dataset.post;
      if (drag.moved && !allowTouch) {
        suppressClick = control;
        setTimeout(() => { if (suppressClick === control) suppressClick = null; }, 0);
      }
      finishDrag();
      if (destination) void movePost(id, destination);
    });
    control.addEventListener('lostpointercapture', (event) => {
      if (event.pointerId === drag?.pointer) finishDrag();
    });
  }

  function wrap(post, preview) {
    const tile = document.createElement('div');
    tile.className = 'grid-entry';
    tile.dataset.post = post.id;
    const tools = document.createElement('div');
    tools.className = 'grid-tools';
    const handle = button('⠿', `Drag to move ${post.title}`, null, 'drag-handle');
    handle.tabIndex = -1;
    tools.append(handle, button('Delete', `Delete ${post.title}`, () => deletePost(post)));
    tile.append(preview, tools);

    addDrag(preview, tile, post.id, false);
    addDrag(handle, tile, post.id, true);
    preview.addEventListener('click', (event) => {
      if (suppressClick === preview) event.stopImmediatePropagation();
    }, { capture: true });
    preview.addEventListener('keydown', (event) => {
      if (!event.altKey) return;
      const directions = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
      const offset = directions[event.key];
      if (!offset) return;
      event.preventDefault();
      const order = readOrder();
      const destination = order[order.indexOf(post.id) + offset];
      if (destination) void movePost(post.id, destination, true);
    });
    preview.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown');
    return tile;
  }

  function updateButtons() {
    const handles = [...grid.querySelectorAll('.drag-handle')];
    for (const handle of handles) handle.disabled = handles.length < 2;
  }

  return { wrap, updateButtons };
}
