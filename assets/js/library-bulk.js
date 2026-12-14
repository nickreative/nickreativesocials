import { fileItem, postKind, postMedia, reelCover, requireStudio, uploadAsset } from './library-upload.js';

const get = (id) => document.getElementById(id);
const collator = new Intl.Collator(undefined, { numeric: true });
const sorted = (files) => [...files].sort((a, b) => collator.compare(a.name, b.name));

export function setupBulk({ supabase, bucket, librarySlug, reload }) {
  const dialog = get('bulk');
  const form = get('bulk-form');
  const status = get('bulk-status');
  const fields = get('bulk-fields');
  const close = get('close-bulk');
  const save = get('save-bulk');
  let jobs = [];
  let running = false;

  function readSelection() {
    const singles = sorted(get('bulk-media').files);
    const slides = sorted(get('bulk-carousel').files);
    const references = sorted(get('bulk-reference').files);
    if (slides.length === 1 || slides.length > 20) throw new Error('Select 2 to 20 files for a carousel.');
    if (!(singles.length || slides.length || references.length)) throw new Error('Select photos, reels or carousel slides.');
    const groups = [
      ...singles.map((file) => ({ files: [file], reference: false })),
      ...references.map((file) => ({ files: [file], reference: true })),
      ...(slides.length ? [{ files: slides, reference: false }] : [])
    ];
    return groups.map(({ files, reference }) => {
      const id = crypto.randomUUID();
      const media = files.map((file) => fileItem(file, librarySlug, id, reference));
      return { id, media, reference, uploaded: new Set(), done: false };
    });
  }

  async function firstPosition() {
    const { data, error } = await supabase.from('content_library_posts').select('position')
      .eq('library_slug', librarySlug).is('trashed_at', null).order('position', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return (data?.position ?? -1) + 1;
  }

  async function writeJob(job, userId, published, describe) {
    const kind = postKind(job.media);
    if (kind === 'reel' && job.cover === undefined) {
      const cover = await reelCover(job.media[0].file);
      job.cover = cover ? fileItem(cover, librarySlug, job.id, true) : null;
    }

    for (const item of [...job.media, job.cover].filter(Boolean)) {
      if (job.uploaded.has(item.path)) continue;
      await uploadAsset(supabase, bucket, item, userId, (percent) => describe(`${item.name} · ${percent}%`));
      job.uploaded.add(item.path);
    }

    const originalName = job.media[0].name.replace(/\.[^.]+$/, '');
    const title = kind === 'carousel' ? `Carousel · ${originalName}` : originalName;
    const { error } = await supabase.from('content_library_posts').upsert({
      id: job.id, library_slug: librarySlug, title: title.trim().slice(0, 120) || kind, kind,
      position: job.position, media: postMedia(job.media), cover_path: job.cover?.path ?? null,
      published, reference: job.reference
    }, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw error;
    job.done = true;
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (running) return;
    try {
      if (!jobs.length) jobs = readSelection();
    } catch (error) {
      status.textContent = error.message;
      return;
    }

    const published = form.elements.published.checked;
    running = fields.disabled = close.disabled = save.disabled = true;
    try {
      const userId = await requireStudio(supabase);
      if (jobs[0].position === undefined) {
        const next = await firstPosition();
        jobs.forEach((job, index) => { job.position = next + index; });
      }
      let cursor = 0;
      let completed = jobs.filter((job) => job.done).length;
      const failures = [];
      const describe = (current) => { status.textContent = `${completed} of ${jobs.length} posts saved · ${current}`; };
      const worker = async () => {
        while (cursor < jobs.length) {
          const job = jobs[cursor++];
          if (job.done) continue;
          try {
            await writeJob(job, userId, published, describe);
            completed += 1;
            describe(job.media[0].name);
          } catch (error) {
            failures.push(`${job.media[0].name}: ${error.message}`);
          }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      await reload();
      if (failures.length) {
        status.textContent = `${completed} of ${jobs.length} posts saved. Retry ${failures.length} failed ${failures.length === 1 ? 'post' : 'posts'}. ${failures[0]}`;
        save.textContent = 'Retry failed posts';
      } else {
        get('grid-status').textContent = `${completed} posts added${published ? '.' : ' as drafts.'}`;
        get('grid-status').hidden = false;
        dialog.close();
      }
    } catch (error) {
      status.textContent = error.message || 'The upload couldn’t finish. Try again.';
    } finally {
      running = close.disabled = save.disabled = false;
      fields.disabled = Boolean(jobs.length);
    }
  };

  close.onclick = () => dialog.close();
  dialog.addEventListener('cancel', (event) => { if (running) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    const abandoned = jobs.filter((job) => !job.done).flatMap((job) => [...job.uploaded]);
    if (abandoned.length) void bucket.remove(abandoned);
    jobs = [];
    fields.disabled = false;
    form.reset();
    status.textContent = '';
    save.textContent = 'Upload posts';
  });

  return () => dialog.showModal();
}
