import { supabase } from '/assets/js/supabase.js';

const get = (id) => document.getElementById(id);
const bucket = supabase.storage.from('content-library');
const librarySlug = new URLSearchParams(location.search).get('client');
const kindNames = { photo: 'Photo', carousel: 'Carousel', reel: 'Reel' };
const pageSize = 24;
let admin = false;
let filter = 'all';
let lastPost = null;
let postCount = 0;
let feedRequest = 0;
let viewerRequest = 0;
let activePost;
let activeSlide = 0;
let gridControls;
let gridBusy = false;
let feedBusy = false;

const grid = get('grid');
const viewer = get('viewer');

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
    if (inGrid) video.setAttribute('aria-hidden', 'true');
    return video;
  }
  const image = document.createElement('img');
  image.src = url;
  image.alt = alt;
  image.loading = inGrid ? 'lazy' : 'eager';
  return image;
}

async function openPost(post) {
  activePost = post;
  activeSlide = 0;
  get('post-title').textContent = post.title;
  const state = post.trashed_at ? ' · In Trash' : post.published ? '' : ' · Draft';
  const reference = post.reference ? ' · Reference photos' : '';
  get('post-kind').textContent = kindNames[post.kind] + reference + state;
  get('post-caption').textContent = post.caption;
  get('edit-post').hidden = !admin || Boolean(post.trashed_at);
  get('remove-slide').hidden = !admin || Boolean(post.trashed_at) || post.kind !== 'carousel';
  viewer.showModal();
  await showSlide();
}

async function showSlide() {
  const request = ++viewerRequest;
  const asset = activePost.media[activeSlide];
  const stage = get('post-media');
  const download = get('download');
  stage.textContent = 'Loading media…';
  message(get('post-error'), '');
  download.disabled = true;
  get('slide-controls').hidden = activePost.media.length === 1;
  get('slide-index').textContent = `${activeSlide + 1} of ${activePost.media.length}`;
  get('previous').disabled = activeSlide === 0;
  get('next').disabled = activeSlide === activePost.media.length - 1;

  const { data, error } = await bucket.createSignedUrl(asset.path, 3600);
  if (request !== viewerRequest || !viewer.open) return;
  if (error || !data?.signedUrl) {
    stage.textContent = 'This asset could not be loaded.';
    return;
  }

  const media = mediaNode(asset.kind, data.signedUrl, activePost.title);
  media.addEventListener('error', () => {
    if (request === viewerRequest) stage.textContent = 'This asset could not be previewed. You can still download the original.';
  });
  stage.replaceChildren(media);
  download.disabled = false;
}

async function downloadAsset() {
  const request = viewerRequest;
  const asset = activePost.media[activeSlide];
  const download = get('download');
  message(get('post-error'), '');
  download.disabled = true;
  try {
    const { data, error } = await bucket.createSignedUrl(asset.path, 120, { download: asset.name });
    if (request !== viewerRequest || !viewer.open) return;
    if (error || !data?.signedUrl) throw error;
    const link = document.createElement('a');
    link.href = data.signedUrl;
    link.rel = 'noreferrer';
    document.body.append(link);
    link.click();
    link.remove();
  } catch {
    if (request === viewerRequest) message(get('post-error'), 'Download unavailable. Please try again.');
  } finally {
    if (request === viewerRequest) download.disabled = false;
  }
}

viewer.addEventListener('close', () => {
  ++viewerRequest;
  get('post-media').replaceChildren();
});
get('previous').onclick = () => { activeSlide -= 1; void showSlide(); };
get('next').onclick = () => { activeSlide += 1; void showSlide(); };
get('download').onclick = downloadAsset;
viewer.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.target instanceof HTMLVideoElement) return;
  const button = { ArrowLeft: get('previous'), ArrowRight: get('next') }[event.key];
  if (!button || button.disabled || button.closest('[hidden]')) return;
  event.preventDefault();
  button.click();
});

