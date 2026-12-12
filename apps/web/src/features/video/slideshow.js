/**
 * "Video from photos": turns a post's photos into a short MP4 video in the browser. It can open
 * on a title card (the logo, the project's name, a small line under it), then each photo shows
 * for a few seconds with a slow zoom (and a soft cross-fade to the next), under the post's
 * headline at the top and a band with the call to action and contact details at the bottom,
 * and it can end on a closing card with the logo, the call and WhatsApp numbers and the
 * address. A RERA number shows small on both cards. Drawn on a canvas and recorded with
 * MediaRecorder (H.264 MP4, what Facebook asks for), in real time. Nothing is sent anywhere:
 * the finished file is added to the post like any video.
 */
import { balancedLines, luxuryColors } from '../ai/poster.js';

export const VIDEO_SHAPES = Object.freeze([
  Object.freeze({ id: 'portrait', name: 'Portrait 4:5', width: 1080, height: 1350 }),
  Object.freeze({ id: 'tall', name: 'Tall 9:16', width: 1080, height: 1920 }),
  Object.freeze({ id: 'square', name: 'Square 1:1', width: 1080, height: 1080 }),
]);
export const videoShapeById = (id) => VIDEO_SHAPES.find((s) => s.id === id) ?? VIDEO_SHAPES[0];

export const VIDEO_LIMITS = Object.freeze({
  PHOTOS_MIN: 2,
  PHOTOS_MAX: 10,
  HEADLINE_MAX: 50,
  CTA_MAX: 32,
  PHONE_MAX: 30,
  ADDRESS_MAX: 70,
  WHATSAPP_MAX: 30,
  RERA_MAX: 40,
  TITLE_MAX: 40,
  SUBTITLE_MAX: 44,
  LABEL_MAX: 30,
});
export const SECONDS_PER_PHOTO = Object.freeze([2, 3, 4, 5]);
export const DEFAULT_SECONDS = 3;
export const FADE_SECONDS = 0.6;
/** The title card alone; it then fades into the first photo (FADE_SECONDS). */
export const TITLE_CARD_SECONDS = 2.5;
export const END_CARD_SECONDS = 3;
export const VIDEO_FPS = 30;

const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const digitsOf = (value) => String(value ?? '').replace(/\D/g, '');

/** The band's contact line: the one given, or "phone | address". */
export function contactLine(text) {
  return (
    clean(text?.contact) || [clean(text?.phone), clean(text?.address)].filter(Boolean).join(' | ')
  );
}

/**
 * Whether two phone numbers are the same number written differently ("+91 98290 12345" and
 * "098290-12345"): the last 10 digits match, or all of them for shorter numbers.
 */
export function sameNumber(a, b) {
  const x = digitsOf(a);
  const y = digitsOf(b);
  if (!x || !y) return false;
  if (x.length >= 10 && y.length >= 10) return x.slice(-10) === y.slice(-10);
  return x === y;
}

/**
 * The closing card's contact lines, as `{ label, value }`: the call number and the WhatsApp
 * number ("Call or WhatsApp" when they are the same), then the address. A text with only a
 * `contact` line gives that line.
 */
export function closingRows(text = {}) {
  const phone = clean(text.phone);
  const whatsapp = clean(text.whatsapp);
  const address = clean(text.address);
  const rows = [];
  if (phone && whatsapp && sameNumber(phone, whatsapp)) {
    rows.push({ label: 'Call or WhatsApp', value: phone });
  } else {
    if (phone) rows.push({ label: 'Call', value: phone });
    if (whatsapp) rows.push({ label: 'WhatsApp', value: whatsapp });
  }
  if (address) rows.push({ label: '', value: address });
  if (!rows.length && clean(text.contact)) rows.push({ label: '', value: clean(text.contact) });
  return rows;
}

/** "RERA No. RAJ/P/2024/1234" (as written when it already names RERA); '' without one. */
export function reraLine(text = {}) {
  const value = clean(text.rera);
  if (!value) return '';
  return /\brera\b/i.test(value) ? value : `RERA No. ${value}`;
}

/** What a closing-card line reads: "Call: +91 …", or just the value. */
export const rowText = (row) => (row.label ? `${row.label}: ${row.value}` : row.value);

/** Whether the title card has something to show (a title, a small line or the logo). */
export const hasTitleCard = (text = {}, logo = null) =>
  Boolean(logo || clean(text.title) || clean(text.subtitle));

/** H.264 in MP4 first (Facebook and Instagram take it); plain MP4 for Safari. */
export const MP4_TYPES = Object.freeze([
  'video/mp4;codecs=avc1.640028',
  'video/mp4;codecs=avc1.4d0028',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4',
]);
/** The same with AAC sound (what Facebook asks for), for a video with music. */
export const MP4_TYPES_WITH_SOUND = Object.freeze([
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1.4d0028,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
]);
export const SOUND_BITRATE = 160_000;

