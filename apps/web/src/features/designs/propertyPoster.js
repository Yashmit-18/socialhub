/**
 * "Property poster" (Design a picture): a real-estate advert in the style of a builder's
 * brochure, drawn in the browser over one of the post's photos (such as an AI picture of the
 * villa). It has a crest with the logo and project name, a two-line headline, the RERA number,
 * key facts, an amenities panel, a round seal, selling points and a contact footer.
 *
 * The result is a JPEG the composer uploads like any photo, so what is posted is what is shown.
 * Nothing is sent anywhere to make it, and no AI writes on the picture: every word and number
 * is exactly what the person typed.
 */
import { PROPERTY_POSTER_LIMITS as LIMITS, propertyPosterSchema } from '@socialhub/shared';
import { bitmapOf, dataUrlToBlob } from '../ai/stamp.js';
import { textColorFor } from '../ai/textOverlay.js';
import { DESIGN_SIZES, drawCover, fitText, shade } from './designTemplates.js';

export const PROPERTY_DESIGN = Object.freeze({
  id: 'property',
  name: 'Property poster',
  hint: 'Homes, villas and plots',
});
export const PROPERTY_FILE_NAME = 'design-property.jpg';
/** The accent when the brand kit has no second colour: a warm gold, like a builder's brochure. */
export const PROPERTY_ACCENT = '#D4A03C';
/** The main colour when none is chosen: a deep navy. */
export const PROPERTY_DARK = '#0A1F3A';
export const REGISTRATION_LABEL = 'RERA Registration No.';
export const MARKETED_BY_LABEL = 'Marketed by';

/** The single-line texts and their limits (the lists are handled separately). */
export const PROPERTY_TEXT_LIMITS = Object.freeze({
  headline: LIMITS.LINE_MAX,
  headlineAccent: LIMITS.LINE_MAX,
  tagline: LIMITS.LINE_MAX,
  projectName: LIMITS.NAME_MAX,
  projectTagline: LIMITS.NAME_MAX,
  registration: LIMITS.REGISTRATION_MAX,
  amenitiesTitle: LIMITS.NAME_MAX,
  badge: LIMITS.BADGE_MAX,
  marketedBy: LIMITS.MARKETED_BY_MAX,
  phone: LIMITS.PHONE_MAX,
  address: LIMITS.ADDRESS_MAX,
  cta: LIMITS.LINE_MAX,
});

/**
 * Example details for a workspace that saved none. Contact details and the RERA number stay
 * empty, so nothing made up can end up on a real poster.
 */
export const PROPERTY_EXAMPLE = Object.freeze({
  headline: 'More than a home,',
  headlineAccent: 'a lifestyle to love',
  tagline: 'Premium residential project',
  projectName: '',
  projectTagline: '',
  registration: '',
  facts: [
    { label: 'Homes', value: '3 BHK' },
    { label: 'Plot size', value: '30 ft × 40 ft' },
    { label: 'Built-up area', value: '1,500 sq. ft.' },
  ],
  amenitiesTitle: 'Amenities',
  amenities: ['Gated community', 'Green park', 'Kids play area', 'CCTV security'],
  badge: 'Limited homes available',
  benefits: ['Home loan available', 'Easy payment plan'],
  marketedBy: '',
  phone: '',
  address: '',
  cta: 'Book your site visit today!',
});

/** The workspace's saved poster details, or null when it has none. */
export function savedPropertyDetails(workspace) {
  if (!workspace?.propertyPoster) return null;
  const parsed = propertyPosterSchema.safeParse(workspace.propertyPoster);
  return parsed.success ? parsed.data : null;
}

/** What a new poster starts with: the saved details, else the example with the workspace name. */
export const startingDetails = (workspace) =>
  savedPropertyDetails(workspace) ?? { ...PROPERTY_EXAMPLE, projectName: workspace?.name ?? '' };

const chars = (text) => [...String(text ?? '')];

/** `text` on one line, trimmed, and cut to `max` characters. */
function clip(text, max) {
  const line = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return chars(line).length <= max ? line : chars(line).slice(0, max).join('').trim();
}

/** The form's values: always three fact rows, and the lists as one item per line. */
export function formOfDetails(details) {
  const facts = (details.facts ?? []).slice(0, LIMITS.FACTS_MAX).map((f) => ({
    label: f.label ?? '',
    value: f.value ?? '',
  }));
  while (facts.length < LIMITS.FACTS_MAX) facts.push({ label: '', value: '' });
  const texts = Object.fromEntries(
    Object.keys(PROPERTY_TEXT_LIMITS).map((key) => [key, details[key] ?? '']),
  );
  return {
    ...texts,
    facts,
    amenities: (details.amenities ?? []).join('\n'),
    benefits: (details.benefits ?? []).join('\n'),
  };
}

/** The non-empty lines of `text`. */
const linesOf = (text) =>
  String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** How many lines of `text` are past the first `max` (they are not shown). */
export const extraLines = (text, max) => Math.max(0, linesOf(text).length - max);

/**
 * The details from the form's values: every part on one line and within its limit, empty facts
 * and lines left out, and the lists cut to their largest number. Always valid for the API.
 */
