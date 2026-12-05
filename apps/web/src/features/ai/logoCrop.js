/**
 * Cropping a logo before it goes into the brand kit: the picture sits in a frame (the crop
 * area), can be zoomed and moved, and what is inside the frame becomes the logo. Everything is
 * in the browser; the result is a PNG (transparency kept) small enough for the brand kit.
 */
import { BRAND_KIT_LIMITS } from '@socialhub/shared';

/** Frame shapes the crop dialog offers: width / height, or null for the picture's own shape. */
export const CROP_SHAPES = Object.freeze({ square: 1, wide: 2, original: null });

export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 6;

/** The crop frame's size on screen for a `shape` and an image of `width` × `height`. */
export function frameSize({ shape, width, height, maxWidth = 320, maxHeight = 260 }) {
  const ratio = CROP_SHAPES[shape] ?? (width && height ? width / height : 1);
  let w = maxWidth;
  let h = w / ratio;
  if (h > maxHeight) {
    h = maxHeight;
    w = h * ratio;
  }
  return { width: Math.round(w), height: Math.round(h) };
}

/**
 * Where the picture is drawn inside a `frame`: at zoom 1 the whole picture fits (contain), the
 * offset moves its centre away from the frame's centre. Returns the drawn box in frame pixels.
 */
export function placement({ frame, width, height, zoom, offset }) {
  const fit = Math.min(frame.width / width, frame.height / height);
  const w = width * fit * zoom;
  const h = height * fit * zoom;
  return {
    x: (frame.width - w) / 2 + offset.x,
    y: (frame.height - h) / 2 + offset.y,
    w,
    h,
  };
}

/**
 * Keeps at least a little of the picture inside the frame, so it can never be dragged out of
 * sight entirely.
 */
export function clampOffset({ frame, width, height, zoom, offset }) {
  const box = placement({ frame, width, height, zoom, offset: { x: 0, y: 0 } });
  const keep = 24;
  const limitX = Math.max(0, (frame.width + box.w) / 2 - keep);
  const limitY = Math.max(0, (frame.height + box.h) / 2 - keep);
  return {
    x: Math.min(limitX, Math.max(-limitX, offset.x)),
    y: Math.min(limitY, Math.max(-limitY, offset.y)),
  };
}

export const clampZoom = (zoom) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));

/** Output sizes tried, largest first, until the logo fits in the brand kit. */
const OUTPUT_SIDES = [640, 512, 400, 320, 256, 192, 128];

/**
 * Draws what is inside the frame onto a canvas and returns it as a data URL the brand kit
 * accepts. Empty parts of the frame stay transparent (PNG). Throws when even the smallest
 * size is too large.
 */
export function cropToDataUrl({
  image,
  frame,
  zoom,
  offset,
  maxChars = BRAND_KIT_LIMITS.LOGO_MAX_CHARS,
}) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const box = placement({ frame, width, height, zoom, offset });
  // Never upscale beyond the picture's own detail.
  const detail = Math.max(1, width / box.w);
  const natural = Math.round(Math.max(frame.width, frame.height) * detail);
  const first = Math.min(natural, OUTPUT_SIDES[0]);
  const sides = [first, ...OUTPUT_SIDES.filter((s) => s < first)];

  for (const side of sides) {
    const scale = side / Math.max(frame.width, frame.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(frame.width * scale));
    canvas.height = Math.max(1, Math.round(frame.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot crop pictures.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, box.x * scale, box.y * scale, box.w * scale, box.h * scale);
    const png = canvas.toDataURL('image/png');
    if (png.length <= maxChars) return png;
  }
  throw new Error('This logo is too detailed to store. Crop it tighter or use a simpler file.');
}