const browserSupports = (type) =>
  typeof MediaRecorder !== 'undefined' &&
  typeof HTMLCanvasElement !== 'undefined' &&
  typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
  MediaRecorder.isTypeSupported(type);

/**
 * The MP4 type this browser can record, or null (then no video can be made here). With
 * `sound`, one that also carries sound, or null (then the video can have no music here).
 */
export function pickVideoType(isSupported = browserSupports, { sound = false } = {}) {
  return (
    (sound ? MP4_TYPES_WITH_SOUND : MP4_TYPES).find((type) => {
      try {
        return isSupported(type);
      } catch {
        return false;
      }
    }) ?? null
  );
}

/**
 * How long everything lasts: the title card (`titleCard`), each photo `seconds`, then the
 * closing card. The title card fades out over the first photo, as one photo fades into the next.
 */
export function videoTimeline({
  count,
  seconds = DEFAULT_SECONDS,
  endCard = true,
  titleCard = false,
}) {
  const photosStart = titleCard ? TITLE_CARD_SECONDS : 0;
  const photosEnd = photosStart + count * seconds;
  return {
    count,
    seconds,
    endCard,
    titleCard,
    photosStart,
    photosEnd,
    total: photosEnd + (endCard ? END_CARD_SECONDS : 0),
  };
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** The parts of a video the still preview can show. */
export const PREVIEW_PARTS = Object.freeze({ TITLE: 'title', PHOTOS: 'photos', END: 'end' });

/**
 * The moment the still preview shows for `part`: the title card as the video opens (often the
 * picture Facebook shows before it plays), the first photo with its headline, or the closing
 * card. A part the video does not have shows the photos.
 */
export function previewTime(plan, part) {
  if (part === PREVIEW_PARTS.TITLE && plan.titleCard) return 0;
  if (part === PREVIEW_PARTS.END && plan.endCard) return plan.total;
  return Math.min(plan.photosStart + 1.5, plan.total);
}

/**
 * How the title card moves at `t` seconds. It is whole from its first frame: Chrome often
 * holds a recording's first frame for a second or two while it starts, so a card that builds up
 * would open empty. It drifts slowly closer (`drift`, 0..1 until it has faded) and a light
 * passes across the gold title once (`shine`, 0 before, 1 after).
 */
export function titleMotion(t) {
  return {
    drift: clamp01(t / (TITLE_CARD_SECONDS + FADE_SECONDS)),
    shine: clamp01((t - 0.4) / 1.2),
  };
}

/**
 * What is on screen at `t` seconds: the photo layers (bottom first) with their opacity and zoom
 * progress, how far the closing card has faded in (`end`), the opacity of the headline and
 * band (`overlay`, which fade in after the title card and out under the closing card), and the
 * opacity of the title card (`title`, with its own clock `titleAt`).
 */
export function frameAt(t, plan) {
  const { count, seconds, photosEnd, endCard } = plan;
  const photosStart = plan.photosStart ?? 0;
  const time = Math.min(Math.max(0, t), plan.total);
  // The photos' own clock: 0 when the first photo starts (it waits under the title card).
  const clock = Math.max(0, time - photosStart);
  const index = Math.min(count - 1, Math.floor(clock / seconds));
  const local = clock - index * seconds;
  const progressOf = (i) => clamp01((clock - i * seconds) / (seconds + FADE_SECONDS));
  // After a title card the first photo's text waits until the card has faded, so the two
  // never show through each other.
  const lead = plan.titleCard ? FADE_SECONDS : 0;
  const labelOf = (i) => clamp01((clock - i * seconds - 0.35 - (i === 0 ? lead : 0)) / 0.4);
  const fading = index > 0 && local < FADE_SECONDS;
  const layers = [];
  if (fading)
    layers.push({ index: index - 1, alpha: 1, progress: progressOf(index - 1), label: 1 });
  layers.push({
    index,
    alpha: fading ? local / FADE_SECONDS : 1,
    progress: progressOf(index),
    label: labelOf(index),
  });
  const end = endCard && time >= photosEnd ? clamp01((time - photosEnd) / FADE_SECONDS) : 0;
  const title = plan.titleCard ? 1 - clamp01((time - photosStart) / FADE_SECONDS) : 0;
  return {
    layers,
    end,
    intro: clamp01((clock - lead - 0.15) / 0.6),
    // After a title card, the band and logo come in once the card has gone.
    overlay: (1 - end) * (lead ? clamp01((clock - lead) / FADE_SECONDS) : 1),
    title,
    titleAt: time,
  };
}

/** The slow zoom of photo `index` at `progress` (0..1): in on even photos, out on odd ones. */
export function kenBurns(index, progress) {
  const p = clamp01(progress);
  const zoomIn = index % 2 === 0;
  const scale = zoomIn ? 1.06 + 0.1 * p : 1.16 - 0.1 * p;
  const direction = [-1, 1, 0][index % 3];
  return { scale, dx: direction * 0.02 * (p - 0.5), dy: (zoomIn ? -0.015 : 0.015) * (p - 0.5) };
}

/** Where the photo goes so it covers the frame, zoomed and moved by `kenBurns`. */
export function coverRect({ width, height, imageWidth, imageHeight, scale = 1, dx = 0, dy = 0 }) {
  const s = Math.max(width / imageWidth, height / imageHeight) * scale;
  const w = imageWidth * s;
  const h = imageHeight * s;
  return { x: (width - w) / 2 + dx * width, y: (height - h) / 2 + dy * height, w, h };
}

/** The part a Facebook feed shows of a tall video: the middle 4:5. Text stays in it. */
export function safeArea(width, height) {
  const h = Math.min(height, Math.round(width * 1.25));
  const top = Math.round((height - h) / 2);
  return { top, bottom: top + h, height: h };
}

/** The largest font size from `start` down to `min` at which every line fits `maxWidth`. */
function fitSize(lines, { start, min, maxWidth, measure }) {
  let size = start;
  while (size > min && lines.some((line) => measure(line, size) > maxWidth)) size -= 2;
  return size;
}

/** `text` cut at a word so it fits `maxWidth` at `size`, with an ellipsis when cut. */
function fitLine(text, size, maxWidth, measure) {
  if (measure(text, size) <= maxWidth) return text;
  const words = text.split(' ');
  while (words.length > 1) {
    words.pop();
    const cut = `${words.join(' ')}…`;
    if (measure(cut, size) <= maxWidth) return cut;
  }
  return text;
}

/**
 * Where the text goes on a `width` × `height` frame: the logo at the top left, the headline
 * under it in up to two lines, the photo's label above the band, and the band with the call
 * to action (a pill) and the contact line. Everything stays inside the safe area.
 * `measureAt(text, size, weight, family)` gives a string's width ("serif" or "sans").
 */
export function videoLayout({ width, height, text, measureAt, logo = null }) {
  const unit = width;
  const margin = Math.round(unit * 0.06);
  const safe = safeArea(width, height);
  const maxWidth = width - margin * 2;
  let y = safe.top + Math.round(unit * 0.05);

  let logoBox = null;
  if (logo) {
    const h = Math.round(unit * 0.11);
    const w = Math.min(Math.round((h * logo.width) / logo.height), Math.round(unit * 0.3));
    logoBox = { x: margin, y, w, h: Math.round((w * logo.height) / logo.width) };
    y += logoBox.h + Math.round(unit * 0.03);
  }

  const headlineText = String(text.headline ?? '').trim();
  let headline = null;
  if (headlineText) {
    const lines = balancedLines(headlineText);
    const measure = (s, px) => measureAt(s, px, 700, 'serif');
    const fontSize = fitSize(lines, {
      start: Math.round(unit * 0.085),
      min: Math.round(unit * 0.05),
      maxWidth,
      measure,
    });
    headline = {
      lines: lines.map((line) => fitLine(line, fontSize, maxWidth, measure)),
      fontSize,
      lineHeight: Math.round(fontSize * 1.18),
      top: y,
    };
    y += headline.lineHeight * headline.lines.length;
  }
  const shadeBottom = Math.max(y, safe.top) + Math.round(unit * 0.12);

  const ctaText = String(text.cta ?? '')
    .trim()
    .toUpperCase();
  const contactText = contactLine(text);
  const pad = Math.round(unit * 0.035);
  let band = null;
  let cta = null;
  let contact = null;
  if (ctaText || contactText) {
    const ctaH = ctaText ? Math.round(unit * 0.08) : 0;
    const contactSize = contactText
      ? fitSize([contactText], {
          start: Math.round(unit * 0.036),
          min: Math.round(unit * 0.026),
          maxWidth,
          measure: (s, px) => measureAt(s, px, 600, 'sans'),
        })
      : 0;
    const gap = ctaText && contactText ? Math.round(unit * 0.025) : 0;
    const inner = ctaH + gap + (contactText ? Math.round(contactSize * 1.2) : 0);
    const bandY = safe.bottom - inner - pad * 2;
    band = { x: 0, y: bandY, w: width, h: height - bandY };
    if (ctaText) {
      const fontSize = fitSize([ctaText], {
        start: Math.round(unit * 0.036),
        min: Math.round(unit * 0.026),
        maxWidth: maxWidth - Math.round(unit * 0.1),
        measure: (s, px) => measureAt(s, px, 800, 'sans'),
      });
      const w = Math.min(
        maxWidth,
        Math.round(measureAt(ctaText, fontSize, 800, 'sans') + unit * 0.1),
      );
      cta = { text: ctaText, fontSize, x: Math.round((width - w) / 2), y: bandY + pad, w, h: ctaH };
    }
    if (contactText) {
      contact = {
        text: fitLine(contactText, contactSize, maxWidth, (s, px) => measureAt(s, px, 600, 'sans')),
        fontSize: contactSize,
        y: bandY + pad + ctaH + gap,
      };
    }
  }
  const labelSize = Math.round(unit * 0.034);
  const labelH = Math.round(labelSize * 2);
  const label = {
    fontSize: labelSize,
    h: labelH,
    x: margin,
    y: (band ? band.y : safe.bottom) - Math.round(unit * 0.035) - labelH,
    maxWidth: maxWidth - Math.round(unit * 0.05),
  };
  return { unit, margin, safe, logo: logoBox, headline, shadeBottom, band, cta, contact, label };
}

/** The RERA line at the bottom of a card's safe area, or null without a number. */
function reraSpot({ width, height, text, measureAt }) {
  const line = reraLine(text);
  if (!line) return null;
  const unit = width;
  const safe = safeArea(width, height);
  const maxWidth = width - Math.round(unit * 0.16);
  const measure = (s, px) => measureAt(s, px, 600, 'sans');
  const fontSize = fitSize([line], {
    start: Math.round(unit * 0.026),
    min: Math.round(unit * 0.02),
    maxWidth,
    measure,
  });
  return {
    text: fitLine(line, fontSize, maxWidth, measure),
    fontSize,
    y: safe.bottom - Math.round(unit * 0.065) - fontSize,
  };
}

/** Items stacked in the middle of the safe area, each `gap` below the one before (or `gapBefore`). */
function stack(items, { width, height, gap }) {
  const safe = safeArea(width, height);
  const gapOf = (item, i) => (i === 0 ? 0 : (item.gapBefore ?? gap));
  const total = items.reduce((sum, item, i) => sum + gapOf(item, i) + item.h, 0);
  let y = safe.top + Math.round((safe.height - total) / 2);
  items.forEach((item, i) => {
    y += gapOf(item, i);
    item.y = y;
    item.x = Math.round((width - (item.w ?? 0)) / 2);
    y += item.h;
  });
  return items;
}

/**
 * The title card: the logo, the title (the project's name, one line when it fits), a short gold
 * line and the small line under it in capitals, stacked in the middle of the safe area, with
 * the RERA number at the bottom (`rera`) and a thin frame around the safe area (`frame`).
 */
export function titleCardLayout({ width, height, text, measureAt, logo = null }) {
  const unit = width;
  const margin = Math.round(unit * 0.1);
  const maxWidth = width - margin * 2;
  const safe = safeArea(width, height);
  const items = [];
  if (logo) {
    const h = Math.round(unit * 0.26);
    const w = Math.min(Math.round((h * logo.width) / logo.height), Math.round(unit * 0.6));
    items.push({ kind: 'logo', w, h: Math.round((w * logo.height) / logo.width) });
  }
  const title = clean(text.title);
  if (title) {
    const measure = (s, px) => measureAt(s, px, 700, 'serif');
    const sizes = {
      start: Math.round(unit * 0.1),
      min: Math.round(unit * 0.06),
      maxWidth,
      measure,
    };
    let lines = [title];
    let fontSize = fitSize(lines, sizes);
    if (measure(title, fontSize) > maxWidth) {
      lines = balancedLines(title);
      fontSize = fitSize(lines, sizes);
    }
    const lineHeight = Math.round(fontSize * 1.15);
    const fitted = lines.map((line) => fitLine(line, fontSize, maxWidth, measure));
    items.push({
      kind: 'title',
      lines: fitted,
      fontSize,
      lineHeight,
      w: Math.round(Math.max(...fitted.map((line) => measure(line, fontSize)))),
      h: lineHeight * lines.length,
    });
  }
  const subtitle = clean(text.subtitle).toUpperCase();
  if (subtitle) {
    if (items.length) {
      items.push({
        kind: 'line',
        w: Math.round(unit * 0.16),
        h: Math.max(3, Math.round(unit * 0.004)),
      });
    }
    const measure = (s, px) => measureAt(s, px, 600, 'caps');
    const fontSize = fitSize([subtitle], {
      start: Math.round(unit * 0.034),
      min: Math.round(unit * 0.024),
      maxWidth,
      measure,
    });
    items.push({
      kind: 'subtitle',
      text: fitLine(subtitle, fontSize, maxWidth, measure),
      fontSize,
      h: Math.round(fontSize * 1.3),
    });
  }
  const inset = Math.round(unit * 0.04);
  return {
    items: stack(items, { width, height, gap: Math.round(unit * 0.045) }),
    rera: reraSpot({ width, height, text, measureAt }),
    frame: { x: inset, y: safe.top + inset, w: width - inset * 2, h: safe.height - inset * 2 },
  };
}

/**
 * The closing card: the logo, the headline, the call to action and the contact lines (call,
 * WhatsApp, address: closingRows), stacked in the middle of the safe area, with the RERA number
 * at the bottom (`rera`).
 */
export function endCardLayout({ width, height, text, measureAt, logo = null }) {
  const unit = width;
  const margin = Math.round(unit * 0.08);
  const maxWidth = width - margin * 2;
  const items = [];
  if (logo) {
    const h = Math.round(unit * 0.24);
    const w = Math.min(Math.round((h * logo.width) / logo.height), Math.round(unit * 0.6));
    items.push({ kind: 'logo', w, h: Math.round((w * logo.height) / logo.width) });
  }
  const headlineText = String(text.headline ?? '').trim();
  if (headlineText) {
    const lines = balancedLines(headlineText);
    const measure = (s, px) => measureAt(s, px, 700, 'serif');
    const fontSize = fitSize(lines, {
      start: Math.round(unit * 0.075),
      min: Math.round(unit * 0.045),
      maxWidth,
      measure,
    });
    const lineHeight = Math.round(fontSize * 1.18);
    items.push({
      kind: 'headline',
      lines: lines.map((line) => fitLine(line, fontSize, maxWidth, measure)),
      fontSize,
      lineHeight,
      h: lineHeight * lines.length,
    });
  }
  const ctaText = String(text.cta ?? '')
    .trim()
    .toUpperCase();
  if (ctaText) {
    const fontSize = Math.round(unit * 0.036);
    const w = Math.min(
      maxWidth,
      Math.round(measureAt(ctaText, fontSize, 800, 'sans') + unit * 0.1),
    );
    items.push({ kind: 'cta', text: ctaText, fontSize, w, h: Math.round(unit * 0.08) });
  }
  const rows = closingRows(text);
  if (rows.length) {
    const measure = (s, px) => measureAt(s, px, 600, 'sans');
    // One size for every line, so they read as one block.
    const fontSize = fitSize(rows.map(rowText), {
      start: Math.round(unit * 0.038),
      min: Math.round(unit * 0.026),
      maxWidth,
      measure,
    });
    rows.forEach((row, i) => {
      const room = row.label ? maxWidth - measure(`${row.label}: `, fontSize) : maxWidth;
      items.push({
        kind: 'row',
        label: row.label,
        value: fitLine(row.value, fontSize, room, measure),
        fontSize,
        h: Math.round(fontSize * 1.2),
        ...(i > 0 ? { gapBefore: Math.round(unit * 0.018) } : {}),
      });
    });
  }
  return {
    items: stack(items, { width, height, gap: Math.round(unit * 0.05) }),
    rera: reraSpot({ width, height, text, measureAt }),
  };
}

/* ---------------------------------------------------------------------- drawing */

const SERIF = 'Georgia, "Times New Roman", "Noto Serif", serif';
const fontAt = (size, weight, family) =>
  family === 'serif'
    ? `italic ${weight} ${size}px ${SERIF}`
    : `${weight} ${size}px "Inter Variable", Inter, "Segoe UI", system-ui, sans-serif`;

/**
 * Wide letter spacing for small capitals ("caps"), none for the rest, where the browser
 * supports it. Returns the spacing in pixels.
 */
function spacing(ctx, family, size) {
  if (!('letterSpacing' in ctx)) return 0;
  const px = family === 'caps' ? Math.round(size * 0.16) : 0;
  ctx.letterSpacing = `${px}px`;
  return px;
}

/** A card's background: the brand's dark colour with a soft gold glow in the middle. */
function cardBackground(ctx, { width, height, colors }) {
  ctx.fillStyle = colors.band;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(
    width / 2,
    height / 2,
    0,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.6,
  );
  glow.addColorStop(0, 'rgba(246,221,138,0.18)');
  glow.addColorStop(1, 'rgba(246,221,138,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

/** The RERA line of a card (reraSpot), a little softer than the rest. */
function drawRera(ctx, spot, { width, colors }) {
  if (!spot) return;
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * 0.85;
  ctx.fillStyle = colors.bandInk;
  ctx.font = fontAt(spot.fontSize, 600, 'sans');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(spot.text, width / 2, spot.y);
  ctx.globalAlpha = alpha;
}

/** A light band across the title, `at` 0..1 from its left edge to its right. */
function shineOver(ctx, item, at) {
  const centre = item.x + (at * 1.6 - 0.3) * item.w;
  const half = item.w * 0.18;
  const band = ctx.createLinearGradient(centre - half, 0, centre + half, 0);
  band.addColorStop(0, 'rgba(255,248,225,0)');
  band.addColorStop(0.5, 'rgba(255,248,225,0.85)');
  band.addColorStop(1, 'rgba(255,248,225,0)');
  return band;
}

/** The title card at `frame.title` opacity, moving by `titleMotion`. */
function drawTitleCard(ctx, scene, frame, measureAt) {
  const { width, height, logo, text, colors } = scene;
  const motion = titleMotion(frame.titleAt);
  const card = titleCardLayout({ width, height, text, measureAt, logo });
  const unit = width;
  ctx.globalAlpha = frame.title;
  cardBackground(ctx, scene);
  ctx.strokeStyle = 'rgba(246,221,138,0.5)';
  ctx.lineWidth = Math.max(2, Math.round(unit * 0.003));
  ctx.strokeRect(card.frame.x, card.frame.y, card.frame.w, card.frame.h);
  ctx.save();
  // Everything inside the frame drifts slowly closer, around the frame's middle.
  const zoom = 1 + 0.03 * motion.drift;
  const middle = card.frame.y + card.frame.h / 2;
  ctx.translate(width / 2, middle);
  ctx.scale(zoom, zoom);
  ctx.translate(-width / 2, -middle);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const item of card.items) {
    if (item.kind === 'logo') ctx.drawImage(logo, item.x, item.y, item.w, item.h);
    if (item.kind === 'title') {
      ctx.font = fontAt(item.fontSize, 700, 'serif');
      const shining = motion.shine > 0 && motion.shine < 1;
      item.lines.forEach((line, i) => {
        const y = item.y + i * item.lineHeight;
        ctx.fillStyle = goldDown(ctx, y, item.fontSize, colors.goldLight);
        ctx.fillText(line, width / 2, y);
        if (shining) {
          ctx.fillStyle = shineOver(ctx, item, motion.shine);
          ctx.fillText(line, width / 2, y);
        }
      });
    }
    if (item.kind === 'line') {
      ctx.fillStyle = goldDown(ctx, item.y, item.h, colors.goldLight);
      ctx.fillRect(item.x, item.y, item.w, item.h);
    }
    if (item.kind === 'subtitle') {
      ctx.fillStyle = colors.bandInk;
      ctx.font = fontAt(item.fontSize, 600, 'caps');
      const gap = spacing(ctx, 'caps', item.fontSize);
      // The spacing also follows the last letter: half of it to the right keeps it centred.
      ctx.fillText(item.text, width / 2 + gap / 2, item.y);
      spacing(ctx, 'sans', item.fontSize);
    }
  }
  ctx.restore();
  drawRera(ctx, card.rera, scene);
}

function pill(ctx, { x, y, w, h }) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, h / 2);
  else ctx.rect(x, y, w, h);
  ctx.fill();
}