export function detailsOfForm(form) {
  const texts = Object.fromEntries(
    Object.entries(PROPERTY_TEXT_LIMITS).map(([key, max]) => [key, clip(form[key], max)]),
  );
  const list = (text, max, count) =>
    linesOf(text)
      .slice(0, count)
      .map((line) => clip(line, max));
  return propertyPosterSchema.parse({
    ...texts,
    facts: (form.facts ?? []).slice(0, LIMITS.FACTS_MAX).map((f) => ({
      label: clip(f.label, LIMITS.FACT_MAX),
      value: clip(f.value, LIMITS.FACT_MAX),
    })),
    amenities: list(form.amenities, LIMITS.AMENITY_MAX, LIMITS.AMENITIES_MAX),
    benefits: list(form.benefits, LIMITS.BENEFIT_MAX, LIMITS.BENEFITS_MAX),
  });
}

/** Whether the details are enough for a poster (a headline line is needed). */
export const canDrawPoster = (details) => Boolean(details?.headline || details?.headlineAccent);

/** Whether two sets of details are the same (to save only what changed). */
export const sameDetails = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The icon for a key fact, from its words: a house, a plot (arrows) or floors (layers). */
export function factIcon({ label = '', value = '' } = {}) {
  const text = `${label} ${value}`.toLowerCase();
  if (/plot|land|size|acre|gaj|yard|\d\s*[×x*]\s*\d|ft\s*[×x*]/.test(text)) return 'expand';
  if (/built|area|sq|floor|storey|story|carpet/.test(text)) return 'layers';
  if (/bhk|bed|villa|home|house|flat|apartment|duplex|bungalow|unit|room/.test(text))
    return 'house';
  return 'star';
}

/** The icon for a selling point: a loan (%), a payment plan (₹), a registration (shield). */
export function benefitIcon(text = '') {
  const t = text.toLowerCase();
  if (/loan|%|bank|financ|emi/.test(t)) return 'percent';
  if (/pay|plan|₹|\brs\b|price|instal|booking/.test(t)) return 'rupee';
  if (/rera|regist|approv|legal|secure|safe|title|clear/.test(t)) return 'shield';
  return 'check';
}

const SANS = '"Inter Variable", Inter, "Segoe UI", system-ui, sans-serif';
const SERIF = 'Georgia, "Times New Roman", "Noto Serif", serif';

/** The poster's type styles; `spacing` is letter spacing as a share of the font size. */
export const POSTER_FONTS = Object.freeze({
  headline: { serif: true, italic: true, weight: 700 },
  name: { serif: true, weight: 700, spacing: 0.1, upper: true },
  title: { serif: true, italic: true, weight: 700 },
  spaced: { weight: 700, spacing: 0.2, upper: true },
  caps: { weight: 600, spacing: 0.08, upper: true },
  regular: { weight: 500 },
  medium: { weight: 600 },
  bold: { weight: 700 },
  heavy: { weight: 800 },
});

export const fontOf = (font, size) =>
  `${font.italic ? 'italic ' : ''}${font.weight} ${size}px ${font.serif ? SERIF : SANS}`;

/**
 * Where everything goes on a `width` × `height` poster, for `details` (as detailsOfForm gives
 * them). Parts without text are left out (null). `measureAt(text, size, font)` gives a
 * string's width in one of POSTER_FONTS, letter spacing included. Sizes are for 1080 wide and
 * scale with `width`; the extra height of a portrait poster goes to the photo.
 */
