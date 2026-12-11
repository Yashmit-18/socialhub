/**
 * "Review to post": a square quote picture (1080 × 1080) with a customer's words and name, in
 * the brand colours, drawn in the browser. The brand kit's logo and frame are added when it has
 * them. Nothing is sent anywhere to make it.
 */
import { canStamp, stampImage } from './stamp.js';
import { textColorFor, wrapText } from './textOverlay.js';

export const QUOTE_CARD_SIZE = 1080;

/**
 * Where the quote goes: the largest font size (72 px down to 34 px on 1080) at which it fits in
 * seven lines, the lines, and where the block starts so that it sits in the middle.
 */
export function quoteLayout({ size = QUOTE_CARD_SIZE, quote, measureAt }) {
  const margin = Math.round(size * 0.1);
  const maxWidth = size - 2 * margin;
  const largest = Math.round(size * (72 / 1080));
  const smallest = Math.round(size * (34 / 1080));
  let fontSize = smallest;
  let lines = wrapText(quote, maxWidth, (s) => measureAt(s, smallest)).slice(0, 7);
  for (let s = largest; s >= smallest; s -= 2) {
    const wrapped = wrapText(quote, maxWidth, (str) => measureAt(str, s));
    if (wrapped.length <= 7 && wrapped.every((l) => measureAt(l, s) <= maxWidth)) {
      fontSize = s;
      lines = wrapped;
      break;
    }
  }
  const lineHeight = Math.round(fontSize * 1.3);
  const authorSize = Math.round(size * (34 / 1080));
  const blockHeight = lines.length * lineHeight + authorSize * 2.4;
  return {
    fontSize,
    lines,
    lineHeight,
    authorSize,
    margin,
    top: Math.round((size - blockHeight) / 2),
  };
}

/** "— Priya S. · Google review" */
export function quoteAuthor(reviewer, source) {
  const name = String(reviewer ?? '').trim();
  const where = source ? `${source} review` : '';
  return ['—', [name, where].filter(Boolean).join(' · ') || 'A happy customer'].join(' ');
}

const fontAt = (size, weight = 700) =>
  `${weight} ${size}px "Inter Variable", Inter, "Segoe UI", system-ui, sans-serif`;

/** The quote picture as a JPEG Blob. `colors` are the brand colours (the first two are used). */
export async function quoteCardBlob({ quote, reviewer, source, colors = [], kit = null }) {
  const size = QUOTE_CARD_SIZE;
  // No brand colours: sapphire navy deepening to midnight.
  const from = colors[0] || '#1f326f';
  const to = colors[1] || colors[0] || '#0b162e';
  const ink = textColorFor(from);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, size, size);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const measureAt = (text, px) => {
    ctx.font = fontAt(px);
    return ctx.measureText(text).width;
  };
  const spot = quoteLayout({ size, quote: `“${quote}”`, measureAt });
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  // A large, faint quote mark above the words.
  ctx.globalAlpha = 0.18;
  ctx.font = fontAt(Math.round(size * 0.3), 800);
  ctx.fillText('“', size / 2, Math.max(0, spot.top - size * 0.22));
  ctx.globalAlpha = 1;
  ctx.font = fontAt(spot.fontSize);
  spot.lines.forEach((line, i) => ctx.fillText(line, size / 2, spot.top + i * spot.lineHeight));
  ctx.globalAlpha = 0.85;
  ctx.font = fontAt(spot.authorSize, 500);
  ctx.fillText(
    quoteAuthor(reviewer, source),
    size / 2,
    spot.top + spot.lines.length * spot.lineHeight + spot.authorSize,
  );
  ctx.globalAlpha = 1;

  const card = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))),
      'image/jpeg',
      0.92,
    );
  });
  return kit && canStamp(kit) ? stampImage(card, kit) : card;
}

/** The quote picture as a File, ready to upload like any photo. */
export async function quoteCardFile(options) {
  const blob = await quoteCardBlob(options);
  return new File([blob], 'customer-review.jpg', { type: 'image/jpeg' });
}