function goldDown(ctx, y, h, stops) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + h);
  gradient.addColorStop(0, stops[0]);
  gradient.addColorStop(0.55, stops[1]);
  gradient.addColorStop(1, stops[2]);
  return gradient;
}

/**
 * Everything the drawing needs, worked out once: the frame size, the photos (decoded, with
 * their labels), the logo, the text, the brand colours and the timeline.
 */
export function makeScene({ shape, photos, logo, text, kit, seconds, endCard, titleCard = false }) {
  const { width, height } = videoShapeById(shape);
  return {
    width,
    height,
    photos,
    logo,
    text,
    colors: luxuryColors(kit),
    plan: videoTimeline({
      count: photos.length,
      seconds,
      endCard,
      // A title card with nothing on it is left out.
      titleCard: titleCard && hasTitleCard(text, logo),
    }),
  };
}

/** Draws the frame at `t` seconds of `scene` on `ctx` (sized to the scene). */
export function drawFrame(ctx, scene, t) {
  const { width, height, photos, logo, text, colors, plan } = scene;
  const measureAt = (s, px, weight, family) => {
    ctx.font = fontAt(px, weight, family);
    spacing(ctx, family, px);
    const measured = ctx.measureText(s).width;
    spacing(ctx, 'sans', px);
    return measured;
  };
  const frame = frameAt(t, plan);
  const layout = videoLayout({ width, height, text, measureAt, logo });

  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  for (const layer of frame.layers) {
    const photo = photos[layer.index];
    const move = kenBurns(layer.index, layer.progress);
    const r = coverRect({
      width,
      height,
      imageWidth: photo.image.width,
      imageHeight: photo.image.height,
      ...move,
    });
    ctx.globalAlpha = layer.alpha;
    ctx.drawImage(photo.image, r.x, r.y, r.w, r.h);
  }
  ctx.globalAlpha = 1;

  if (frame.overlay > 0) {
    ctx.globalAlpha = frame.overlay;
    // A dark fade at the top keeps the headline readable on any photo.
    if (layout.headline || layout.logo) {
      const shade = ctx.createLinearGradient(0, 0, 0, layout.shadeBottom);
      shade.addColorStop(0, 'rgba(0,0,0,0.62)');
      shade.addColorStop(0.65, 'rgba(0,0,0,0.38)');
      shade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, width, layout.shadeBottom);
    }
    if (layout.logo) {
      ctx.drawImage(logo, layout.logo.x, layout.logo.y, layout.logo.w, layout.logo.h);
    }
    if (layout.headline) {
      const head = layout.headline;
      const rise = (1 - frame.intro) * layout.unit * 0.03;
      ctx.globalAlpha = frame.overlay * frame.intro;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = Math.round(layout.unit * 0.012);
      head.lines.forEach((line, i) => {
        ctx.font = fontAt(head.fontSize, 700, 'serif');
        const y = head.top + i * head.lineHeight + rise;
        // The first line in cream, the second in gold, like the Luxury picture look.
        ctx.fillStyle = i > 0 ? goldDown(ctx, y, head.fontSize, colors.goldLight) : colors.bandInk;
        ctx.fillText(line, width / 2, y);
      });
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.globalAlpha = frame.overlay;
    }
    // Each photo's own label, fading in with it.
    for (const layer of frame.layers) {
      const label = String(photos[layer.index].label ?? '').trim();
      if (!label || layer.label <= 0) continue;
      const spot = layout.label;
      ctx.font = fontAt(spot.fontSize, 700, 'sans');
      const shown = fitLine(label, spot.fontSize, spot.maxWidth, (s, px) =>
        measureAt(s, px, 700, 'sans'),
      );
      ctx.font = fontAt(spot.fontSize, 700, 'sans');
      const w = Math.round(ctx.measureText(shown).width + spot.h);
      ctx.globalAlpha = frame.overlay * layer.alpha * layer.label;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      pill(ctx, { x: spot.x, y: spot.y, w, h: spot.h });
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(shown, spot.x + spot.h / 2, spot.y + spot.h / 2);
    }
    ctx.globalAlpha = frame.overlay;
    if (layout.band) {
      const band = layout.band;
      ctx.fillStyle = colors.band;
      ctx.fillRect(band.x, band.y, band.w, band.h);
      ctx.fillStyle = goldDown(ctx, band.y, 4, colors.goldLight);
      ctx.fillRect(0, band.y, width, Math.max(3, Math.round(layout.unit * 0.004)));
    }
    if (layout.cta) {
      const c = layout.cta;
      ctx.fillStyle = goldDown(ctx, c.y, c.h, colors.goldLight);
      pill(ctx, c);
      ctx.fillStyle = colors.ink;
      ctx.font = fontAt(c.fontSize, 800, 'sans');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.text, c.x + c.w / 2, c.y + c.h / 2);
    }
    if (layout.contact) {
      ctx.fillStyle = colors.bandInk;
      ctx.font = fontAt(layout.contact.fontSize, 600, 'sans');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(layout.contact.text, width / 2, layout.contact.y);
    }
  }

  if (frame.end > 0) {
    ctx.globalAlpha = frame.end;
    cardBackground(ctx, scene);
    const card = endCardLayout({ width, height, text, measureAt, logo });
    for (const item of card.items) {
      if (item.kind === 'logo') ctx.drawImage(logo, item.x, item.y, item.w, item.h);
      if (item.kind === 'headline') {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        item.lines.forEach((line, i) => {
          ctx.font = fontAt(item.fontSize, 700, 'serif');
          const y = item.y + i * item.lineHeight;
          ctx.fillStyle =
            i > 0 ? goldDown(ctx, y, item.fontSize, colors.goldLight) : colors.bandInk;
          ctx.fillText(line, width / 2, y);
        });
      }
      if (item.kind === 'cta') {
        ctx.fillStyle = goldDown(ctx, item.y, item.h, colors.goldLight);
        pill(ctx, item);
        ctx.fillStyle = colors.ink;
        ctx.font = fontAt(item.fontSize, 800, 'sans');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.text, width / 2, item.y + item.h / 2);
      }
      if (item.kind === 'row') {
        // "Call or WhatsApp:" in gold, the number in cream, centred together.
        ctx.font = fontAt(item.fontSize, 600, 'sans');
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const label = item.label ? `${item.label}: ` : '';
        const labelWidth = label ? ctx.measureText(label).width : 0;
        const x = (width - labelWidth - ctx.measureText(item.value).width) / 2;
        if (label) {
          ctx.fillStyle = colors.goldLight[0];
          ctx.fillText(label, x, item.y);
        }
        ctx.fillStyle = colors.bandInk;
        ctx.fillText(item.value, x + labelWidth, item.y);
      }
    }
    drawRera(ctx, card.rera, scene);
  }

  if (frame.title > 0) drawTitleCard(ctx, scene, frame, measureAt);
  ctx.restore();
}

