const fileTypes = {
  'image/jpeg': ['image', 'jpg'],
  'image/png': ['image', 'png'],
  'image/webp': ['image', 'webp'],
  'video/mp4': ['video', 'mp4'],
  'video/webm': ['video', 'webm']
};
const maxBytes = 500 * 1024 * 1024;
const chunkSize = 6 * 1024 * 1024;

export function fileItem(file, librarySlug, postId, imageOnly = false) {
  const type = fileTypes[file.type];
  if (!type || (imageOnly && type[0] !== 'image')) throw new Error(`${file.name} has an unsupported file type.`);
  if (!file.size || file.size > maxBytes) throw new Error(`${file.name} must be between 1 byte and 500 MB.`);
  return { file, kind: type[0], name: file.name, path: `${librarySlug}/${postId}/${crypto.randomUUID()}.${type[1]}` };
}

export function postKind(media) {
  if (media.length > 1) return 'carousel';
  return media[0].kind === 'video' ? 'reel' : 'photo';
}

export function postMedia(media) {
  return media.map(({ name, kind, path }) => ({ name, kind, path }));
}

export async function requireStudio(supabase) {
  const { data, error } = await supabase.auth.getUser();
  if (error || data.user?.app_metadata.role !== 'admin') throw new Error('Your studio session expired. Sign in again before saving.');
  return data.user.id;
}

async function verifyUpload(bucket, item, error) {
  // A retried upload may encounter an object saved before the earlier connection dropped.
  const { data } = await bucket.info(item.path);
  if (Number(data?.size) !== item.file.size) throw error;
}

export async function uploadAsset(supabase, bucket, item, userId, onProgress) {
  if (item.file.size <= chunkSize) {
    onProgress(0);
    const { data: current } = await supabase.auth.getSession();
    if (current.session?.user.id !== userId) throw new Error('Your studio session changed. Sign in again before uploading.');
    const { error } = await bucket.upload(item.path, item.file, { contentType: item.file.type });
    if (error) await verifyUpload(bucket, item, error);
    onProgress(100);
    return;
  }

  await import('/assets/js/vendor/tus-4.3.1.js');
  await new Promise((resolve, reject) => {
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
      onProgress: (done, size) => onProgress(Math.round(done / size * 100)),
      onSuccess: resolve,
      onError: reject
    });
    task.findPreviousUploads().then(([previous]) => {
      if (previous) task.resumeFromPreviousUpload(previous);
      task.start();
    }).catch(reject);
  }).catch((error) => verifyUpload(bucket, item, error));
}

export async function reelCover(file) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(reject, 4500);
      video.onerror = () => { clearTimeout(timer); reject(); };
      video.onseeked = () => { clearTimeout(timer); resolve(); };
      video.onloadedmetadata = () => { video.currentTime = Math.min(0.35, video.duration / 3); };
      video.src = url;
    });
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 700 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.87));
    return blob ? new File([blob], 'Reel cover.jpg', { type: 'image/jpeg' }) : null;
  } catch {
    return null;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
