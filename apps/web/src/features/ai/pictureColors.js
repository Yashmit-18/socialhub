/**
 * Brand colours from a picture (Brand kit › "Colours from a picture"): the main colours of a
 * screenshot or logo, worked out in the browser. The picture is never uploaded.
 */

/** Largest side the picture is shrunk to before its colours are counted. */
const SAMPLE_SIZE = 96;
/** Colours closer than this (RGB distance) count as one. */
const MIN_DISTANCE = 56;
/** Colours covering less of the picture than this (share of its pixels) are left out. */
const MIN_SHARE = 0.01;

const hex = (value) => value.toString(16).padStart(2, '0');
const toHex = ([r, g, b]) => `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * The main colours of RGBA pixel data, at most `max`, as #RRGGBB codes. Colours that cover more
 * of the picture come first, with lively colours ahead of greys, whites and blacks of the same
 * size (backgrounds are rarely the brand colour). Transparent pixels, and colours covering less
 * than 1% of the picture (such as the blend along the edge of two colours), are left out.
 */
export function dominantColors(data, max = 6) {
  const buckets = new Map();
  let total = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    total += 1;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, count: 0 };
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.count += 1;
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()]
    .filter((bucket) => bucket.count >= total * MIN_SHARE)
    .map((bucket) => {
      const color = [bucket.r, bucket.g, bucket.b].map((sum) => Math.round(sum / bucket.count));
      const lively = (Math.max(...color) - Math.min(...color)) / 255;
      return { color, score: bucket.count * (0.25 + lively) };
    })
    .sort((a, b) => b.score - a.score);
  const picked = [];
  for (const { color } of ranked) {
    if (picked.some((other) => distance(other, color) < MIN_DISTANCE)) continue;
    picked.push(color);
    if (picked.length >= max) break;
  }
  return picked.map(toHex);
}

/** The picture `file` as an image element, loaded. */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This picture could not be opened. Use a PNG, JPEG or WebP picture.'));
    };
    image.src = url;
  });
}

/** The main colours of a picture file (PNG, JPEG or WebP), in the browser. */
export async function colorsFromImage(file, max = 6) {
  const image = await loadImage(file);
  const scale = Math.min(1, SAMPLE_SIZE / Math.max(image.naturalWidth, image.naturalHeight, 1));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser cannot read the colours of a picture.');
  context.drawImage(image, 0, 0, width, height);
  return dominantColors(context.getImageData(0, 0, width, height).data, max);
}
