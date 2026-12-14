import { supabase } from '/assets/js/supabase.js';
import { createOrderQueue } from '/assets/js/library-order.js';

const get = (id) => document.getElementById(id);
const bucket = supabase.storage.from('content-library');
const librarySlug = new URLSearchParams(location.search).get('client');
const kindNames = { photo: 'Photo', carousel: 'Carousel', reel: 'Reel' };
const profileHandles = { 'quest-hotels': '@questonwickhamterrace' };
const grid = get('grid');
const viewer = get('viewer');
const stage = get('post-media');
let admin = false;
let cursor = null;
let postCount = 0;
let draftCount = 0;
let viewerRequest = 0;
let activePost;
let activeSlide = 0;
let gridControls;
let gridBusy = false;
let feedBusy = false;
let orderNoticeTimer;
let orderConflict = false;
const renderedPosts = new Map();

function message(element, text) {
  element.textContent = text;
  element.hidden = !text;
}

function mediaNode(kind, url, alt = '', inGrid = false) {
  if (kind === 'video') {
    const video = document.createElement('video');
    video.src = inGrid ? url + '#t=0.1' : url;
    video.playsInline = true;
    video.controls = !inGrid;
    video.muted = inGrid;
    video.preload = 'metadata';
    video.disablePictureInPicture = true;
    video.setAttribute('controlslist', 'nodownload');
    if (inGrid) video.setAttribute('aria-hidden', 'true');
    return video;
  }
  const image = document.createElement('img');
  image.src = url;
  image.alt = alt;
  image.loading = inGrid ? 'lazy' : 'eager';
  image.draggable = false;
  return image;
}

function openPost(post) {
  activePost = post;
  activeSlide = 0;
  const state = post.published ? '' : ' · Draft';
  const reference = post.reference ? ' · Reference photos' : '';
  get('post-kind').textContent = kindNames[post.kind] + reference + state;
  get('viewer-actions').hidden = !admin;
  get('remove-slide').hidden = post.kind !== 'carousel';
  syncOrderControls();
  viewer.showModal();
  void showSlide();
}

async function showSlide() {
  const request = ++viewerRequest;
  const asset = activePost.media[activeSlide];
  stage.textContent = 'Loading preview…';
  get('slide-controls').hidden = activePost.media.length === 1;
  get('slide-index').textContent = `${activeSlide + 1} of ${activePost.media.length}`;
  get('previous').disabled = activeSlide === 0;
  get('next').disabled = activeSlide === activePost.media.length - 1;
  try {
    const { data, error } = await bucket.createSignedUrl(asset.path, 3600);
    if (request !== viewerRequest || !viewer.open) return;
    if (error || !data?.signedUrl) throw error;
    const media = mediaNode(asset.kind, data.signedUrl, kindNames[activePost.kind]);
    media.addEventListener('error', () => {
      if (request === viewerRequest) stage.textContent = 'This preview is unavailable.';
    });
    stage.replaceChildren(media);
  } catch {
    if (request === viewerRequest) stage.textContent = 'This preview is unavailable.';
  }
}

function stepSlide(offset) {
  const target = activeSlide + offset;
  if (target < 0 || target >= activePost.media.length) return;
  activeSlide = target;
  void showSlide();
}

viewer.addEventListener('close', () => {
  ++viewerRequest;
  stage.replaceChildren();
});
get('previous').onclick = () => stepSlide(-1);
get('next').onclick = () => stepSlide(1);
viewer.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.target instanceof HTMLVideoElement || activePost.media.length < 2) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  stepSlide(event.key === 'ArrowLeft' ? -1 : 1);
});
let swipeOrigin;
stage.addEventListener('touchstart', (event) => {
  swipeOrigin = event.touches.length === 1 && activePost.kind === 'carousel' && !event.target.closest('video')
    ? event.touches[0] : null;
}, { passive: true });
stage.addEventListener('touchend', (event) => {
  if (!swipeOrigin) return;
  const start = swipeOrigin;
  swipeOrigin = null;
  const end = event.changedTouches[0];
  const horizontal = end.clientX - start.clientX;
  const vertical = end.clientY - start.clientY;
  if (Math.abs(horizontal) > 48 && Math.abs(horizontal) > Math.abs(vertical) * 1.3) stepSlide(horizontal < 0 ? 1 : -1);
}, { passive: true });
stage.addEventListener('touchcancel', () => { swipeOrigin = null; }, { passive: true });

const videoPreviews = new IntersectionObserver((entries, observer) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const tile = entry.target;
    tile.prepend(mediaNode('video', tile.dataset.preview, '', true));
    observer.unobserve(tile);
  }
});

function badge(tile, name, text) {
  const label = document.createElement('span');
  label.className = name;
  label.textContent = text;
  label.setAttribute('aria-hidden', 'true');
  tile.append(label);
}