/** Draws the frame at `t` on `canvas` (any size: the scene is scaled to fit it). */
export function paintFrame(canvas, scene, t) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) return;
  ctx.setTransform(canvas.width / scene.width, 0, 0, canvas.height / scene.height, 0, 0);
  drawFrame(ctx, scene, t);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * A photo (a Blob) decoded and made just big enough for the frame, so drawing 30 frames a
 * second stays smooth: covering the frame at the largest zoom, never larger than the photo.
 */
export async function preparePhoto(blob, { width, height }) {
  const bitmap = await createImageBitmap(blob);
  const need = Math.max((width * 1.2) / bitmap.width, (height * 1.2) / bitmap.height);
  if (need >= 1) return bitmap;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * need);
  canvas.height = Math.round(bitmap.height * need);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas;
}

/** About as many bits a second as a phone camera uses for this size (at most 10 Mbit/s). */
export const videoBitrate = ({ width, height }) =>
  Math.min(10_000_000, Math.round(width * height * VIDEO_FPS * 0.15));

/**
 * Records `scene` to a video Blob, in real time (a 20-second video takes 20 seconds).
 * `music` (a sound buffer, from music.js) plays under it from the first photo; `mimeType` must
 * then carry sound. Nothing is heard while it records. `onProgress(fraction)` follows along;
 * aborting `signal` stops and throws an AbortError.
 */