export function propertyLayout({ width, height, details: d, hasLogo = false, measureAt }) {
  const s = width / 1080;
  const px = (n) => Math.round(n * s);
  const M = px(44);
  const fit = (text, font, maxWidth, largest, smallest, maxLines = 1) =>
    fitText(font.upper ? String(text ?? '').toUpperCase() : String(text ?? ''), {
      maxWidth,
      maxLines,
      largest,
      smallest: Math.min(smallest, largest),
      step: 1,
      measureAt: (t, size) => measureAt(t, size, font),
    });
  /** Several texts at one size: the size the longest of them needs. */
  const fitAll = (texts, font, maxWidth, largest, smallest, maxLines = 1) => {
    const sizes = texts
      .filter(Boolean)
      .map((t) => fit(t, font, maxWidth, largest, smallest, maxLines).fontSize);
    const size = sizes.length ? Math.min(...sizes) : largest;
    return texts.map((t) => fit(t, font, maxWidth, size, size, maxLines));
  };
  const widest = (lines, size, font) => Math.max(0, ...lines.map((l) => measureAt(l, size, font)));

  /* ---- footer: marketed by, phone and address, and the call to action under them */
  const columns = ['marketedBy', 'phone', 'address'].filter((key) => d[key]);
  const rowH = columns.length ? px(116) : 0;
  const ctaH = d.cta ? px(62) : 0;
  const footerH = rowH || ctaH ? rowH + ctaH + px(10) : 0;
  const footerY = height - footerH;
  let footer = null;
  if (footerH) {
    const innerW = width - 2 * M;
    const colW = innerW / Math.max(1, columns.length);
    const rowTop = footerY + px(10);
    const mid = Math.round(rowTop + rowH / 2);
    const cols = columns.map((key, i) => {
      const x = Math.round(M + i * colW);
      const w = Math.round(colW);
      if (key === 'marketedBy') {
        const label = fit(MARKETED_BY_LABEL, POSTER_FONTS.regular, w - px(24), px(17), px(12));
        const name = fit(d.marketedBy, POSTER_FONTS.heavy, w - px(24), px(26), px(14), 2);
        const labelLine = Math.round(label.fontSize * 1.3);
        const nameLine = Math.round(name.fontSize * 1.15);
        const blockW = Math.max(
          widest(label.lines, label.fontSize, POSTER_FONTS.regular),
          widest(name.lines, name.fontSize, POSTER_FONTS.heavy),
        );
        const left = Math.round(x + (w - blockW) / 2);
        const top = Math.round(mid - (labelLine + name.lines.length * nameLine) / 2);
        return {
          key,
          x,
          w,
          label: { ...label, x: left, top, lineHeight: labelLine },
          name: { ...name, x: left, top: top + labelLine, lineHeight: nameLine },
        };
      }
      if (key === 'phone') {
        const text = fit(d.phone, POSTER_FONTS.heavy, w - px(112), px(32), px(15));
        const iconD = px(48);
        const pillH = px(66);
        const textW = widest(text.lines, text.fontSize, POSTER_FONTS.heavy);
        const pillW = Math.round(Math.min(w - px(8), textW + iconD + px(54)));
        const pill = { x: Math.round(x + (w - pillW) / 2), y: mid - pillH / 2, w: pillW, h: pillH };
        return {
          key,
          x,
          w,
          pill,
          icon: { cx: pill.x + px(9) + iconD / 2, cy: mid, d: iconD },
          text: { ...text, x: pill.x + px(9) + iconD + px(14), cy: mid },
        };
      }
      const iconW = px(30);
      const text = fit(d.address, POSTER_FONTS.regular, w - iconW - px(28), px(19), px(12), 3);
      const lineHeight = Math.round(text.fontSize * 1.3);
      const blockW = iconW + px(12) + widest(text.lines, text.fontSize, POSTER_FONTS.regular);
      const left = Math.round(x + (w - blockW) / 2);
      return {
        key,
        x,
        w,
        icon: { cx: left + iconW / 2, cy: mid, size: iconW },
        text: {
          ...text,
          x: left + iconW + px(12),
          top: Math.round(mid - (text.lines.length * lineHeight) / 2),
          lineHeight,
        },
      };
    });
    const separators = cols.slice(1).map((c) => ({
      x: c.x,
      top: rowTop + px(22),
      bottom: rowTop + rowH - px(22),
    }));
    let cta = null;
    if (d.cta) {
      const ruleW = px(64);
      const gap = px(18);
      const text = fit(d.cta, POSTER_FONTS.spaced, innerW - 2 * (ruleW + gap), px(24), px(13));
      const textW = widest(text.lines, text.fontSize, POSTER_FONTS.spaced);
      cta = {
        ...text,
        cx: Math.round(width / 2),
        cy: Math.round(rowTop + rowH + ctaH / 2 - (rowH ? px(6) : 0)),
        rules: [
          { x: Math.round(width / 2 - textW / 2 - gap - ruleW), w: ruleW },
          { x: Math.round(width / 2 + textW / 2 + gap), w: ruleW },
        ],
      };
    }
    footer = { y: footerY, h: footerH, columns: cols, separators, cta };
  }
  const photoBottom = footerH ? footerY : height;

  /* ---- selling points: a white band above the footer */
  let benefits = null;
  if (d.benefits.length) {
    const x = px(56);
    const w = width - 2 * x;
    const h = px(96);
    const y = photoBottom - px(22) - h;
    const colW = w / d.benefits.length;
    const iconSize = px(46);
    const gap = px(14);
    const texts = fitAll(
      d.benefits,
      POSTER_FONTS.bold,
      Math.round(colW - iconSize - gap - px(40)),
      px(22),
      px(13),
      2,
    );
    const mid = Math.round(y + h / 2);
    const items = d.benefits.map((benefit, i) => {
      const t = texts[i];
      const lineHeight = Math.round(t.fontSize * 1.18);
      const blockW = iconSize + gap + widest(t.lines, t.fontSize, POSTER_FONTS.bold);
      const left = Math.round(x + colW * i + (colW - blockW) / 2);
      return {
        icon: { kind: benefitIcon(benefit), cx: left + iconSize / 2, cy: mid, size: iconSize },
        text: {
          ...t,
          x: left + iconSize + gap,
          top: Math.round(mid - (t.lines.length * lineHeight) / 2),
          lineHeight,
        },
      };
    });
    const separators = items.slice(1).map((_, i) => Math.round(x + colW * (i + 1)));
    benefits = { x, y, w, h, items, separators };
  }
  const lowY = (benefits ? benefits.y : photoBottom) - px(22);

  /* ---- RERA registration box, top right */
  let registration = null;
  if (d.registration) {
    const w = px(318);
    const h = px(86);
    const x = width - M - w;
    const y = px(28);
    const iconSize = px(40);
    const textX = x + px(18) + iconSize + px(14);
    const textW = x + w - px(16) - textX;
    const label = fit(REGISTRATION_LABEL, POSTER_FONTS.medium, textW, px(19), px(12));
    const number = fit(d.registration, POSTER_FONTS.heavy, textW, px(25), px(12));
    const labelLine = Math.round(label.fontSize * 1.3);
    const numberLine = Math.round(number.fontSize * 1.2);
    const top = Math.round(y + (h - labelLine - numberLine) / 2);
    registration = {
      x,
      y,
      w,
      h,
      icon: { cx: x + px(18) + iconSize / 2, cy: y + h / 2, size: iconSize },
      label: { ...label, x: textX, top, lineHeight: labelLine },
      number: { ...number, x: textX, top: top + labelLine, lineHeight: numberLine },
    };
  }

  /* ---- crest: the logo and project name on a dark banner hanging from the top left */
  let crest = null;
  if (hasLogo || d.projectName || d.projectTagline) {
    const x = px(60);
    const w = px(264);
    const inner = w - px(40);
    const logoD = hasLogo ? px(108) : 0;
    const name = fit(d.projectName, POSTER_FONTS.name, inner, px(hasLogo ? 32 : 40), px(18), 2);
    const tag = fit(d.projectTagline, POSTER_FONTS.caps, inner, px(16), px(11), 2);
    let y = px(30);
    const logo = hasLogo ? { cx: x + w / 2, cy: y + logoD / 2, d: logoD } : null;
    if (logo) y += logoD + (name.lines.length || tag.lines.length ? px(12) : 0);
    let nameBox = null;
    if (name.lines.length) {
      const lineHeight = Math.round(name.fontSize * 1.12);
      nameBox = { ...name, top: y, lineHeight };
      y += name.lines.length * lineHeight;
    }
    let rule = null;
    let tagBox = null;
    if (tag.lines.length) {
      rule = { cy: y + px(10), w: px(120) };
      y += px(22);
      const lineHeight = Math.round(tag.fontSize * 1.35);
      tagBox = { ...tag, top: y, lineHeight };
      y += tag.lines.length * lineHeight;
    }
    const bodyH = Math.max(px(180), y + px(28));
    crest = {
      x,
      w,
      cx: x + w / 2,
      bodyH,
      tip: bodyH + px(40),
      logo,
      name: nameBox,
      rule,
      tagline: tagBox,
    };
  }

  /* ---- headline, the line under it and the key facts, beside the crest */
  const colX0 = crest ? crest.x + crest.w + px(34) : M;
  const colW = width - M - colX0;
  const cx = Math.round(colX0 + colW / 2);
  let y = registration ? registration.y + registration.h + px(22) : px(56);
  const heads = fitAll([d.headline, d.headlineAccent], POSTER_FONTS.headline, colW, px(58), px(28));
  const headSize = heads.find((h) => h.lines.length)?.fontSize ?? px(58);
  const headLine = Math.round(headSize * 1.18);
  const headLines = [];
  heads.forEach((h, i) => {
    if (!h.lines.length) return;
    headLines.push({ text: h.lines[0], top: y, accent: i === 1 });
    y += headLine;
  });
  const headline = { fontSize: headSize, lineHeight: headLine, cx, lines: headLines };

  let tagline = null;
  if (d.tagline) {
    const ruleW = px(52);
    const gap = px(16);
    y += px(8);
    const t = fit(d.tagline, POSTER_FONTS.spaced, colW - 2 * (ruleW + gap), px(19), px(11));
    const textW = widest(t.lines, t.fontSize, POSTER_FONTS.spaced);
    const lineHeight = Math.round(t.fontSize * 1.4);
    tagline = {
      ...t,
      cx,
      cy: Math.round(y + lineHeight / 2),
      rules: [
        { x: Math.round(cx - textW / 2 - gap - ruleW), w: ruleW },
        { x: Math.round(cx + textW / 2 + gap), w: ruleW },
      ],
    };
    y += lineHeight;
  }

  let facts = null;
  if (d.facts.length) {
    y += px(18);
    const factW = colW / d.facts.length;
    const iconSize = px(40);
    const labels = fitAll(
      d.facts.map((f) => f.label),
      POSTER_FONTS.regular,
      Math.round(factW - px(16)),
      px(20),
      px(12),
    );
    const values = fitAll(
      d.facts.map((f) => f.value),
      POSTER_FONTS.heavy,
      Math.round(factW - px(16)),
      px(25),
      px(12),
    );
    const anyLabel = labels.some((l) => l.lines.length);
    const anyValue = values.some((v) => v.lines.length);
    const labelTop = y + iconSize + px(10);
    const valueTop = labelTop + (anyLabel ? Math.round(labels[0].fontSize * 1.3) : 0);
    const bottom = valueTop + (anyValue ? Math.round(values[0].fontSize * 1.25) : 0);
    facts = {
      top: y,
      bottom,
      items: d.facts.map((fact, i) => ({
        cx: Math.round(colX0 + factW * i + factW / 2),
        icon: { kind: factIcon(fact), cy: y + iconSize / 2, size: iconSize },
        label: { ...labels[i], top: labelTop },
        value: { ...values[i], top: valueTop },
      })),
      separators: d.facts.slice(1).map((_, i) => Math.round(colX0 + factW * (i + 1))),
    };
    y = bottom;
  }
  const topBottom = y;

  /* ---- amenities: a tall panel under the crest */
  let amenities = null;
  if (d.amenities.length) {
    const x = crest ? crest.x : px(56);
    const w = px(264);
    const top = (crest ? Math.max(crest.tip, 0) : topBottom) + px(24);
    const padTop = px(26);
    const padBottom = px(22);
    const title = fit(d.amenitiesTitle, POSTER_FONTS.title, w - px(40), px(32), px(18), 2);
    const titleLine = Math.round(title.fontSize * 1.08);
    const listTop =
      top + padTop + title.lines.length * titleLine + (title.lines.length ? px(14) : 0);
    const n = d.amenities.length;
    const rowH = Math.min(px(66), (lowY - padBottom - listTop) / n);
    if (rowH >= px(24)) {
      const bulletD = px(28);
      const textX = x + px(22) + bulletD + px(12);
      const textW = x + w - px(16) - textX;
      const maxLines = rowH >= px(40) ? 2 : 1;
      const largest = Math.max(
        px(12),
        Math.min(px(21), Math.floor(rowH / (maxLines * 1.12 + 0.2))),
      );
      const texts = fitAll(d.amenities, POSTER_FONTS.medium, textW, largest, px(12), maxLines);
      const items = texts.map((t, i) => {
        const mid = Math.round(listTop + i * rowH + rowH / 2);
        const lineHeight = Math.round(t.fontSize * 1.12);
        return {
          bullet: { cx: x + px(22) + bulletD / 2, cy: mid, d: bulletD },
          text: {
            ...t,
            x: textX,
            top: Math.round(mid - (t.lines.length * lineHeight) / 2),
            lineHeight,
          },
        };
      });
      amenities = {
        x,
        y: top,
        w,
        h: Math.round(listTop + n * rowH + padBottom - top),
        title: { ...title, cx: x + w / 2, top: top + padTop, lineHeight: titleLine },
        items,
      };
    }
  }

  /* ---- the round seal, on the right under the facts */
  let seal = null;
  if (d.badge) {
    const r = px(84);
    const sealX = width - M - r - px(4);
    const sealY = Math.round(
      Math.max(topBottom + r, Math.min(topBottom + r + px(34), lowY - r - px(56))),
    );
    const text = fit(d.badge, POSTER_FONTS.heavy, Math.round(r * 1.3), px(26), px(13), 3);
    const lineHeight = Math.round(text.fontSize * 1.1);
    seal = {
      ...text,
      cx: sealX,
      cy: sealY,
      r,
      lineHeight,
      top: Math.round(sealY - (text.lines.length * lineHeight) / 2),
    };
  }

  return {
    width,
    height,
    scale: s,
    margin: M,
    crest,
    registration,
    headline,
    tagline,
    facts,
    veil: { solidTo: topBottom + px(10), fadeTo: topBottom + px(90) },
    amenities,
    seal,
    benefits,
    footer,
  };
}

