export function createGridControls({ grid, readOrder, movePost, changeTrash }) {
  let drag;

  function clearDrag() {
    drag?.source.classList.remove('is-dragging');
    drag?.target?.classList.remove('is-drop-target');
    drag = null;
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

  function addDrag(handle, tile, id) {
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || handle.disabled || drag) return;
      handle.setPointerCapture(event.pointerId);
      drag = { source: tile, target: null, pointer: event.pointerId };
      tile.classList.add('is-dragging');
    });
    handle.addEventListener('pointermove', (event) => {
      if (event.pointerId !== drag?.pointer) return;
      const over = document.elementFromPoint(event.clientX, event.clientY)?.closest('.grid-entry');
      const target = over && over !== tile && grid.contains(over) ? over : null;
      if (target === drag.target) return;
      drag.target?.classList.remove('is-drop-target');
      target?.classList.add('is-drop-target');
      drag.target = target;
    });
    handle.addEventListener('pointerup', (event) => {
      if (event.pointerId !== drag?.pointer) return;
      const destination = drag.target?.dataset.post;
      clearDrag();
      if (destination) void movePost(id, destination);
    });
    handle.addEventListener('lostpointercapture', (event) => {
      if (event.pointerId === drag?.pointer) clearDrag();
    });
  }

  function wrap(post, preview, allowOrder) {
    const tile = document.createElement('div');
    tile.className = 'grid-entry';
    tile.dataset.post = post.id;
    const actions = document.createElement('div');
    actions.className = 'grid-actions';

    if (allowOrder) {
      const handle = button('⠿', `Drag to move ${post.title}`, null, 'drag-handle');
      handle.tabIndex = -1;
      const moveAdjacent = (offset) => {
        const order = readOrder();
        const destination = order[order.indexOf(post.id) + offset];
        if (destination) void movePost(post.id, destination, offset < 0 ? 'earlier' : 'later');
      };
      addDrag(handle, tile, post.id);
      actions.append(
        handle,
        button('←', `Move ${post.title} earlier`, () => moveAdjacent(-1), 'move-earlier'),
        button('→', `Move ${post.title} later`, () => moveAdjacent(1), 'move-later')
      );
    }

    actions.append(button(
      post.trashed_at ? 'Restore' : 'Delete',
      post.trashed_at ? `Restore ${post.title} as a draft` : `Move ${post.title} to Trash`,
      () => changeTrash(post),
      'trash-action'
    ));
    tile.append(preview, actions);
    return tile;
  }

  function updateButtons() {
    const tiles = [...grid.querySelectorAll('.grid-entry')];
    for (const [index, tile] of tiles.entries()) {
      const handle = tile.querySelector('.drag-handle');
      if (!handle) continue;
      handle.disabled = tiles.length < 2;
      tile.querySelector('.move-earlier').disabled = index === 0;
      tile.querySelector('.move-later').disabled = index === tiles.length - 1;
    }
  }

  return { wrap, updateButtons };
}
