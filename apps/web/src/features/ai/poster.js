/**
 * "Put text on the picture" for AI pictures: a headline, a second line, a small label (such as
 * NEW) and a call to action, drawn over the picture in the browser in one of a few poster styles,
 * with the brand colours and logo. The result is a JPEG uploaded like any photo, so what is
 * posted is exactly what is shown. Nothing is sent anywhere to draw it.
 *
 * The text is drawn here rather than by the AI image model, because image models often misspell
 * the words they write.
 */
import { AI_POSTER_LIMITS } from '@socialhub/shared';
import { fitText, shade } from '../designs/designTemplates.js';
import { bitmapOf, fetchImage, stampLayout } from './stamp.js';
import { textColorFor } from './textOverlay.js';

export const POSTER_STYLES = Object.freeze([
  { id: 'bold', name: 'Bold', hint: 'Big white letters on a dark fade' },
  { id: 'panel', name: 'Colour band', hint: 'Text on a band of your brand colour' },
  { id: 'card', name: 'Card', hint: 'A white card in the middle' },
]);
export const DEFAULT_POSTER_STYLE = 'bold';
export const posterStyleById = (id) => POSTER_STYLES.find((s) => s.id === id) ?? POSTER_STYLES[0];

export const EMPTY_POSTER = Object.freeze({ headline: '', subline: '', badge: '', cta: '' });

/** Used when the brand kit has no colours: a warm, eye-catching amber. */
export const POSTER_DEFAULT_COLOR = '#f59e0b';

export const posterName = (fileName = 'image') =>
  `${String(fileName).replace(/\.[^.]+$/, '') || 'image'}-poster.jpg`;

/** Whether there is text to draw (a headline is needed). */
export const hasPosterText = (text) => Boolean(text?.headline?.trim());

const chars = (text) => [...String(text ?? '')];

/** `text` cut to `max` characters at a space when it can be, so no word is cut in half. */
export function clipWords(text, max) {
  const all = chars(text);
  if (all.length <= max) return String(text ?? '').trim();
  const cut = all.slice(0, max + 1).join('');
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : all.slice(0, max).join('')).trim();
}

/** The poster text with every part trimmed, on one line and within its limit. */
export function cleanPosterText(text) {
  const part = (value, max) => clipWords(String(value ?? '').replace(/\s+/g, ' '), max);
  return {
    headline: part(text?.headline, AI_POSTER_LIMITS.HEADLINE_MAX),
    subline: part(text?.subline, AI_POSTER_LIMITS.SUBLINE_MAX),
    badge: part(text?.badge, AI_POSTER_LIMITS.BADGE_MAX),
    cta: part(text?.cta, AI_POSTER_LIMITS.CTA_MAX),
  };
}

const EMOJI = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\u{FE0F}|\u{200D}/gu;

/**
 * Poster text made from the caption, when the AI writer wrote none: its first sentence as the
 * headline (split at a colon or a dash when it is too long), without links, hashtags or emojis.
 */