/* ------------------------------------------------------------------ drawing */

/** Icons on a 24-unit grid (SVG path data), stroked in the accent colour. */
const ICONS = {
  house: 'M3 11 L12 3 L21 11 M5 9.5 V21 H19 V9.5 M10 21 V15 H14 V21',
  expand:
    'M3 9 V3 H9 M3 3 L9.5 9.5 M21 9 V3 H15 M21 3 L14.5 9.5 M3 15 V21 H9 M3 21 L9.5 14.5 M21 15 V21 H15 M21 21 L14.5 14.5',
  layers: 'M12 3 L21 8 L12 13 L3 8 Z M3 12 L12 17 L21 12 M3 16 L12 21 L21 16',
  star: 'M12 2.8 L14.7 8.9 L21.3 9.5 L16.3 13.9 L17.8 20.4 L12 17 L6.2 20.4 L7.7 13.9 L2.7 9.5 L9.3 8.9 Z',
  percent:
    'M21.5 12 A9.5 9.5 0 1 1 2.5 12 A9.5 9.5 0 1 1 21.5 12 Z M8 16 L16 8 M10.1 8.6 A1.6 1.6 0 1 1 6.9 8.6 A1.6 1.6 0 1 1 10.1 8.6 Z M17.1 15.4 A1.6 1.6 0 1 1 13.9 15.4 A1.6 1.6 0 1 1 17.1 15.4 Z',
  rupee:
    'M21.5 12 A9.5 9.5 0 1 1 2.5 12 A9.5 9.5 0 1 1 21.5 12 Z M8 7 H16 M8 10.5 H16 M8 7 H11 A3 3 0 0 1 11 13 H8 L14 18',
  shield:
    'M12 2.5 L20 5.5 V11.5 C20 16.5 16.5 19.8 12 21.5 C7.5 19.8 4 16.5 4 11.5 V5.5 Z M8.5 12 L11 14.5 L15.8 9.5',
  check: 'M21.5 12 A9.5 9.5 0 1 1 2.5 12 A9.5 9.5 0 1 1 21.5 12 Z M7.5 12.2 L10.5 15.2 L16.5 9',
  phone:
    'M8 2.5 H16 A2 2 0 0 1 18 4.5 V19.5 A2 2 0 0 1 16 21.5 H8 A2 2 0 0 1 6 19.5 V4.5 A2 2 0 0 1 8 2.5 Z M10.5 18.5 H13.5',
  pin: 'M12 22 C12 22 4.5 14.6 4.5 9.5 A7.5 7.5 0 0 1 19.5 9.5 C19.5 14.6 12 22 12 22 Z M14.8 9.5 A2.8 2.8 0 1 1 9.2 9.5 A2.8 2.8 0 1 1 14.8 9.5 Z',
  doc: 'M6 2.5 H14 L19 7.5 V21.5 H6 Z M14 2.5 V7.5 H19 M9 12 H16 M9 15.5 H16 M9 19 H13',
  tick: 'M7 12.5 L10.5 16 L17 9',
};

