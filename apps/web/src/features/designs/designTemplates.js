/**
 * "Design a picture": ready-made post pictures (an offer, something new, an event, a job
 * opening, a notice, a thank-you) drawn in the browser, on the brand colours or on one of the
 * post's photos. The result is a JPEG the composer uploads like any photo, so what is posted is
 * what is shown. Nothing is sent anywhere to make it.
 */
import { bitmapOf, canStamp, stampImage } from '../ai/stamp.js';
import { textColorFor, wrapText } from '../ai/textOverlay.js';

export const DESIGN_LIMITS = Object.freeze({
  HEADLINE_MAX: 60,
  DETAILS_MAX: 120,
  FOOTER_MAX: 80,
});

export const DESIGN_SIZES = Object.freeze({
  square: { id: 'square', label: 'Square', hint: '1:1', width: 1080, height: 1080 },
  portrait: { id: 'portrait', label: 'Portrait', hint: '4:5', width: 1080, height: 1350 },
});

/**
 * The templates. `example` is the text a new design starts with (the person changes it);
 * `emphasis` makes the headline larger, for a short offer such as "20% OFF".
 */
export const DESIGN_TEMPLATES = Object.freeze([
  {
    id: 'offer',
    name: 'Offer or sale',
    badge: 'Special offer',
    emphasis: true,
    example: {
      headline: '20% OFF',
      details: 'On everything in store this weekend',
      footer: 'Valid till Sunday · Visit us today',
    },
  },
  {
    id: 'new',
    name: 'Something new',
    badge: 'Just arrived',
    example: {
      headline: 'Our new collection',
      details: 'In store from today',
      footer: 'Come and see it first',
    },
  },
  {
    id: 'event',
    name: 'Event',
    badge: 'Event',
    example: {
      headline: 'Grand opening',
      details: 'Saturday · 11 am to 6 pm',
      footer: 'Everyone is welcome',
    },
  },
  {
    id: 'hiring',
    name: 'We’re hiring',
    badge: 'We’re hiring',
    example: {
      headline: 'Join our team',
      details: 'Sales assistant · Delivery partner',
      footer: 'Send us a message to apply',
    },
  },
  {
    id: 'notice',
    name: 'Notice',
    badge: 'Notice',
    example: {
      headline: 'Closed today',
      details: 'We are back tomorrow at 10 am',
      footer: 'Thank you for understanding',
    },
  },
  {
    id: 'thanks',
    name: 'Thank you',
    badge: 'Thank you',
    example: {
      headline: 'Thank you!',
      details: 'For 1,000 happy customers',
      footer: '',
    },
  },
]);

export const templateById = (id) =>
  DESIGN_TEMPLATES.find((t) => t.id === id) ?? DESIGN_TEMPLATES[0];

export const designFileName = (template) => `design-${template.id}.jpg`;

/** `hex` mixed with black (`amount` < 0) or white (`amount` > 0), as `#rrggbb`. */
export function shade(hex, amount) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const target = amount < 0 ? 0 : 255;
  const share = Math.min(1, Math.abs(amount));
  const mix = (c) => Math.round(c + (target - c) * share);
  const [r, g, b] = [mix((n >> 16) & 255), mix((n >> 8) & 255), mix(n & 255)];
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/**
 * The largest font size, from `largest` down to `smallest`, at which `text` fits in `maxLines`
 * lines of `maxWidth`, and its lines. Text that does not fit even at the smallest size is cut,
 * and its last line ends with "…".
 */
export function fitText(text, { maxWidth, maxLines, largest, smallest, measureAt, step = 2 }) {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return { fontSize: smallest, lines: [] };
  for (let size = largest; size >= smallest; size -= step) {
    const lines = wrapText(clean, maxWidth, (s) => measureAt(s, size));
    if (lines.length <= maxLines && lines.every((l) => measureAt(l, size) <= maxWidth)) {
      return { fontSize: size, lines };
    }
  }
  const lines = wrapText(clean, maxWidth, (s) => measureAt(s, smallest));
  if (lines.length <= maxLines) return { fontSize: smallest, lines };
  const kept = lines.slice(0, maxLines);
  let last = `${kept[maxLines - 1]}…`;
  while (last.length > 1 && measureAt(last, smallest) > maxWidth) {
    last = `${last.slice(0, -2).trimEnd()}…`;
  }
  kept[maxLines - 1] = last;
  return { fontSize: smallest, lines: kept };
}