export function posterTextFromCaption(caption) {
  const sentence =
    String(caption ?? '')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/#[\p{L}\p{M}\p{N}_]+/gu, ' ')
      .replace(EMOJI, '')
      .split(/\n|(?<=[.!?])\s+/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .find((s) => chars(s).length >= 3) ?? '';
  const max = AI_POSTER_LIMITS.HEADLINE_MAX;
  const plain = (s) => s.replace(/[.:;,]+$/, '').trim();
  if (chars(sentence).length <= max) return { ...EMPTY_POSTER, headline: plain(sentence) };
  const [head, ...rest] = sentence.split(/\s*[:–—|]\s+|\s+-\s+/);
  if (chars(head).length >= 3 && chars(head).length <= max && rest.length) {
    return {
      ...EMPTY_POSTER,
      headline: plain(head),
      subline: clipWords(rest.join(' '), AI_POSTER_LIMITS.SUBLINE_MAX),
    };
  }
  return { ...EMPTY_POSTER, headline: clipWords(sentence, max) };
}

const isHex = (value) => /^#[0-9a-f]{6}$/i.test(value ?? '');

/** The colours of a poster style, from the brand kit's colours (readable text on each). */
export function posterColors(kit, style) {
  const colors = (kit?.colors ?? []).filter(isHex);
  const main = colors[0] ?? POSTER_DEFAULT_COLOR;
  const second = colors[1] ?? null;
  const onMain = textColorFor(main);
  if (style === 'panel') {
    return {
      panel: main,
      stripe: second ?? shade(main, onMain === '#ffffff' ? 0.45 : -0.3),
      ink: onMain,
      subInk: onMain,
      bar: null,
      ctaFill: onMain,
      ctaInk: main,
      badgeFill: main,
      badgeInk: onMain,
    };
  }
  if (style === 'card') {
    return {
      panel: '#ffffff',
      stripe: main,
      // On white, a light brand colour is darkened so the headline stays readable.
      ink: onMain === '#ffffff' ? main : shade(main, -0.55),
      subInk: '#374151',
      bar: null,
      ctaFill: main,
      ctaInk: onMain,
      badgeFill: main,
      badgeInk: onMain,
    };
  }
  const badgeFill = second ?? '#ffffff';
  return {
    panel: null,
    stripe: null,
    ink: '#ffffff',
    subInk: '#ffffff',
    bar: main,
    ctaFill: main,
    ctaInk: onMain,
    badgeFill,
    badgeInk: textColorFor(badgeFill),
  };
}

/**
 * Where everything goes on a `width` × `height` picture: the label in the top corner away from
 * the logo, and the headline, second line and call to action stacked from the bottom; with
 * "panel" on a band of colour and with "card" on a centred card. `measureAt(text, size, weight)`
 * gives a string's width; `logo` is the logo's box (or null) and `border` the frame's thickness.
 */
export function posterLayout({ width, height, style, text, measureAt, logo = null, border = 0 }) {
  const card = style === 'card';
  const panel = style === 'panel';
  const bold = !card && !panel;
  const margin = border + Math.round(width * 0.06);
  const pad = Math.round(width * (card ? 0.05 : 0.045));
  const inner = card ? margin + pad : panel ? border + pad : margin;
  const maxWidth = width - 2 * inner;
  const gap = Math.round(width * 0.022);
  const clean = cleanPosterText(text);
  const headlineText = bold ? clean.headline.toLocaleUpperCase() : clean.headline;

  const head = fitText(headlineText, {
    maxWidth,
    maxLines: card ? 3 : 2,
    largest: Math.round(width * (bold ? 0.098 : 0.088)),
    smallest: Math.round(width * 0.05),
    measureAt: (s, px) => measureAt(s, px, 800),
  });
  const sub = fitText(clean.subline, {
    maxWidth,
    maxLines: 2,
    largest: Math.round(width * 0.042),
    smallest: Math.round(width * 0.03),
    measureAt: (s, px) => measureAt(s, px, 500),
  });
  const ctaFit = fitText(clean.cta, {
    // Room for the pill's padding and the arrow.
    maxWidth: maxWidth - Math.round(width * 0.15),
    maxLines: 1,
    largest: Math.round(width * 0.036),
    smallest: Math.round(width * 0.026),
    measureAt: (s, px) => measureAt(s, px, 700),
  });
  const headLine = Math.round(head.fontSize * 1.1);
  const subLine = Math.round(sub.fontSize * 1.3);

  const center = card;
  const bottom = height - (panel ? border + pad : card ? margin + pad : margin);
  let y = bottom;
  let cta = null;
  if (ctaFit.lines.length) {
    const fontSize = ctaFit.fontSize;
    const label = `${ctaFit.lines[0]}  →`;
    const h = Math.round(fontSize * 2.4);
    const w = Math.round(measureAt(label, fontSize, 700) + fontSize * 2.4);
    y -= h;
    cta = {
      text: label,
      fontSize,
      x: center ? Math.round((width - w) / 2) : inner,
      y,
      w,
      h,
    };
    y -= Math.round(gap * 1.3);
  }
  const subTop = y - sub.lines.length * subLine;
  y = subTop - (sub.lines.length ? Math.round(gap * 0.6) : 0);
  const headTop = y - head.lines.length * headLine;
  y = headTop;
  let bar = null;
  if (bold) {
    const h = Math.max(4, Math.round(width * 0.009));
    // Well clear of the headline: vowel signs (as in Hindi) rise above the letters.
    bar = { x: inner, y: y - Math.round(gap * 1.8) - h, w: Math.round(width * 0.11), h };
    y = bar.y;
  }
  let box = null;
  if (panel) box = { x: 0, y: y - pad, w: width, h: height - (y - pad) };
  if (card) box = { x: margin, y: y - pad, w: width - 2 * margin, h: height - margin - (y - pad) };

  let badge = null;
  if (clean.badge) {
    const fontSize = Math.round(width * 0.03);
    const label = clean.badge.toLocaleUpperCase();
    const h = Math.round(fontSize * 2.2);
    const w = Math.round(
      Math.min(maxWidth * 0.7, measureAt(label, fontSize, 800) + fontSize * 2.2),
    );
    // Opposite the logo, so they never overlap.
    const left = !(logo && logo.x + logo.w / 2 < width / 2);
    badge = { text: label, fontSize, x: left ? margin : width - margin - w, y: margin, w, h };
  }

  return {
    style: bold ? 'bold' : style,
    align: center ? 'center' : 'left',
    textX: center ? Math.round(width / 2) : inner,
    maxWidth,
    badge,
    bar,
    box,
    radius: card ? Math.round(width * 0.035) : 0,
    stripe: panel ? Math.max(4, Math.round(width * 0.012)) : 0,
    headline: { ...head, lineHeight: headLine, top: headTop },
    subline: { ...sub, lineHeight: subLine, top: subTop },
    cta,
    // The dark fade behind bold text starts well above it.
    veilTop: bold ? Math.max(0, Math.round(y - height * 0.2)) : null,
  };
}

const fontAt = (size, weight) =>
  `${weight} ${size}px "Inter Variable", Inter, "Segoe UI", system-ui, sans-serif`;

/** Waits (briefly) for the app's font, so the first poster is not drawn in a fallback font. */
async function fontsReady() {
  try {
    await Promise.all([800, 700, 500].map((w) => document.fonts?.load?.(fontAt(48, w))));
  } catch {
    // The fallback font is used.
  }
}

function roundRect(ctx, { x, y, w, h }, radius) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, radius);
  else ctx.rect(x, y, w, h);
  ctx.fill();
}