const videoPreviews = new IntersectionObserver((entries, observer) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const tile = entry.target;
    tile.prepend(mediaNode('video', tile.dataset.preview, '', true));
    observer.unobserve(tile);
  }
});

function renderTile(post, url) {
  const tile = document.createElement('button');
  tile.className = 'tile';
  const reference = post.reference ? ' · Reference photos' : '';
  tile.type = 'button';
  tile.setAttribute('aria-label', `${post.title} · ${kindNames[post.kind]}${reference}${post.published ? '' : ' · Draft'}`);
  tile.onclick = () => openPost(post);
  if (url && !post.cover_path && post.media[0].kind === 'video') {
    tile.dataset.preview = url;
    videoPreviews.observe(tile);
  } else if (url) {
    tile.append(mediaNode('image', url, '', true));
  }
  const title = document.createElement('span');
  title.className = 'tile-title';
  title.textContent = post.title;
  tile.append(title);
  if (post.reference) {
    const badge = document.createElement('span');
    badge.className = 'tile-reference';
    badge.textContent = 'Reference photos';
    tile.append(badge);
  }
  if (post.kind !== 'photo') {
    const format = document.createElement('span');
    format.className = 'tile-type';
    format.textContent = post.kind === 'carousel' ? `Carousel · ${post.media.length}` : '▶ Reel';
    tile.append(format);
  }
  if (!post.published && !post.trashed_at) {
    const draft = document.createElement('span');
    draft.className = 'draft';
    draft.textContent = 'Draft';
    tile.append(draft);
  }
  return gridControls ? gridControls.wrap(post, tile, filter === 'all') : tile;
}

function gridOrder() {
  return [...grid.querySelectorAll('.grid-entry')].map((entry) => entry.dataset.post);
}

async function refreshGrid() {
  const previousCount = postCount;
  await loadFeed();
  for (let loaded = postCount; loaded < previousCount && !get('more').hidden;) {
    await loadFeed(false);
    if (postCount === loaded) break;
    loaded = postCount;
  }
}

async function updateGrid(action) {
  if (gridBusy || feedBusy) return;
  gridBusy = true;
  message(get('grid-status'), 'Saving changes…');
  try {
    const notice = await action();
    await refreshGrid();
    message(get('grid-status'), notice);
  } catch (error) {
    await refreshGrid();
    message(get('grid-status'), error.message || 'The grid could not be changed. Try again.');
  } finally {
    gridBusy = false;
  }
}

async function movePost(source, destination, focus) {
  if (filter !== 'all') return;
  const current = gridOrder();
  const from = current.indexOf(source);
  const to = current.indexOf(destination);
  if (from === -1 || to === -1 || from === to) return;
  const desired = [...current];
  desired.splice(to, 0, ...desired.splice(from, 1));
  await updateGrid(async () => {
    const { error } = await supabase.rpc('reorder_content_library_posts', {
      target_library: librarySlug, current_order: current, desired_order: desired
    });
    if (error) throw error;
    return 'Grid order saved.';
  });
  if (focus) {
    const moved = grid.querySelector(`[data-post="${CSS.escape(source)}"]`);
    (moved?.querySelector(`.move-${focus}:not(:disabled)`) ?? moved?.querySelector('.tile'))?.focus();
  }
}

function changeTrash(post) {
  const restoring = Boolean(post.trashed_at);
  return updateGrid(async () => {
    const { data, error } = await supabase.from('content_library_posts')
      .update({ trashed_at: restoring ? null : new Date().toISOString(), published: false })
      .eq('id', post.id).eq('library_slug', librarySlug).eq('updated_at', post.updated_at)
      .select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('This post changed in another tab. The grid has been refreshed.');
    return restoring ? 'Post restored as a draft.' : 'Post moved to Trash. You can restore it from the Trash tab.';
  });
}