/**
 * Where everything goes on a `width` × `height` design: the badge at the top, the headline and
 * details in the middle of the space left, and the bottom line (with a short rule above it) at
 * the bottom. `measureAt(text, size, weight)` gives a string's width.
 */
export function designLayout({ width, height, template, headline, details, footer, measureAt }) {
  const margin = Math.round(width * 0.09);
  const maxWidth = width - 2 * margin;
  const gap = Math.round(width * 0.04);

  const badgeText = template.badge.toUpperCase();
  const badgeSize = Math.round(width * 0.03);
  const badgeW = Math.round(measureAt(badgeText, badgeSize, 700) + badgeSize * 2.6);
  const badgeH = Math.round(badgeSize * 2.3);
  const badge = {
    text: badgeText,
    fontSize: badgeSize,
    x: Math.round((width - badgeW) / 2),
    y: margin,
    w: badgeW,
    h: badgeH,
  };

  const headSmallest = Math.round(width * 0.06);
  const bodySmallest = Math.round(width * 0.032);
  const fitHead = (largest) =>
    fitText(headline, {
      maxWidth,
      maxLines: 3,
      largest: Math.max(largest, headSmallest),
      smallest: headSmallest,
      measureAt: (s, px) => measureAt(s, px, 800),
    });
  const fitBody = (largest) =>
    fitText(details, {
      maxWidth,
      maxLines: 3,
      largest: Math.max(largest, bodySmallest),
      smallest: bodySmallest,
      measureAt: (s, px) => measureAt(s, px, 500),
    });
  const foot = fitText(footer, {
    maxWidth,
    maxLines: 2,
    largest: Math.round(width * 0.034),
    smallest: Math.round(width * 0.026),
    measureAt: (s, px) => measureAt(s, px, 600),
  });
  const footLine = Math.round(foot.fontSize * 1.35);

  const footTop = height - margin - foot.lines.length * footLine;
  const rule = foot.lines.length
    ? { x: Math.round((width - width * 0.12) / 2), y: footTop - gap, w: Math.round(width * 0.12) }
    : null;
  const areaTop = badge.y + badge.h + gap;
  const areaBottom = (rule ? rule.y : height - margin) - gap;
  const room = areaBottom - areaTop;

  const lineOf = (fit, factor) => Math.round(fit.fontSize * factor);
  const blockHeight = (h, b) =>
    h.lines.length * lineOf(h, 1.12) +
    (b.lines.length ? Math.round(gap * 0.6) : 0) +
    b.lines.length * lineOf(b, 1.3);
  // Sized to the width first. When the headline and details are then taller than the room
  // between the badge and the rule (a long headline at an offer's large size), the headline
  // steps down until they fit, then the details: the text never runs into the rule or footer.
  let head = fitHead(Math.round(width * (template.emphasis ? 0.17 : 0.12)));
  let body = fitBody(Math.round(width * 0.05));
  while (blockHeight(head, body) > room && head.fontSize > headSmallest) {
    head = fitHead(head.fontSize - 2);
  }
  while (blockHeight(head, body) > room && body.fontSize > bodySmallest) {
    body = fitBody(body.fontSize - 2);
  }
  const headLine = lineOf(head, 1.12);
  const bodyLine = lineOf(body, 1.3);
  const between = body.lines.length ? Math.round(gap * 0.6) : 0;
  const blockH = blockHeight(head, body);
  const top = Math.round(areaTop + Math.max(0, (room - blockH) / 2));
  return {
    margin,
    badge,
    headline: { ...head, lineHeight: headLine, top },
    details: { ...body, lineHeight: bodyLine, top: top + head.lines.length * headLine + between },
    footer: { ...foot, lineHeight: footLine, top: footTop },
    rule,
  };
}

const fontAt = (size, weight) =>
  `${weight} ${size}px "Inter Variable", Inter, "Segoe UI", system-ui, sans-serif`;