const dataUrlToBlob = async (dataUrl) => (await fetch(dataUrl)).blob();

/**
 * `image` (a Blob) with the poster text on it → a JPEG Blob of the same size. With `withLogo`,
 * the brand kit's logo (on a small white backing, in a top corner) and frame are added too.
 */
export async function posterBlob(
  image,
  { text, style = DEFAULT_POSTER_STYLE, kit = null, withLogo = true },
) {
  await fontsReady();
  const picture = await bitmapOf(image);
  const width = picture.width;
  const height = picture.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0, width, height);

  const logoImage = withLogo && kit?.logo ? await bitmapOf(await dataUrlToBlob(kit.logo)) : null;
  const frame = Boolean(withLogo && kit?.frame && kit?.colors?.length);
  const corner = String(kit?.logoPosition ?? '').endsWith('left') ? 'top-left' : 'top-right';
  const stamp = stampLayout({
    width,
    height,
    logoWidth: logoImage?.width,
    logoHeight: logoImage?.height,
    position: corner,
    size: kit?.logoSize,
    frame,
  });
  const measureAt = (s, px, weight) => {
    ctx.font = fontAt(px, weight);
    return ctx.measureText(s).width;
  };
  const spot = posterLayout({
    width,
    height,
    style,
    text,
    measureAt,
    logo: stamp.logo,
    border: stamp.border,
  });
  const colors = posterColors(kit, spot.style);

  if (spot.veilTop !== null) {
    const veil = ctx.createLinearGradient(0, spot.veilTop, 0, height);
    veil.addColorStop(0, 'rgba(0,0,0,0)');
    veil.addColorStop(0.45, 'rgba(0,0,0,0.55)');
    veil.addColorStop(1, 'rgba(0,0,0,0.85)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, spot.veilTop, width, height - spot.veilTop);
  }
  if (spot.box) {
    ctx.save();
    if (spot.style === 'card') {
      ctx.shadowColor = 'rgba(0,0,0,0.3)';
      ctx.shadowBlur = Math.round(width * 0.03);
      ctx.shadowOffsetY = Math.round(width * 0.008);
      ctx.globalAlpha = 0.96;
    }
    ctx.fillStyle = colors.panel;
    roundRect(ctx, spot.box, spot.radius);
    ctx.restore();
    if (spot.stripe) {
      ctx.fillStyle = colors.stripe;
      ctx.fillRect(0, spot.box.y, width, spot.stripe);
    }
    if (spot.style === 'card') {
      // A short line in the brand colour on top of the card.
      ctx.fillStyle = colors.stripe;
      const w = Math.round(width * 0.12);
      const h = Math.max(4, Math.round(width * 0.008));
      ctx.fillRect(Math.round((width - w) / 2), spot.box.y, w, h);
    }
  }
  if (spot.bar) {
    ctx.fillStyle = colors.bar;
    ctx.fillRect(spot.bar.x, spot.bar.y, spot.bar.w, spot.bar.h);
  }

  ctx.textAlign = spot.align;
  ctx.textBaseline = 'top';
  ctx.save();
  if (spot.style === 'bold') {
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = Math.round(width * 0.012);
    ctx.shadowOffsetY = Math.round(width * 0.003);
  }
  ctx.fillStyle = colors.ink;
  ctx.font = fontAt(spot.headline.fontSize, 800);
  spot.headline.lines.forEach((line, i) =>
    ctx.fillText(line, spot.textX, spot.headline.top + i * spot.headline.lineHeight),
  );
  ctx.fillStyle = colors.subInk;
  ctx.globalAlpha = spot.style === 'card' ? 1 : 0.92;
  ctx.font = fontAt(spot.subline.fontSize, 500);
  spot.subline.lines.forEach((line, i) =>
    ctx.fillText(line, spot.textX, spot.subline.top + i * spot.subline.lineHeight),
  );
  ctx.restore();

  if (spot.cta) {
    ctx.fillStyle = colors.ctaFill;
    roundRect(ctx, spot.cta, spot.cta.h / 2);
    ctx.fillStyle = colors.ctaInk;
    ctx.font = fontAt(spot.cta.fontSize, 700);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spot.cta.text, spot.cta.x + spot.cta.w / 2, spot.cta.y + spot.cta.h / 2);
  }
  if (spot.badge) {
    ctx.fillStyle = colors.badgeFill;
    roundRect(ctx, spot.badge, spot.badge.h / 2);
    ctx.fillStyle = colors.badgeInk;
    ctx.font = fontAt(spot.badge.fontSize, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spot.badge.text, spot.badge.x + spot.badge.w / 2, spot.badge.y + spot.badge.h / 2);
  }

  if (stamp.border) {
    ctx.strokeStyle = kit.colors[0];
    ctx.lineWidth = stamp.border * 2;
    ctx.strokeRect(0, 0, width, height);
  }
  if (logoImage && stamp.logo) {
    // A white backing keeps any logo readable on a busy picture.
    const back = Math.round(width * 0.012);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    roundRect(
      ctx,
      {
        x: stamp.logo.x - back,
        y: stamp.logo.y - back,
        w: stamp.logo.w + 2 * back,
        h: stamp.logo.h + 2 * back,
      },
      back * 1.5,
    );
    ctx.drawImage(logoImage, stamp.logo.x, stamp.logo.y, stamp.logo.w, stamp.logo.h);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error('The text could not be put on the picture.')),
      'image/jpeg',
      0.92,
    );
  });
}

/** The picture at `source` (a File/Blob or a link) with the poster text on it, as a File. */
export async function posterFile(source, options, fileName) {
  const blob = source instanceof Blob ? source : await fetchImage(source);
  const done = await posterBlob(blob, options);
  return new File([done], posterName(fileName), { type: 'image/jpeg' });
}