function renderTile(post, url, ordinal) {
  const tile = document.createElement('button');
  tile.className = 'tile';
  tile.type = 'button';
  const reference = post.reference ? ' · Reference photos' : '';
  const description = admin ? post.title : `Post ${ordinal}`;
  tile.setAttribute('aria-label', `${description} · ${kindNames[post.kind]}${reference}${post.published ? '' : ' · Draft'}`);
  tile.onclick = () => openPost(post);
  if (url && !post.cover_path && post.media[0].kind === 'video') {
    tile.dataset.preview = url;
    videoPreviews.observe(tile);
  } else if (url) {
    tile.append(mediaNode('image', url, '', true));
  }
  if (post.reference) badge(tile, 'tile-reference', 'Reference photo');
  if (post.kind !== 'photo') badge(tile, 'tile-type', post.kind === 'carousel' ? '▣' : '▶');
  if (!post.published) badge(tile, 'draft', 'Draft');
  return gridControls ? gridControls.wrap(post, tile) : tile;
}

function gridOrder() {
  return [...grid.querySelectorAll('.grid-entry')].map((entry) => entry.dataset.post);
}

async function refreshGrid() {
  const previousCount = postCount;
  await loadFeed();
  while (postCount < previousCount && get('more').hidden === false) {
    const before = postCount;
    await loadFeed(false);
    if (postCount === before) break;
  }
}

async function updateGrid(action) {
  if (gridBusy || feedBusy || orderQueue.pending()) return false;
  gridBusy = true;
  message(get('grid-status'), 'Saving changes…');
  try {
    const notice = await action();
    await refreshGrid();
    message(get('grid-status'), notice);
    return true;
  } catch (error) {
    await refreshGrid();
    message(get('grid-status'), error.message || 'The grid could not be changed. Try again.');
    return false;
  } finally {
    gridBusy = false;
  }
}

function syncOrderControls() {
  const pending = orderQueue.pending();
  for (const id of ['new-post', 'edit-post', 'remove-slide', 'publish-drafts', 'sign-out']) get(id).disabled = pending;
  get('more').disabled = pending || feedBusy;
  for (const button of grid.querySelectorAll('.grid-tools button:last-child')) button.disabled = pending;
}

function reportOrder(state, error) {
  const notice = get('order-status');
  clearTimeout(orderNoticeTimer);
  syncOrderControls();
  if (state === 'saving') {
    message(notice, 'Saving order…');
    return;
  }
  if (state === 'saved') {
    message(notice, 'Order saved.');
    orderNoticeTimer = setTimeout(() => message(notice, ''), 2300);
    return;
  }
  orderConflict = error?.code === '40001';
  message(notice, orderConflict ? 'The grid changed in another tab. Reload to continue.' : 'Your order is still on screen. Save it again?');
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Reload grid';
  reload.onclick = async () => {
    orderConflict = false;
    orderQueue.reset(gridOrder());
    message(notice, '');
    await refreshGrid();
  };
  if (!orderConflict) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Retry save';
    retry.onclick = () => orderQueue.retry();
    notice.append(retry);
  }
  notice.append(reload);
}

const orderQueue = createOrderQueue({
  async save(current, desired) {
    const { data, error } = await supabase.rpc('save_content_library_order', {
      target_library: librarySlug, current_order: current, desired_order: desired
    });
    if (error) throw error;
    for (const version of data) Object.assign(renderedPosts.get(version.id), version);
    cursor = renderedPosts.get(desired.at(-1));
  },
  report: reportOrder
});

function movePost(source, destination, keepFocus) {
  if (gridBusy || feedBusy || orderConflict) return;
  const current = gridOrder();
  const from = current.indexOf(source);
  const to = current.indexOf(destination);
  if (from === -1 || to === -1 || from === to) return;
  const moved = grid.children[from];
  const target = grid.children[to];
  grid.insertBefore(moved, from < to ? target.nextSibling : target);
  if (keepFocus) moved.querySelector('.tile')?.focus({ preventScroll: true });
  orderQueue.submit(gridOrder());
}

async function setRemoved(post, remove) {
  const { data, error } = await supabase.from('content_library_posts')
    .update({ trashed_at: remove ? new Date().toISOString() : null, published: remove ? false : post.published })
    .eq('id', post.id).eq('library_slug', librarySlug).eq('updated_at', post.updated_at)
    .select('updated_at').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('This post changed in another tab. The grid has been refreshed.');
  return data.updated_at;
}

async function deletePost(post) {
  let removedAt;
  const removed = await updateGrid(async () => {
    removedAt = await setRemoved(post, true);
    return 'Post deleted.';
  });
  if (!removed) return;
  const undo = document.createElement('button');
  undo.type = 'button';
  undo.textContent = 'Undo';
  undo.onclick = () => updateGrid(async () => {
    await setRemoved({ ...post, updated_at: removedAt }, false);
    return 'Post restored.';
  });
  get('grid-status').append(' ', undo);
}

