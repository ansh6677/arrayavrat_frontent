/**
 * Shrinks a photo in the browser before it is uploaded.
 *
 * A phone photo is 3–8 MB and ~4000 px wide. Sending that over mobile data and
 * having the small backend instance decode it was slow enough to fail. Here the
 * long edge is capped at 1600 px and the result re-encoded as JPEG (~200 KB),
 * so the upload is quick and the server has almost nothing left to do.
 *
 * If the browser cannot decode the file (e.g. HEIC outside Safari), the
 * original is returned unchanged and the server decides what to do with it.
 */
export async function shrinkPhoto(file: File, maxEdge = 1600, quality = 0.85): Promise<File> {
  if (!file.type.startsWith('image/') && file.type !== '') return file;
  try {
    const bitmap = await loadBitmap(file);
    const w = bitmap.width;
    const h = bitmap.height;
    const factor = Math.min(1, maxEdge / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * factor));
    const th = Math.max(1, Math.round(h * factor));

    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // JPEG has no transparency: paint white first so a transparent PNG does not turn black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(bitmap, 0, 0, tw, th);
    if ('close' in bitmap) (bitmap as ImageBitmap).close();

    const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob) return file;
    // Never make a small file bigger.
    if (blob.size >= file.size && factor === 1 && file.type === 'image/jpeg') return file;
    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      // Respects the phone's EXIF rotation, so portrait shots stay upright.
      return await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    } catch {
      /* fall through to <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}
