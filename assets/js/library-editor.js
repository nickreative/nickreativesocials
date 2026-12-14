import { fileItem, postKind, postMedia, requireStudio, uploadAsset } from './library-upload.js';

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
        action('Earlier', `Move slide ${index + 1} earlier`, () => shift(-1), index === 0),
        action('Later', `Move slide ${index + 1} later`, () => shift(1), index === selected.length - 1),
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
      const additions = [...mediaInput.files].map((file) => fileItem(file, librarySlug, post.id));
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
      if (coverInput.files[0]) cover = fileItem(coverInput.files[0], librarySlug, post.id, true);
      status.textContent = '';
      renderSelection();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      coverInput.value = '';
    }
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!selected.length) {
      status.textContent = 'Keep at least one file or delete the whole post from the grid.';
      return;
    }

    const payload = {
      kind: postKind(selected), published: fields.published.checked, reference: fields.reference.checked,
      media: postMedia(selected), cover_path: cover?.path ?? null
    };
    const attempted = [...selected, cover].filter((item) => item?.file && !uploaded.has(item.path));
    saving = true;
    get('editor-fields').disabled = get('close-editor').disabled = get('save').disabled = true;
    try {
      const userId = await requireStudio(supabase);
      for (const [index, item] of attempted.entries()) {
        await uploadAsset(supabase, bucket, item, userId, (percent) => {
          status.textContent = `Uploading ${index + 1} of ${attempted.length} · ${item.name} · ${percent}%`;
        });
        uploaded.add(item.path);
      }
      status.textContent = 'Saving post…';
      const save = supabase.from('content_library_posts').update(payload).eq('id', post.id).eq('updated_at', post.updated_at);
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
    post = existing;
    fields.published.checked = post.published ?? false;
    fields.reference.checked = post.reference ?? false;
    selected = [...post.media];
    if (removeIndex !== null) {
      selected.splice(removeIndex, 1);
      status.textContent = 'Slide removed from selection. Save post to apply.';
    }
    cover = post.cover_path ? { path: post.cover_path, name: 'Current cover' } : null;
    renderSelection();
    dialog.showModal();
  };
}