export async function recordVideo({ scene, mimeType, music = null, onProgress, signal }) {
  const canvas = document.createElement('canvas');
  canvas.width = scene.width;
  canvas.height = scene.height;
  const ctx = canvas.getContext('2d');
  const video = canvas.captureStream(VIDEO_FPS);
  let sound = null;
  if (music) {
    // The music goes into the recording only, not to the speakers.
    const audio = new AudioContext({ sampleRate: music.sampleRate });
    // A browser may hold sound back until the person clicks; then resume() never settles.
    await Promise.race([audio.resume(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    if (audio.state !== 'running') {
      audio.close();
      for (const track of video.getTracks()) track.stop();
      throw new Error('The browser held the music back. Click “Make the video” again.');
    }
    sound = { audio, into: audio.createMediaStreamDestination() };
    // Silence flows into the sound track from the very start. Without it Chrome waits for
    // sound before it starts: the video opened with 3 frozen seconds and the music ran about
    // 3 seconds ahead of the photos. With it, sound and picture line up within a frame.
    const silence = audio.createConstantSource();
    silence.offset.value = 0;
    silence.connect(sound.into);
    silence.start();
  }
  const stream = new MediaStream([
    ...video.getVideoTracks(),
    ...(sound ? sound.into.stream.getAudioTracks() : []),
  ]);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: videoBitrate(scene),
    ...(sound ? { audioBitsPerSecond: SOUND_BITRATE } : {}),
  });
  const chunks = [];
  recorder.ondataavailable = (event) => {
    if (event.data?.size) chunks.push(event.data);
  };
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = (event) => reject(event?.error ?? new Error('The video could not be made.'));
  });
  const release = () => {
    for (const track of [...video.getTracks(), ...stream.getTracks()]) track.stop();
    sound?.audio.close();
  };
  const duration = scene.plan.total;
  // The first frame is held until the recorder says it has started: starting the encoder can
  // take up to a second, and the animation would freeze and jump if its clock ran meanwhile.
  const started = new Promise((resolve) => {
    recorder.onstart = resolve;
    setTimeout(resolve, 3000);
  });
  drawFrame(ctx, scene, 0);
  recorder.start(1000);
  await started;
  if (sound) {
    // The music starts with the animation's clock, so it lines up with the photos.
    const source = sound.audio.createBufferSource();
    source.buffer = music;
    source.connect(sound.into);
    source.start();
  }
  const startedAt = performance.now();
  try {
    await new Promise((resolve, reject) => {
      const tick = () => {
        if (signal?.aborted) {
          reject(new DOMException('The video was cancelled.', 'AbortError'));
          return;
        }
        const t = (performance.now() - startedAt) / 1000;
        drawFrame(ctx, scene, Math.min(t, duration));
        onProgress?.(Math.min(1, t / duration));
        if (t >= duration) resolve();
        else setTimeout(tick, 1000 / VIDEO_FPS);
      };
      tick();
    });
    // The last frame stays a moment, so it is in the file.
    await new Promise((resolve) => setTimeout(resolve, 150));
  } catch (err) {
    if (recorder.state !== 'inactive') recorder.stop();
    release();
    throw err;
  }
  // The tracks stay open until the recorder has written everything: stopping them at once
  // lost the last seconds of the video on a busy computer.
  if (recorder.state !== 'inactive') recorder.stop();
  try {
    await stopped;
  } finally {
    release();
  }
  return new Blob(chunks, { type: 'video/mp4' });
}

/** "video-from-photos-2026-12-11.mp4" */
export const videoFileName = (date = new Date()) =>
  `video-from-photos-${date.toISOString().slice(0, 10)}.mp4`;