function drawIcon(ctx, kind, cx, cy, size, color, lineWidth = 1.8) {
  const unit = size / 24;
  ctx.save();
  ctx.translate(cx - 12 * unit, cy - 12 * unit);
  ctx.scale(unit, unit);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D(ICONS[kind] ?? ICONS.check));
  ctx.restore();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** `draw` with a soft drop shadow under what it fills. */
function withShadow(ctx, scale, draw) {
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.3)';
  ctx.shadowBlur = 22 * scale;
  ctx.shadowOffsetY = 6 * scale;
  draw();
  ctx.restore();
}

/** Writes `text` at (x, y) in `font`, with its letter spacing (one character at a time). */
function say(ctx, text, x, y, font, size, align = 'left') {
  ctx.font = fontOf(font, size);
  if (!font.spacing) {
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
    return;
  }
  const gap = font.spacing * size;
  const all = [...text];
  const widths = all.map((c) => ctx.measureText(c).width);
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, all.length - 1);
  let at = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  ctx.textAlign = 'left';
  all.forEach((c, i) => {
    ctx.fillText(c, at, y);
    at += widths[i] + gap;
  });
}

/** A left-to-right metallic gradient of `color` across `x0`…`x1`. */
function metal(ctx, color, x0, x1, darker = 0) {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, shade(color, -0.12 - darker));
  g.addColorStop(0.5, shade(color, 0.18 - darker));
  g.addColorStop(1, shade(color, -0.12 - darker));
  return g;
}

