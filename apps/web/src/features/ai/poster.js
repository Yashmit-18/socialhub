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
  { id: 'luxury', name: 'Luxury', hint: 'Cream and gold, an elegant headline at the top' },
]);
export const DEFAULT_POSTER_STYLE = 'bold';
export const posterStyleById = (id) => POSTER_STYLES.find((s) => s.id === id) ?? POSTER_STYLES[0];

export const EMPTY_POSTER = Object.freeze({ headline: '', subline: '', badge: '', cta: '' });

/** Used when the brand kit has no colours: champagne gold, warm and premium. */
export const POSTER_DEFAULT_COLOR = '#d4a85a';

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

/* ------------------------------------------------------------------ luxury look */

/**
 * The details the luxury look shows, like a property advert: the registration number (top
 * right) and the phone and address (bottom). Taken from the saved Property poster details
 * ("Design a picture"), the phone otherwise the WhatsApp number and the address otherwise the
 * brand kit's location (both from the Brand kit). Only drawn in the browser: never sent to an
 * AI provider.
 */
export function posterDetails(workspace) {
  const saved = workspace?.propertyPoster ?? {};
  const line = (value) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  const address = line(saved.address) || line(workspace?.brandKit?.location);
  // Without a poster phone number, the saved WhatsApp number (Brand kit).
  const phone = line(saved.phone) || line(workspace?.whatsapp?.number);
  return {
    registration: line(saved.registration),
    contact: [phone, address].filter(Boolean).join(' | '),
  };
}

const STYLE_KEY = (workspaceId) => `socialhub:posterStyle:${workspaceId}`;

/** The look last chosen in this workspace (in this browser), so it is chosen only once. */
export function rememberedPosterStyle(workspaceId) {
  try {
    const saved = globalThis.localStorage?.getItem(STYLE_KEY(workspaceId));
    return POSTER_STYLES.some((option) => option.id === saved) ? saved : DEFAULT_POSTER_STYLE;
  } catch {
    return DEFAULT_POSTER_STYLE;
  }
}

export function rememberPosterStyle(workspaceId, style) {
  try {
    globalThis.localStorage?.setItem(STYLE_KEY(workspaceId), style);
  } catch {
    // Not remembered (private browsing): the default look is offered next time.
  }
}

const luminance = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
};

/** Cream and gold, with the darkest brand colour (or a deep brown) for the bottom band. */
export function luxuryColors(kit) {
  const dark = (kit?.colors ?? [])
    .filter(isHex)
    .filter((c) => textColorFor(c) === '#ffffff')
    .sort((a, b) => luminance(a) - luminance(b))[0];
  const band = dark ?? '#3a2414';
  return {
    veil: '255,250,240',
    ink: '#2b1a0f',
    subInk: '#4a3a2c',
    gold: ['#8a5d17', '#c99a3a', '#9a6b1f'],
    goldLight: ['#f6dd8a', '#d9a944', '#f3d27a'],
    band,
    bandInk: '#f8ecd0',
    badgeFill: band,
    badgeInk: '#f3d98b',
  };
}

/**
 * The headline in two balanced lines when it has three words or more (the second is drawn in
 * gold), breaking after a comma or colon when that is close to the middle.
 */
export function balancedLines(text) {
  const words = String(text ?? '')
    .split(' ')
    .filter(Boolean);
  if (words.length < 3) return [words.join(' ')].filter(Boolean);
  let best = null;
  for (let i = 1; i < words.length; i += 1) {
    const first = words.slice(0, i).join(' ');
    const second = words.slice(i).join(' ');
    const diff =
      Math.abs(chars(first).length - chars(second).length) - (/[,:;–—]$/.test(first) ? 6 : 0);
    if (!best || diff < best.diff) best = { lines: [first, second], diff };
  }
  return best.lines;
}

/**
 * Where everything goes in the luxury look on a `width` × `height` picture: the logo's row at
 * the top (the registration on the right), the label, the two-tone headline with a gold swoosh
 * and the second line below it, and at the bottom a band with the call to action and the
 * contact line. Sizes follow the shorter side, so wide pictures fit too.
 * `measureAt(text, size, weight, family)` gives a string's width ("serif" or "sans").
 */