async function loadFeed(reset = true) {
  const request = ++feedRequest;
  const more = get('more');
  feedBusy = true;
  more.disabled = true;
  if (reset) {
    videoPreviews.disconnect();
    grid.replaceChildren();
    lastPost = null;
    postCount = 0;
    get('count').textContent = '';
    message(get('feed-status'), 'Loading posts…');
  }
  try {
    let query = supabase.from('content_library_posts').select()
      .eq('library_slug', librarySlug)
      .order('position').order('updated_at', { ascending: false }).order('id');
    query = filter === 'trash' ? query.not('trashed_at', 'is', null) : query.is('trashed_at', null);
    if (filter !== 'all' && filter !== 'trash') query = query.eq('kind', filter);
    if (lastPost) {
      const { position, updated_at: updated, id } = lastPost;
      query = query.or(`position.gt.${position},and(position.eq.${position},updated_at.lt.${updated}),and(position.eq.${position},updated_at.eq.${updated},id.gt.${id})`);
    }
    const { data, error } = await query.limit(pageSize + 1);
    if (error) throw error;
    const posts = data.slice(0, pageSize);
    const paths = posts.map((post) => post.cover_path ?? post.media[0].path);
    const signed = paths.length ? await bucket.createSignedUrls(paths, 3600) : { data: [] };
    if (request !== feedRequest) return;
    const urls = new Map((signed.data ?? []).map(({ path, signedUrl }) => [path, signedUrl]));
    grid.append(...posts.map((post, i) => renderTile(post, urls.get(paths[i]))));
    if (posts.length) lastPost = posts.at(-1);
    postCount += posts.length;
    gridControls?.updateButtons();
    get('sort-hint').hidden = !admin || filter !== 'all' || postCount < 2;
    get('count').textContent = postCount ? `${postCount} ${postCount === 1 ? 'post' : 'posts'}` : '';
    more.hidden = data.length <= pageSize;
    message(get('feed-status'), signed.error ? 'Some previews are unavailable. Open a post to try loading its assets.' :
      postCount ? '' : {
        all: 'This library is ready for its first posts.',
        trash: 'Trash is empty.'
      }[filter] ?? 'There are no posts in this format yet.');
  } catch {
    if (request === feedRequest) {
      message(get('feed-status'), 'The feed couldn’t load. Select Retry to try again.');
      more.textContent = 'Retry';
      more.hidden = false;
      return;
    }
  } finally {
    if (request === feedRequest) {
      more.disabled = false;
      feedBusy = false;
    }
  }
  if (request === feedRequest) more.textContent = 'Load more posts';
}

get('more').onclick = () => { if (!gridBusy) void loadFeed(false); };
get('filters').onclick = (event) => {
  const button = event.target.closest('[data-filter]');
  if (!button || button.dataset.filter === filter || gridBusy) return;
  message(get('grid-status'), '');
  filter = button.dataset.filter;
  for (const option of get('filters').querySelectorAll('button')) option.setAttribute('aria-pressed', String(option === button));
  void loadFeed();
};
get('sign-out').onclick = async () => {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) message(get('feed-status'), 'Sign-out failed. Please try again.');
  else location.replace('/admin/');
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
  document.title = `${library.name} · Nickreative Content Library`;
  get('brand').textContent = library.name;
  get('mark').textContent = library.name[0];
  get('sign-out').hidden = false;
  if (admin) {
    const [{ setupEditor }, { createGridControls }] = await Promise.all([
      import('/assets/js/library-editor.js'), import('/assets/js/library-grid.js')
    ]);
    gridControls = createGridControls({ grid, readOrder: gridOrder, movePost, changeTrash });
    get('filters').querySelector('[data-filter="trash"]').hidden = false;
    const openEditor = setupEditor({ supabase, bucket, librarySlug, reload: loadFeed });
    get('studio').hidden = false;
    get('new-post').hidden = false;
    get('new-post').onclick = () => openEditor();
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
