/**
 * Design pictures (Brand kit › Picture designs) are sent to OpenAI with every ChatGPT picture,
 * so a large photo is made smaller in the browser before it is uploaded: at most DESIGN_SIDE_MAX
 * pixels on its long side, as JPEG. A picture that is already small is uploaded as it is, and so
 * is any picture this browser cannot redraw.
 */
export const DESIGN_SIDE_MAX = 1536;
/** A picture smaller than this on both sides and in bytes is left as it is. */
const SMALL_BYTES = 3 * 1024 * 1024;
const JPEG_QUALITY = 0.9;

export async function shrinkDesignPicture(file, { sideMax = DESIGN_SIDE_MAX } = {}) {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const scale = Math.min(1, sideMax / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= SMALL_BYTES) return file;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return file;
    // JPEG has no transparency: a transparent part becomes white, not black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'design'}.jpg`, {
      type: 'image/jpeg',
    });
  } catch {
    return file;
  } finally {
    bitmap.close?.();
  }
}
