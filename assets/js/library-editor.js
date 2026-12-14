const fileTypes = {
  'image/jpeg': ['image', 'jpg'],
  'image/png': ['image', 'png'],
  'image/webp': ['image', 'webp'],
  'video/mp4': ['video', 'mp4'],
  'video/webm': ['video', 'webm']
};
const maxBytes = 500 * 1024 * 1024;
const chunkSize = 6 * 1024 * 1024;
const get = (id) => document.getElementById(id);

function mediaPaths(post) {
  return [...post.media.map((item) => item.path), post.cover_path].filter(Boolean);
}

export function setupEditor({ supabase, bucket, librarySlug, reload }) {
  const dialog = get('editor');
  const form = get('post-form');
  const fields = form.elements;
  const status = get('save-status');
  const coverInput = get('pick-cover');
  const mediaInput = get('pick-media');
  let post;
  let selected;
  let cover;
  let saving = false;
  let uploaded = new Set();

  function fileItem(file, imageOnly = false) {
    const type = fileTypes[file.type];
    if (!type || (imageOnly && type[0] !== 'image')) throw new Error(`${file.name} has an unsupported file type.`);
    if (!file.size || file.size > maxBytes) throw new Error(`${file.name} must be between 1 byte and 500 MB.`);
    return { file, kind: type[0], name: file.name, path: `${librarySlug}/${post.id}/${crypto.randomUUID()}.${type[1]}` };
  }

  function action(label, description, callback, disabled = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-label', description);
    button.disabled = disabled;
    button.onclick = callback;
    return button;
  }

  function renderSelection() {
    get('selected-media').replaceChildren(...selected.map((item, index) => {
      const row = document.createElement('li');
      row.textContent = item.name;
      function shift(offset) {
        const destination = index + offset;
        [selected[index], selected[destination]] = [selected[destination], selected[index]];
        renderSelection();
        get('selected-media').children[destination].querySelector('button:not(:disabled)')?.focus();
      }
      row.append(
        action('↑', `Move ${item.name} earlier`, () => shift(-1), index === 0),
        action('↓', `Move ${item.name} later`, () => shift(1), index === selected.length - 1),
        action('Remove', `Remove ${item.name}`, () => { selected.splice(index, 1); renderSelection(); })
      );
      return row;
    }));
    const coverDetails = get('selected-cover');
    coverDetails.textContent = cover?.name ?? '';
    if (cover) coverDetails.append(action('Remove', 'Remove cover image', () => { cover = null; renderSelection(); }));
  }

  mediaInput.onchange = () => {
    try {
      const additions = [...mediaInput.files].map((file) => fileItem(file));
      if (selected.length + additions.length > 20) throw new Error('A carousel can have up to 20 slides.');
      selected.push(...additions);
      status.textContent = '';
      renderSelection();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      mediaInput.value = '';
    }
  };

  coverInput.onchange = () => {
    try {
      if (coverInput.files[0]) cover = fileItem(coverInput.files[0], true);
      status.textContent = '';
      renderSelection();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      coverInput.value = '';
    }
  };

  async function upload(item, userId, index, total) {
    if (!item.file || uploaded.has(item.path)) return;
    const label = `Uploading ${index} of ${total} · ${item.name}`;
    status.textContent = label;
    await import('/assets/js/vendor/tus-4.3.1.js');
    const task = new globalThis.tus.Upload(item.file, {
      endpoint: 'https://tgvtmwdmwnzwqjzqxbkj.storage.supabase.co/storage/v1/upload/resumable',
      chunkSize,
      retryDelays: [0, 1000, 3000, 6000],
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      fingerprint: async () => `nickreative-content-library:${item.path}`,
      metadata: { bucketName: 'content-library', objectName: item.path, contentType: item.file.type },
      onBeforeRequest: async (request) => {
        const { data } = await supabase.auth.getSession();
        if (data.session?.user.id !== userId) throw new Error('Your studio session changed. Sign in again before uploading.');
        request.setHeader('Authorization', `Bearer ${data.session.access_token}`);
      },
      onProgress: (done, size) => { status.textContent = `${label} · ${Math.round(done / size * 100)}%`; }
    });
    await new Promise((resolve, reject) => {
      task.options.onSuccess = resolve;
      task.options.onError = reject;
      task.findPreviousUploads().then(([previous]) => {
        if (previous) task.resumeFromPreviousUpload(previous);
        task.start();
      }).catch(reject);
    });
    uploaded.add(item.path);
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    const kind = fields.kind.value;
    const correctFormat = kind === 'carousel' ? selected.length >= 2 :
      selected.length === 1 && selected[0].kind === (kind === 'reel' ? 'video' : 'image');
    const title = fields.title.value.trim();
    if (!title || !correctFormat) {
      status.textContent = !title ? 'Add a title.' : {
        photo: 'Choose one image for a photo post.',
        carousel: 'Choose 2 to 20 images or videos for a carousel.',
        reel: 'Choose one video for a reel.'
      }[kind];
      return;
    }

    const payload = {
      id: post.id, library_slug: librarySlug, title, kind,
      caption: fields.caption.value.trim(), position: Number(fields.position.value),
      published: fields.published.checked, reference: fields.reference.checked,
      media: selected.map(({ name, kind: mediaKind, path }) => ({ name, kind: mediaKind, path })),
      cover_path: cover?.path ?? null
    };
    const attempted = [...selected, cover].filter((item) => item?.file && !uploaded.has(item.path));
    saving = true;
    get('editor-fields').disabled = get('close-editor').disabled = get('save').disabled = true;
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || auth.user?.app_metadata.role !== 'admin') throw new Error('Your studio session expired. Sign in again before saving.');
      for (const [index, item] of attempted.entries()) await upload(item, auth.user.id, index + 1, attempted.length);
      status.textContent = 'Saving post…';
      const table = supabase.from('content_library_posts');
      const save = post.updated_at ? table.update(payload).eq('id', post.id).eq('updated_at', post.updated_at) : table.insert(payload);
      const { data, error } = await save.select().maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('This post changed in another tab. Close this editor and reopen the post before making changes.');

      const kept = new Set(mediaPaths(payload));
      const unused = [...new Set([...mediaPaths(post), ...uploaded])].filter((path) => !kept.has(path));
      uploaded.clear();
      if (unused.length) await bucket.remove(unused);
      dialog.close();
      await reload();
    } catch (error) {
      status.textContent = error?.message || 'The post couldn’t be saved. Please try again.';
    } finally {
      saving = false;
      get('editor-fields').disabled = get('close-editor').disabled = get('save').disabled = false;
    }
  };

  get('close-editor').onclick = () => dialog.close();
  dialog.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    const unused = [...uploaded];
    uploaded.clear();
    if (unused.length) void bucket.remove(unused);
  });

  return (existing, removeIndex = null) => {
    form.reset();
    status.textContent = '';
    post = existing ?? { id: crypto.randomUUID(), media: [] };
    get('editor-heading').textContent = existing ? 'Edit post' : 'Add post';
    fields.title.value = post.title ?? '';
    fields.caption.value = post.caption ?? '';
    fields.kind.value = post.kind ?? 'photo';
    fields.position.value = post.position ?? 0;
    fields.published.checked = post.published ?? false;
    fields.reference.checked = post.reference ?? false;
    selected = [...post.media];
    if (removeIndex !== null) {
      selected.splice(removeIndex, 1);
      if (selected.length === 1) fields.kind.value = selected[0].kind === 'video' ? 'reel' : 'photo';
      status.textContent = 'Slide removed from selection. Save post to apply.';
    }
    cover = post.cover_path ? { path: post.cover_path, name: 'Current cover' } : null;
    renderSelection();
    dialog.showModal();
  };
}