async function loadFeed(reset = true) {
  if (feedBusy || orderQueue.pending()) return;
  const more = get('more');
  feedBusy = true;
  more.disabled = true;
  if (reset) {
    videoPreviews.disconnect();
    grid.replaceChildren();
    renderedPosts.clear();
    cursor = null;
    postCount = 0;
    draftCount = 0;
    get('count').textContent = '';
    message(get('feed-status'), 'Loading posts…');
  }
  try {
    const pageSize = admin ? 60 : 30;
    let query = supabase.from('content_library_posts').select('id,title,kind,position,media,cover_path,published,reference,updated_at')
      .eq('library_slug', librarySlug).is('trashed_at', null)
      .order('position').order('updated_at', { ascending: false }).order('id');
    if (cursor) {
      const { position, updated_at: updated, id } = cursor;
      query = query.or(`position.gt.${position},and(position.eq.${position},updated_at.lt.${updated}),and(position.eq.${position},updated_at.eq.${updated},id.gt.${id})`);
    }
    const { data, error } = await query.limit(pageSize + 1);
    if (error) throw error;
    const posts = data.slice(0, pageSize);
    const paths = posts.map((post) => post.cover_path ?? post.media[0].path);
    const signed = paths.length ? await bucket.createSignedUrls(paths, 3600) : { data: [] };
    const urls = new Map((signed.data ?? []).map(({ path, signedUrl }) => [path, signedUrl]));
    for (const post of posts) renderedPosts.set(post.id, post);
    grid.append(...posts.map((post, index) => renderTile(post, urls.get(paths[index]), postCount + index + 1)));
    if (posts.length) cursor = posts.at(-1);
    postCount += posts.length;
    draftCount += posts.filter((post) => !post.published).length;
    gridControls?.updateButtons();
    if (admin) orderQueue.reset(gridOrder());
    get('sort-hint').hidden = !admin || postCount < 2;
    get('publish-drafts').hidden = !admin || !draftCount;
    get('count').textContent = postCount ? `${postCount}${data.length > pageSize ? '+' : ''} ${postCount === 1 ? 'post' : 'posts'}` : '';
    more.hidden = data.length <= pageSize;
    more.textContent = 'Load more posts';
    message(get('feed-status'), signed.error ? 'Some thumbnails are unavailable. Open a post to retry the preview.' :
      postCount ? '' : 'There are no posts to preview yet.');
  } catch {
    message(get('feed-status'), 'The feed couldn’t load. Select Retry to try again.');
    more.textContent = 'Retry';
    more.hidden = false;
  } finally {
    feedBusy = false;
    syncOrderControls();
  }
}

get('more').onclick = () => { if (!gridBusy) void loadFeed(false); };
get('sign-out').onclick = async () => {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) message(get('feed-status'), 'Sign-out failed. Please try again.');
  else location.replace('/admin/');
};
get('publish-drafts').onclick = () => {
  if (!confirm('Show all drafts in this library to the client?')) return;
  return updateGrid(async () => {
    const { error } = await supabase.from('content_library_posts').update({ published: true })
      .eq('library_slug', librarySlug).eq('published', false).is('trashed_at', null);
    if (error) throw error;
    return 'Drafts published.';
  });
};

async function start() {
  if (!librarySlug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(librarySlug)) {
    message(get('loading'), 'Open a content library from your Nickreative workspace.');
    return;
  }
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) {
    location.replace('/admin/');
    return;
  }
  const { data, error } = await supabase.auth.refreshSession();
  if (error) {
    if (error.status === 400 || error.status === 401) location.replace('/admin/');
    else message(get('loading'), 'Your session couldn’t be verified. Reload the page to try again.');
    return;
  }
  const { role, client } = data.user.app_metadata;
  admin = role === 'admin';
  if (!admin && !(role === 'library_viewer' && client === librarySlug)) {
    message(get('loading'), 'This library isn’t assigned to your account.');
    return;
  }
  const { data: library, error: libraryError } = await supabase.from('content_libraries')
    .select('name').eq('slug', librarySlug).maybeSingle();
  if (libraryError || !library) {
    message(get('loading'), 'This library is unavailable.');
    return;
  }
  const handle = profileHandles[librarySlug] ?? library.name;
  document.title = `${library.name} · Nickreative Content Library`;
  get('brand').textContent = handle;
  get('profile-name').textContent = handle === library.name ? '' : 'Quest on Wickham Terrace';
  get('viewer-profile').textContent = handle;
  get('mark').textContent = library.name[0];
  get('sign-out').hidden = false;
  if (admin) {
    const [{ setupEditor }, { setupBulk }, { createGridControls }] = await Promise.all([
      import('/assets/js/library-editor.js'), import('/assets/js/library-bulk.js'), import('/assets/js/library-grid.js')
    ]);
    gridControls = createGridControls({ grid, readOrder: gridOrder, movePost, deletePost });
    const options = { supabase, bucket, librarySlug, reload: refreshGrid };
    const openEditor = setupEditor(options);
    get('studio').hidden = false;
    get('new-post').hidden = false;
    get('new-post').onclick = setupBulk(options);
    get('edit-post').onclick = () => {
      viewer.close();
      openEditor(activePost);
    };
    get('remove-slide').onclick = () => {
      viewer.close();
      openEditor(activePost, activeSlide);
    };
  }
  get('library').hidden = false;
  message(get('loading'), '');
  await loadFeed();
}

start().catch(() => message(get('loading'), 'The library couldn’t open. Reload the page to try again.'));