async function loadLogo(dataUrl) {
  try {
    return await bitmapOf(dataUrlToBlob(dataUrl));
  } catch {
    return null;
  }
}

/**
 * The poster as a JPEG Blob. `dark` is the main colour (crest and footer), `accent` the gold
 * of the borders, icons and seal; `photo` (a Blob) is the picture behind it; `logo` is the
 * brand kit's logo (a data URL), shown in the crest.
 */
export async function propertyPosterBlob({
  details,
  size = DESIGN_SIZES.square,
  dark = PROPERTY_DARK,
  accent = PROPERTY_ACCENT,
  photo = null,
  logo = '',
}) {
  const { width, height } = size;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const logoImage = logo ? await loadLogo(logo) : null;
  const measureAt = (text, px, font) => {
    ctx.font = fontOf(font, px);
    const w = ctx.measureText(text).width;
    return font.spacing ? w + font.spacing * px * Math.max(0, [...text].length - 1) : w;
  };
  const L = propertyLayout({ width, height, details, hasLogo: Boolean(logoImage), measureAt });
  const s = L.scale;
  const px = (n) => Math.round(n * s);
  const cream = '#FFFDF8';
  const onDark = textColorFor(dark);
  // Text on the light parts: the main colour when it is dark, else near-black.
  const ink = onDark === '#ffffff' ? dark : '#1f2937';
  const accentText = shade(accent, -0.3);

  /* background */
  if (photo) {
    drawCover(ctx, await bitmapOf(photo), width, height);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, cream);
    g.addColorStop(0.55, shade(accent, 0.72));
    g.addColorStop(1, shade(dark, 0.5));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }
  // A light veil behind the headline and facts, so they read on any photo.
  const veil = ctx.createLinearGradient(0, 0, 0, L.veil.fadeTo);
  veil.addColorStop(0, 'rgba(255, 253, 248, 0.94)');
  veil.addColorStop(L.veil.solidTo / L.veil.fadeTo, 'rgba(255, 253, 248, 0.82)');
  veil.addColorStop(1, 'rgba(255, 253, 248, 0)');
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, width, L.veil.fadeTo);

  /* headline, tagline and facts */
  ctx.textBaseline = 'top';
  for (const line of L.headline.lines) {
    ctx.font = fontOf(POSTER_FONTS.headline, L.headline.fontSize);
    const w = ctx.measureText(line.text).width;
    ctx.fillStyle = line.accent
      ? metal(ctx, accent, L.headline.cx - w / 2, L.headline.cx + w / 2, 0.3)
      : ink;
    say(
      ctx,
      line.text,
      L.headline.cx,
      line.top,
      POSTER_FONTS.headline,
      L.headline.fontSize,
      'center',
    );
  }
  if (L.tagline) {
    ctx.textBaseline = 'middle';
    ctx.fillStyle = accent;
    for (const rule of L.tagline.rules) ctx.fillRect(rule.x, L.tagline.cy - px(1), rule.w, px(2));
    ctx.fillStyle = ink;
    say(
      ctx,
      L.tagline.lines[0] ?? '',
      L.tagline.cx,
      L.tagline.cy,
      POSTER_FONTS.spaced,
      L.tagline.fontSize,
      'center',
    );
    ctx.textBaseline = 'top';
  }
  if (L.facts) {
    ctx.fillStyle = accent;
    for (const x of L.facts.separators) {
      ctx.fillRect(x - px(1), L.facts.top + px(6), px(2), L.facts.bottom - L.facts.top - px(10));
    }
    for (const fact of L.facts.items) {
      drawIcon(ctx, fact.icon.kind, fact.cx, fact.icon.cy, fact.icon.size, accentText);
      ctx.fillStyle = ink;
      if (fact.label.lines[0]) {
        say(
          ctx,
          fact.label.lines[0],
          fact.cx,
          fact.label.top,
          POSTER_FONTS.regular,
          fact.label.fontSize,
          'center',
        );
      }
      if (fact.value.lines[0]) {
        say(
          ctx,
          fact.value.lines[0],
          fact.cx,
          fact.value.top,
          POSTER_FONTS.heavy,
          fact.value.fontSize,
          'center',
        );
      }
    }
  }

  /* RERA registration box */
  if (L.registration) {
    const r = L.registration;
    withShadow(ctx, s, () => {
      roundRectPath(ctx, r.x, r.y, r.w, r.h, px(16));
      ctx.fillStyle = 'rgba(255, 253, 248, 0.97)';
      ctx.fill();
    });
    roundRectPath(ctx, r.x, r.y, r.w, r.h, px(16));
    ctx.strokeStyle = accent;
    ctx.lineWidth = px(3);
    ctx.stroke();
    drawIcon(ctx, 'doc', r.icon.cx, r.icon.cy, r.icon.size, accentText);
    ctx.fillStyle = ink;
    say(ctx, r.label.lines[0] ?? '', r.label.x, r.label.top, POSTER_FONTS.medium, r.label.fontSize);
    say(
      ctx,
      r.number.lines[0] ?? '',
      r.number.x,
      r.number.top,
      POSTER_FONTS.heavy,
      r.number.fontSize,
    );
  }

  /* crest */
  if (L.crest) {
    const c = L.crest;
    const shape = (inset) => {
      ctx.beginPath();
      ctx.moveTo(c.x + inset, 0);
      ctx.lineTo(c.x + c.w - inset, 0);
      ctx.lineTo(c.x + c.w - inset, c.bodyH - inset * 0.4);
      ctx.lineTo(c.cx, c.tip - inset * 1.4);
      ctx.lineTo(c.x + inset, c.bodyH - inset * 0.4);
      ctx.closePath();
    };
    withShadow(ctx, s, () => {
      shape(0);
      const g = ctx.createLinearGradient(0, 0, 0, c.tip);
      g.addColorStop(0, shade(dark, 0.1));
      g.addColorStop(1, shade(dark, -0.15));
      ctx.fillStyle = g;
      ctx.fill();
    });
    shape(px(9));
    ctx.strokeStyle = accent;
    ctx.lineWidth = px(3);
    ctx.stroke();
    if (c.logo && logoImage) {
      const { cx, cy, d } = c.logo;
      ctx.beginPath();
      ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = px(4);
      ctx.strokeStyle = accent;
      ctx.stroke();
      const box = d * 0.84;
      const scale = Math.min(box / logoImage.width, box / logoImage.height);
      const w = logoImage.width * scale;
      const h = logoImage.height * scale;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, d / 2 - px(3), 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(logoImage, cx - w / 2, cy - h / 2, w, h);
      ctx.restore();
    }
    if (c.name) {
      ctx.fillStyle = onDark;
      c.name.lines.forEach((line, i) =>
        say(
          ctx,
          line,
          c.cx,
          c.name.top + i * c.name.lineHeight,
          POSTER_FONTS.name,
          c.name.fontSize,
          'center',
        ),
      );
    }
    if (c.rule) {
      ctx.fillStyle = accent;
      ctx.fillRect(c.cx - c.rule.w / 2, c.rule.cy - px(1), c.rule.w, px(2));
      ctx.beginPath();
      ctx.moveTo(c.cx, c.rule.cy - px(6));
      ctx.lineTo(c.cx + px(6), c.rule.cy);
      ctx.lineTo(c.cx, c.rule.cy + px(6));
      ctx.lineTo(c.cx - px(6), c.rule.cy);
      ctx.closePath();
      ctx.fill();
    }
    if (c.tagline) {
      ctx.fillStyle = shade(accent, 0.2);
      c.tagline.lines.forEach((line, i) =>
        say(
          ctx,
          line,
          c.cx,
          c.tagline.top + i * c.tagline.lineHeight,
          POSTER_FONTS.caps,
          c.tagline.fontSize,
          'center',
        ),
      );
    }
  }

  /* amenities panel */
  if (L.amenities) {
    const a = L.amenities;
    withShadow(ctx, s, () => {
      roundRectPath(ctx, a.x, a.y, a.w, a.h, px(56));
      ctx.fillStyle = 'rgba(255, 253, 248, 0.95)';
      ctx.fill();
    });
    roundRectPath(ctx, a.x, a.y, a.w, a.h, px(56));
    ctx.strokeStyle = accent;
    ctx.lineWidth = px(3);
    ctx.stroke();
    ctx.fillStyle = metal(ctx, accent, a.x, a.x + a.w, 0.3);
    a.title.lines.forEach((line, i) =>
      say(
        ctx,
        line,
        a.title.cx,
        a.title.top + i * a.title.lineHeight,
        POSTER_FONTS.title,
        a.title.fontSize,
        'center',
      ),
    );
    for (const item of a.items) {
      ctx.beginPath();
      ctx.arc(item.bullet.cx, item.bullet.cy, item.bullet.d / 2, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      drawIcon(ctx, 'tick', item.bullet.cx, item.bullet.cy, item.bullet.d * 0.8, '#ffffff', 3);
      ctx.fillStyle = ink;
      item.text.lines.forEach((line, i) =>
        say(
          ctx,
          line,
          item.text.x,
          item.text.top + i * item.text.lineHeight,
          POSTER_FONTS.medium,
          item.text.fontSize,
        ),
      );
    }
  }

  /* seal */
  if (L.seal) {
    const { cx, cy, r } = L.seal;
    ctx.fillStyle = shade(accent, -0.35);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + side * r * 0.62, cy + r * 0.45);
      ctx.lineTo(cx + side * r * 0.12, cy + r * 0.62);
      ctx.lineTo(cx + side * r * 0.3, cy + r + px(50));
      ctx.lineTo(cx + side * r * 0.47, cy + r + px(32));
      ctx.lineTo(cx + side * r * 0.72, cy + r + px(44));
      ctx.closePath();
      ctx.fill();
    }
    withShadow(ctx, s, () => {
      ctx.beginPath();
      const points = 72;
      for (let i = 0; i <= points; i += 1) {
        const angle = (i / points) * Math.PI * 2;
        const radius = i % 2 ? r * 0.95 : r;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
      g.addColorStop(0, shade(accent, 0.25));
      g.addColorStop(1, shade(accent, -0.22));
      ctx.fillStyle = g;
      ctx.fill();
    });
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = px(3);
    ctx.stroke();
    const sealInk = textColorFor(shade(accent, -0.05));
    ctx.save();
    if (sealInk === '#ffffff') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      ctx.shadowBlur = 4 * s;
    }
    ctx.fillStyle = sealInk === '#ffffff' ? '#ffffff' : ink;
    L.seal.lines.forEach((line, i) =>
      say(
        ctx,
        line,
        cx,
        L.seal.top + i * L.seal.lineHeight,
        POSTER_FONTS.heavy,
        L.seal.fontSize,
        'center',
      ),
    );
    ctx.restore();
  }

  /* selling points band */
  if (L.benefits) {
    const b = L.benefits;
    withShadow(ctx, s, () => {
      roundRectPath(ctx, b.x, b.y, b.w, b.h, b.h / 2);
      ctx.fillStyle = 'rgba(255, 253, 248, 0.97)';
      ctx.fill();
    });
    roundRectPath(ctx, b.x, b.y, b.w, b.h, b.h / 2);
    ctx.strokeStyle = accent;
    ctx.lineWidth = px(3);
    ctx.stroke();
    ctx.fillStyle = accent;
    for (const x of b.separators) ctx.fillRect(x - px(1), b.y + px(20), px(2), b.h - px(40));
    for (const item of b.items) {
      drawIcon(ctx, item.icon.kind, item.icon.cx, item.icon.cy, item.icon.size, accentText);
      ctx.fillStyle = ink;
      item.text.lines.forEach((line, i) =>
        say(
          ctx,
          line,
          item.text.x,
          item.text.top + i * item.text.lineHeight,
          POSTER_FONTS.bold,
          item.text.fontSize,
        ),
      );
    }
  }

  /* footer */
  if (L.footer) {
    const f = L.footer;
    const g = ctx.createLinearGradient(0, f.y, 0, height);
    g.addColorStop(0, shade(dark, 0.08));
    g.addColorStop(1, shade(dark, -0.2));
    ctx.fillStyle = g;
    ctx.fillRect(0, f.y, width, f.h);
    ctx.fillStyle = metal(ctx, accent, 0, width);
    ctx.fillRect(0, f.y, width, px(5));
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.45;
    for (const sep of f.separators)
      ctx.fillRect(sep.x - px(1), sep.top, px(2), sep.bottom - sep.top);
    ctx.globalAlpha = 1;
    for (const col of f.columns) {
      if (col.key === 'marketedBy') {
        ctx.fillStyle = onDark;
        ctx.globalAlpha = 0.75;
        say(
          ctx,
          col.label.lines[0] ?? '',
          col.label.x,
          col.label.top,
          POSTER_FONTS.regular,
          col.label.fontSize,
        );
        ctx.globalAlpha = 1;
        col.name.lines.forEach((line, i) =>
          say(
            ctx,
            line,
            col.name.x,
            col.name.top + i * col.name.lineHeight,
            POSTER_FONTS.heavy,
            col.name.fontSize,
          ),
        );
      } else if (col.key === 'phone') {
        const p = col.pill;
        withShadow(ctx, s, () => {
          roundRectPath(ctx, p.x, p.y, p.w, p.h, p.h / 2);
          ctx.fillStyle = metal(ctx, accent, p.x, p.x + p.w);
          ctx.fill();
        });
        ctx.beginPath();
        ctx.arc(col.icon.cx, col.icon.cy, col.icon.d / 2, 0, Math.PI * 2);
        ctx.fillStyle = dark;
        ctx.fill();
        drawIcon(ctx, 'phone', col.icon.cx, col.icon.cy, col.icon.d * 0.62, accent, 2.2);
        ctx.fillStyle = textColorFor(accent) === '#ffffff' ? '#ffffff' : ink;
        ctx.textBaseline = 'middle';
        say(
          ctx,
          col.text.lines[0] ?? '',
          col.text.x,
          col.text.cy,
          POSTER_FONTS.heavy,
          col.text.fontSize,
        );
        ctx.textBaseline = 'top';
      } else {
        drawIcon(ctx, 'pin', col.icon.cx, col.icon.cy, col.icon.size, accent, 2.2);
        ctx.fillStyle = onDark;
        col.text.lines.forEach((line, i) =>
          say(
            ctx,
            line,
            col.text.x,
            col.text.top + i * col.text.lineHeight,
            POSTER_FONTS.regular,
            col.text.fontSize,
          ),
        );
      }
    }
    if (f.cta) {
      ctx.fillStyle = accent;
      for (const rule of f.cta.rules) ctx.fillRect(rule.x, f.cta.cy - px(1), rule.w, px(2));
      ctx.fillStyle = onDark;
      ctx.textBaseline = 'middle';
      say(
        ctx,
        f.cta.lines[0] ?? '',
        f.cta.cx,
        f.cta.cy,
        POSTER_FONTS.spaced,
        f.cta.fontSize,
        'center',
      );
      ctx.textBaseline = 'top';
    }
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (made) => (made ? resolve(made) : reject(new Error('The picture could not be made.'))),
      'image/jpeg',
      0.92,
    );
  });
}

/** The poster as a File, ready to upload like any photo. */
export async function propertyPosterFile(options) {
  const blob = await propertyPosterBlob(options);
  return new File([blob], PROPERTY_FILE_NAME, { type: 'image/jpeg' });
}
