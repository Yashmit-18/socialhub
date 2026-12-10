/**
 * "Text on a picture": a short headline (such as "50% OFF this weekend") drawn on a picture in
 * the browser, on a bar at the top or bottom or a badge in the middle, in a brand colour. The
 * result is a new JPEG the composer uploads like any photo, so what is posted is what is shown.
 */
import { bitmapOf, fetchImage } from './stamp.js';

export const TEXT_OVERLAY_MAX = 60;
export const TEXT_LAYOUTS = Object.freeze({ TOP: 'top', BOTTOM: 'bottom', CENTER: 'center' });

export const overlayName = (fileName = 'image') =>
  `${String(fileName).replace(/\.[^.]+$/, '') || 'image'}-text.jpg`;

/** Words into at most as many lines as fit `maxWidth` (`measure` gives a string's width). */
export function wrapText(text, maxWidth, measure) {
  const words = String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Where the text goes on a `width` × `height` picture: the largest font size (from about 8.5%
 * of the width down to 3.5%) at which the text fits in two lines, the lines, and the box behind
 * them. `measureAt(text, size)` gives a string's width at a font size.
 */
export function overlayLayout({ width, height, text, layout, measureAt }) {
  const pad = Math.round(width * 0.045);
  const center = layout === TEXT_LAYOUTS.CENTER;
  const maxTextWidth = (center ? width * 0.82 : width) - 2 * pad;
  const largest = Math.round(width * 0.085);
  const smallest = Math.max(10, Math.round(width * 0.035));
  const step = Math.max(1, Math.round(width * 0.004));
  let size = smallest;
  let lines = [];
  for (let s = largest; s >= smallest; s -= step) {
    const wrapped = wrapText(text, maxTextWidth, (str) => measureAt(str, s));
    if (wrapped.length <= 2 && wrapped.every((l) => measureAt(l, s) <= maxTextWidth)) {
      size = s;
      lines = wrapped;
      break;
    }
  }
  if (lines.length === 0) {
    lines = wrapText(text, maxTextWidth, (str) => measureAt(str, smallest)).slice(0, 2);
  }
  const lineHeight = Math.round(size * 1.2);
  const textHeight = lines.length * lineHeight;
  const boxHeight = textHeight + 2 * pad;
  let box;
  if (center) {
    const widest = Math.max(...lines.map((l) => measureAt(l, size)));
    const w = Math.min(width - 2 * pad, Math.round(widest + 3 * pad));
    box = {
      x: Math.round((width - w) / 2),
      y: Math.round((height - boxHeight) / 2),
      w,
      h: boxHeight,
    };
  } else {
    box = {
      x: 0,
      y: layout === TEXT_LAYOUTS.TOP ? 0 : height - boxHeight,
      w: width,
      h: boxHeight,
    };
  }
  return { fontSize: size, lines, lineHeight, box, radius: center ? Math.round(size * 0.45) : 0 };
}

const fontAt = (size) => `700 ${size}px "Inter Variable", Inter, "Segoe UI", system-ui, sans-serif`;

/** Draws `text` on `image` (a Blob) → a JPEG Blob of the same size. */
export async function textOverlayImage(image, { text, layout, background, color = '#ffffff' }) {
  const picture = await bitmapOf(image);
  const width = picture.width;
  const height = picture.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0, width, height);
  const measureAt = (str, size) => {
    ctx.font = fontAt(size);
    return ctx.measureText(str).width;
  };
  const spot = overlayLayout({ width, height, text, layout, measureAt });
  ctx.fillStyle = background;
  ctx.globalAlpha = layout === TEXT_LAYOUTS.CENTER ? 0.94 : 0.9;
  ctx.beginPath();
  if (spot.radius && ctx.roundRect)
    ctx.roundRect(spot.box.x, spot.box.y, spot.box.w, spot.box.h, spot.radius);
  else ctx.rect(spot.box.x, spot.box.y, spot.box.w, spot.box.h);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.font = fontAt(spot.fontSize);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const top = spot.box.y + (spot.box.h - spot.lines.length * spot.lineHeight) / 2;
  spot.lines.forEach((line, i) => {
    ctx.fillText(line, spot.box.x + spot.box.w / 2, top + spot.lineHeight * (i + 0.5));
  });
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The text could not be added.'))),
      'image/jpeg',
      0.92,
    );
  });
}

/** The picture at `source` (a File/Blob or a link) with the text on it, as a File. */
export async function textOverlayFile(source, options, fileName) {
  const blob = source instanceof Blob ? source : await fetchImage(source);
  const done = await textOverlayImage(blob, options);
  return new File([done], overlayName(fileName), { type: 'image/jpeg' });
}

/** White text on dark colours, dark text on light ones. */
export function textColorFor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#111827' : '#ffffff';
}