/** Draws `picture` to fill the whole canvas, cropping what does not fit (like object-fit: cover). */
export function drawCover(ctx, picture, width, height) {
  const scale = Math.max(width / picture.width, height / picture.height);
  const w = picture.width * scale;
  const h = picture.height * scale;
  ctx.drawImage(picture, (width - w) / 2, (height - h) / 2, w, h);
}

function pill(ctx, { x, y, w, h }) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, h / 2);
  else ctx.rect(x, y, w, h);
  ctx.fill();
}

/**
 * The design as a JPEG Blob. `color` is the main colour; `photo` (a Blob) puts the design on
 * that picture instead of the colours; with `stamp`, the brand kit's logo and frame are added.
 */
export async function designBlob({
  template,
  headline,
  details,
  footer,
  size = DESIGN_SIZES.square,
  color = '#1f326f',
  photo = null,
  kit = null,
  stamp = false,
}) {
  const { width, height } = size;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  let ink;
  let badgeFill;
  let badgeInk;
  if (photo) {
    drawCover(ctx, await bitmapOf(photo), width, height);
    // Darker towards the bottom, so white text stays readable on any photo.
    const veil = ctx.createLinearGradient(0, 0, 0, height);
    veil.addColorStop(0, 'rgba(0,0,0,0.35)');
    veil.addColorStop(1, 'rgba(0,0,0,0.72)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, width, height);
    ink = '#ffffff';
    badgeFill = color;
    badgeInk = textColorFor(color);
  } else {
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, color);
    // Light colours get a gentler shade, so white stays bright instead of turning grey.
    gradient.addColorStop(1, shade(color, textColorFor(color) === '#ffffff' ? -0.35 : -0.12));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ink = textColorFor(color);
    // Two large, faint circles give the plain colours some shape.
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.07;
    ctx.beginPath();
    ctx.arc(width * 0.92, height * 0.1, width * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(width * 0.06, height * 0.94, width * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    badgeFill = ink;
    badgeInk = color;
  }

  const measureAt = (text, px, weight) => {
    ctx.font = fontAt(px, weight);
    return ctx.measureText(text).width;
  };
  const spot = designLayout({ width, height, template, headline, details, footer, measureAt });
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  ctx.fillStyle = badgeFill;
  pill(ctx, spot.badge);
  ctx.fillStyle = badgeInk;
  ctx.font = fontAt(spot.badge.fontSize, 700);
  ctx.textBaseline = 'middle';
  ctx.fillText(spot.badge.text, width / 2, spot.badge.y + spot.badge.h / 2);
  ctx.textBaseline = 'top';

  ctx.fillStyle = ink;
  ctx.font = fontAt(spot.headline.fontSize, 800);
  spot.headline.lines.forEach((line, i) =>
    ctx.fillText(line, width / 2, spot.headline.top + i * spot.headline.lineHeight),
  );
  ctx.globalAlpha = 0.92;
  ctx.font = fontAt(spot.details.fontSize, 500);
  spot.details.lines.forEach((line, i) =>
    ctx.fillText(line, width / 2, spot.details.top + i * spot.details.lineHeight),
  );
  if (spot.rule) {
    ctx.globalAlpha = 0.5;
    ctx.fillRect(spot.rule.x, spot.rule.y, spot.rule.w, Math.max(3, Math.round(width * 0.004)));
  }
  ctx.globalAlpha = 0.88;
  ctx.font = fontAt(spot.footer.fontSize, 600);
  spot.footer.lines.forEach((line, i) =>
    ctx.fillText(line, width / 2, spot.footer.top + i * spot.footer.lineHeight),
  );
  ctx.globalAlpha = 1;

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (made) => (made ? resolve(made) : reject(new Error('The picture could not be made.'))),
      'image/jpeg',
      0.92,
    );
  });
  return stamp && kit && canStamp(kit) ? stampImage(blob, kit) : blob;
}

/** The design as a File, ready to upload like any photo. */
export async function designFile(options) {
  const blob = await designBlob(options);
  return new File([blob], designFileName(options.template), { type: 'image/jpeg' });
}