export function luxuryLayout({
  width,
  height,
  text,
  measureAt,
  details = null,
  logo = null,
  border = 0,
}) {
  const unit = Math.min(width, height);
  const margin = border + Math.round(unit * 0.055);
  const maxWidth = width - 2 * margin;
  const clean = cleanPosterText(text);
  const sans = (weight) => (s, px) => measureAt(s, px, weight, 'sans');

  let registration = null;
  if (details?.registration) {
    const label = 'RERA Registration No.';
    const labelSize = Math.round(unit * 0.022);
    const number = fitText(details.registration, {
      maxWidth: Math.round(width * 0.42),
      maxLines: 1,
      largest: Math.round(unit * 0.03),
      smallest: Math.round(unit * 0.02),
      measureAt: sans(800),
    });
    const w = Math.round(
      Math.max(
        measureAt(label, labelSize, 600, 'sans'),
        sans(800)(number.lines[0], number.fontSize),
      ),
    );
    const h = Math.round(labelSize * 1.35 + number.fontSize * 1.25);
    const x = width - margin - w;
    registration = {
      x,
      y: margin,
      w,
      h,
      bar: { x: x - Math.round(unit * 0.02), w: Math.max(3, Math.round(unit * 0.006)) },
      label: { text: label, fontSize: labelSize },
      number: { text: number.lines[0], fontSize: number.fontSize },
    };
  }
  const topBottom = Math.max(
    margin,
    logo ? logo.y + logo.h : 0,
    registration ? registration.y + registration.h : 0,
  );

  let y = topBottom + Math.round(unit * 0.035);
  let badge = null;
  if (clean.badge) {
    const fontSize = Math.round(unit * 0.03);
    const h = Math.round(fontSize * 2.1);
    const w = Math.round(Math.min(maxWidth, sans(700)(clean.badge, fontSize) + fontSize * 2.2));
    badge = { text: clean.badge, fontSize, x: margin, y, w, h };
    y += h + Math.round(unit * 0.025);
  }

  // Two lines in the largest size that fits; otherwise wrapped like the other looks.
  const serif = (i) => (s, px) => measureAt(s, px, i === 0 ? 600 : 700, 'serif');
  const largest = Math.round(unit * 0.085);
  const smallest = Math.round(unit * 0.05);
  let lines = balancedLines(clean.headline);
  let fontSize = null;
  for (let size = largest; size >= smallest; size -= 2) {
    if (lines.every((line, i) => serif(i)(line, size) <= maxWidth)) {
      fontSize = size;
      break;
    }
  }
  if (fontSize === null) {
    const fit = fitText(clean.headline, {
      maxWidth,
      maxLines: 3,
      largest,
      smallest,
      measureAt: serif(1),
    });
    ({ lines, fontSize } = fit);
  }
  const lineHeight = Math.round(fontSize * 1.18);
  const headline = { lines, fontSize, lineHeight, top: y, x: margin };
  y += lines.length * lineHeight;

  const widest = Math.max(0, ...lines.map((line, i) => serif(i)(line, fontSize)));
  const swoosh = {
    x: margin,
    y: y + Math.round(unit * 0.008),
    w: Math.round(Math.min(width * 0.42, Math.max(unit * 0.2, widest * 0.75))),
    h: Math.max(4, Math.round(unit * 0.018)),
  };
  y = swoosh.y + swoosh.h + Math.round(unit * 0.022);

  const sub = fitText(clean.subline, {
    maxWidth,
    maxLines: 2,
    largest: Math.round(unit * 0.036),
    smallest: Math.round(unit * 0.027),
    measureAt: sans(500),
  });
  const subline = { ...sub, lineHeight: Math.round(sub.fontSize * 1.32), top: y };
  y += sub.lines.length * subline.lineHeight;
  const veilBottom = Math.round(Math.min(height * 0.78, y + height * 0.12));

  // The bottom band: the call to action in a gold pill, and the contact line.
  const pad = Math.round(unit * 0.03);
  const ctaFit = fitText(clean.cta.toLocaleUpperCase(), {
    maxWidth: maxWidth - Math.round(unit * 0.1),
    maxLines: 1,
    largest: Math.round(unit * 0.03),
    smallest: Math.round(unit * 0.022),
    measureAt: sans(800),
  });
  const contactFit = fitText(details?.contact ?? '', {
    maxWidth,
    maxLines: 1,
    largest: Math.round(unit * 0.026),
    smallest: Math.round(unit * 0.02),
    measureAt: sans(600),
  });
  let band = null;
  let cta = null;
  let contact = null;
  if (ctaFit.lines.length || contactFit.lines.length) {
    const ctaH = ctaFit.lines.length ? Math.round(ctaFit.fontSize * 2.5) : 0;
    const between = ctaH && contactFit.lines.length ? Math.round(unit * 0.018) : 0;
    const contactH = contactFit.lines.length ? Math.round(contactFit.fontSize * 1.4) : 0;
    const h = pad + ctaH + between + contactH + pad;
    band = { x: 0, y: height - border - h, w: width, h };
    if (ctaH) {
      const w = Math.round(sans(800)(ctaFit.lines[0], ctaFit.fontSize) + ctaFit.fontSize * 3.2);
      cta = {
        text: ctaFit.lines[0],
        fontSize: ctaFit.fontSize,
        x: Math.round((width - w) / 2),
        y: band.y + pad,
        w,
        h: ctaH,
      };
    }
    if (contactH) {
      contact = {
        text: contactFit.lines[0],
        fontSize: contactFit.fontSize,
        y: band.y + pad + ctaH + between,
      };
    }
  }

  return {
    style: 'luxury',
    unit,
    margin,
    maxWidth,
    registration,
    badge,
    headline,
    swoosh,
    subline,
    veilBottom,
    band,
    cta,
    contact,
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

/** Draws the Bold, Colour band and Card looks (text stacked from the bottom). */
function drawClassic(ctx, { width, height, style, text, kit, logo, border }) {
  const measureAt = (s, px, weight) => {
    ctx.font = fontAt(px, weight);
    return ctx.measureText(s).width;
  };
  const spot = posterLayout({ width, height, style, text, measureAt, logo, border });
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
}

const SERIF = 'Georgia, "Times New Roman", "Noto Serif", serif';
const serifAt = (size, weight) => `italic ${weight} ${size}px ${SERIF}`;

/** A left-to-right gold gradient over `w` pixels from `x`. */
function goldAcross(ctx, x, w, stops) {
  const gradient = ctx.createLinearGradient(x, 0, x + Math.max(1, w), 0);
  gradient.addColorStop(0, stops[0]);
  gradient.addColorStop(0.5, stops[1]);
  gradient.addColorStop(1, stops[2]);
  return gradient;
}

/** Draws the luxury look: cream top, two-tone serif headline, gold details, a bottom band. */
function drawLuxury(ctx, { width, height, text, kit, details, logo, border }) {
  const measureAt = (s, px, weight, family) => {
    ctx.font = family === 'serif' ? serifAt(px, weight) : fontAt(px, weight);
    return ctx.measureText(s).width;
  };
  const spot = luxuryLayout({ width, height, text, measureAt, details, logo, border });
  const colors = luxuryColors(kit);

  // A cream fade from the top keeps the dark text readable on any sky.
  const veil = ctx.createLinearGradient(0, 0, 0, spot.veilBottom);
  veil.addColorStop(0, `rgba(${colors.veil},0.94)`);
  veil.addColorStop(0.6, `rgba(${colors.veil},0.72)`);
  veil.addColorStop(1, `rgba(${colors.veil},0)`);
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, width, spot.veilBottom);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  if (spot.registration) {
    const r = spot.registration;
    ctx.fillStyle = goldAcross(ctx, r.bar.x, r.bar.w, colors.gold);
    ctx.fillRect(r.bar.x, r.y, r.bar.w, r.h);
    ctx.fillStyle = colors.ink;
    ctx.font = fontAt(r.label.fontSize, 600);
    ctx.fillText(r.label.text, r.x, r.y);
    ctx.font = fontAt(r.number.fontSize, 800);
    ctx.fillText(r.number.text, r.x, r.y + Math.round(r.label.fontSize * 1.35));
  }
  if (spot.badge) {
    ctx.fillStyle = colors.badgeFill;
    roundRect(ctx, spot.badge, spot.badge.h / 2);
    ctx.fillStyle = colors.badgeInk;
    ctx.font = fontAt(spot.badge.fontSize, 700);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spot.badge.text, spot.badge.x + spot.badge.w / 2, spot.badge.y + spot.badge.h / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }

  const head = spot.headline;
  head.lines.forEach((line, i) => {
    const weight = i === 0 ? 600 : 700;
    ctx.font = serifAt(head.fontSize, weight);
    // The first line in dark brown, the rest in gold.
    ctx.fillStyle =
      i === 0 && head.lines.length > 1
        ? colors.ink
        : head.lines.length > 1
          ? goldAcross(ctx, head.x, ctx.measureText(line).width, colors.gold)
          : colors.ink;
    ctx.fillText(line, head.x, head.top + i * head.lineHeight);
  });

  const { x, y, w, h } = spot.swoosh;
  ctx.fillStyle = goldAcross(ctx, x, w, colors.gold);
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.quadraticCurveTo(x + w * 0.45, y - h * 0.4, x + w, y);
  ctx.quadraticCurveTo(x + w * 0.5, y + h * 0.55, x, y + h);
  ctx.fill();

  ctx.fillStyle = colors.subInk;
  ctx.font = fontAt(spot.subline.fontSize, 500);
  spot.subline.lines.forEach((line, i) =>
    ctx.fillText(line, spot.margin, spot.subline.top + i * spot.subline.lineHeight),
  );

  if (spot.band) {
    ctx.fillStyle = colors.band;
    ctx.fillRect(spot.band.x, spot.band.y, spot.band.w, spot.band.h);
    ctx.fillStyle = goldAcross(ctx, 0, width, colors.goldLight);
    ctx.fillRect(0, spot.band.y, width, Math.max(2, Math.round(spot.unit * 0.004)));
  }
  if (spot.cta) {
    const gradient = ctx.createLinearGradient(0, spot.cta.y, 0, spot.cta.y + spot.cta.h);
    gradient.addColorStop(0, colors.goldLight[0]);
    gradient.addColorStop(0.55, colors.goldLight[1]);
    gradient.addColorStop(1, colors.goldLight[2]);
    ctx.fillStyle = gradient;
    roundRect(ctx, spot.cta, spot.cta.h / 2);
    ctx.fillStyle = colors.ink;
    ctx.font = fontAt(spot.cta.fontSize, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spot.cta.text, spot.cta.x + spot.cta.w / 2, spot.cta.y + spot.cta.h / 2);
  }
  if (spot.contact) {
    ctx.fillStyle = colors.bandInk;
    ctx.font = fontAt(spot.contact.fontSize, 600);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(spot.contact.text, width / 2, spot.contact.y);
  }
}

/**
 * `image` (a Blob) with the poster text on it → a JPEG Blob of the same size. With `withLogo`,
 * the brand kit's logo (on a small white backing, in a top corner) and frame are added too.
 * `details` ({ registration, contact }) are drawn by the luxury look only.
 */
export async function posterBlob(
  image,
  { text, style = DEFAULT_POSTER_STYLE, kit = null, withLogo = true, details = null },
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
  // The luxury look keeps the logo top left, like a letterhead.
  const corner =
    style === 'luxury' || String(kit?.logoPosition ?? '').endsWith('left')
      ? 'top-left'
      : 'top-right';
  const stamp = stampLayout({
    width,
    height,
    logoWidth: logoImage?.width,
    logoHeight: logoImage?.height,
    position: corner,
    size: kit?.logoSize,
    frame,
  });
  if (style === 'luxury') {
    drawLuxury(ctx, { width, height, text, kit, details, logo: stamp.logo, border: stamp.border });
  } else {
    drawClassic(ctx, { width, height, style, text, kit, logo: stamp.logo, border: stamp.border });
  }

  if (stamp.border) {
    ctx.strokeStyle = kit.colors[0];
    ctx.lineWidth = stamp.border * 2;
    ctx.strokeRect(0, 0, width, height);
  }
  if (logoImage && stamp.logo && style === 'luxury') {
    // On the cream top of the luxury look, no backing is needed.
    ctx.drawImage(logoImage, stamp.logo.x, stamp.logo.y, stamp.logo.w, stamp.logo.h);
  } else if (logoImage && stamp.logo) {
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
