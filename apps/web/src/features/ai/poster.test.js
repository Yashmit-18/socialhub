// The poster layout, colours and caption fallback (pure: the drawing itself is checked in a real
// browser, as jsdom has no canvas).
import { describe, expect, it } from 'vitest';
import {
  POSTER_DEFAULT_COLOR,
  clipWords,
  cleanPosterText,
  hasPosterText,
  posterColors,
  posterLayout,
  posterName,
  posterTextFromCaption,
} from './poster.js';

/** About Inter's width: 0.55 of the font size per character. */
const measureAt = (s, px) => [...s].length * px * 0.55;
const FULL = {
  headline: 'Fresh cakes every day',
  subline: 'Baked this morning in our kitchen',
  badge: 'New',
  cta: 'Order now',
};
const layout = (options) =>
  posterLayout({ width: 1000, height: 1000, style: 'bold', text: FULL, measureAt, ...options });
const bottomOf = (block) => block.top + block.lines.length * block.lineHeight;

describe('poster text', () => {
  it('is cut at a space, on one line and within its limits', () => {
    expect(clipWords('Fresh cakes every day', 12)).toBe('Fresh cakes');
    expect(clipWords('Supercalifragilistic', 5)).toBe('Super');
    expect(clipWords('  Short  ', 40)).toBe('Short');
    expect(
      cleanPosterText({ headline: 'Fresh\n  cakes', subline: null, badge: 'NEW', cta: 7 }),
    ).toEqual({ headline: 'Fresh cakes', subline: '', badge: 'NEW', cta: '7' });
    expect(hasPosterText({ headline: '  ' })).toBe(false);
    expect(hasPosterText({ headline: 'Hi there' })).toBe(true);
    expect(posterName('ai-image.png')).toBe('ai-image-poster.jpg');
  });

  it('is made from the caption’s first sentence when the AI wrote none', () => {
    expect(posterTextFromCaption('Fresh bread today. Come early! 🥖')).toEqual({
      headline: 'Fresh bread today',
      subline: '',
      badge: '',
      cta: '',
    });
    // Too long: split at the colon, the rest becomes the second line.
    expect(
      posterTextFromCaption('Weekend treat: our cinnamon rolls are back! 🥐\n\n#weekend #bakery'),
    ).toMatchObject({ headline: 'Weekend treat', subline: 'our cinnamon rolls are back!' });
    expect(
      posterTextFromCaption(
        'Our bakery opens early every single morning so you can grab warm bread',
      ).headline,
    ).toBe('Our bakery opens early every single');
    expect(posterTextFromCaption('#bread https://example.test/x').headline).toBe('');
    expect(posterTextFromCaption('').headline).toBe('');
  });
});

describe('poster colours', () => {
  it('keep the text readable on every style', () => {
    expect(posterColors({}, 'bold')).toMatchObject({
      ink: '#ffffff',
      bar: POSTER_DEFAULT_COLOR,
      ctaFill: POSTER_DEFAULT_COLOR,
      ctaInk: '#111827',
      badgeFill: '#ffffff',
    });
    expect(posterColors({ colors: ['#1e3a8a', '#fbbf24'] }, 'panel')).toMatchObject({
      panel: '#1e3a8a',
      stripe: '#fbbf24',
      ink: '#ffffff',
      ctaFill: '#ffffff',
      ctaInk: '#1e3a8a',
    });
    // A light brand colour is darkened for a headline on a white card.
    const card = posterColors({ colors: ['#fde68a'] }, 'card');
    expect(card.panel).toBe('#ffffff');
    expect(card.ink).not.toBe('#fde68a');
    expect(card.ctaInk).toBe('#111827');
    expect(posterColors({ colors: ['not-a-colour'] }, 'bold').bar).toBe(POSTER_DEFAULT_COLOR);
  });
});

describe('poster layout', () => {
  it('bold: big capital letters stacked from the bottom, over a dark fade', () => {
    const spot = layout();
    expect(spot.align).toBe('left');
    expect(spot.textX).toBe(60);
    expect(spot.headline.lines.join(' ')).toBe('FRESH CAKES EVERY DAY');
    expect(spot.cta.y + spot.cta.h).toBe(940);
    expect(spot.cta.text).toBe('Order now  →');
    expect(bottomOf(spot.subline)).toBeLessThan(spot.cta.y);
    expect(bottomOf(spot.headline)).toBeLessThanOrEqual(spot.subline.top);
    expect(spot.bar.y + spot.bar.h).toBeLessThan(spot.headline.top);
    expect(spot.veilTop).toBeLessThan(spot.bar.y);
    expect(spot.box).toBeNull();
    // The label sits in the top-left corner, in capitals.
    expect(spot.badge).toMatchObject({ text: 'NEW', x: 60, y: 60 });
    // Nothing runs past the edges.
    for (const block of [spot.headline, spot.subline]) {
      for (const line of block.lines) {
        expect(measureAt(line, block.fontSize)).toBeLessThanOrEqual(spot.maxWidth);
      }
    }
    expect(spot.cta.x + spot.cta.w).toBeLessThanOrEqual(940);
  });

  it('puts the label opposite the logo, and inside the frame', () => {
    const left = layout({ logo: { x: 40, y: 40, w: 200, h: 100 } });
    expect(left.badge.x + left.badge.w).toBe(940);
    const right = layout({ logo: { x: 760, y: 40, w: 200, h: 100 } });
    expect(right.badge.x).toBe(60);
    const framed = layout({ border: 30 });
    expect(framed.textX).toBe(90);
    expect(framed.cta.y + framed.cta.h).toBe(910);
  });

  it('colour band: a full-width band at the bottom behind the text', () => {
    const spot = layout({ style: 'panel' });
    expect(spot.box.x).toBe(0);
    expect(spot.box.w).toBe(1000);
    expect(spot.box.y + spot.box.h).toBe(1000);
    expect(spot.box.y).toBeLessThan(spot.headline.top);
    expect(spot.stripe).toBeGreaterThan(0);
    expect(spot.headline.lines.join(' ')).toBe('Fresh cakes every day');
    expect(spot.veilTop).toBeNull();
  });

  it('card: centred text on a card inside the margins', () => {
    const spot = layout({ style: 'card' });
    expect(spot.align).toBe('center');
    expect(spot.textX).toBe(500);
    expect(spot.box.x).toBe(60);
    expect(spot.box.w).toBe(880);
    expect(spot.box.y + spot.box.h).toBe(940);
    expect(spot.cta.x + spot.cta.w / 2).toBeCloseTo(500, 0);
    expect(spot.radius).toBeGreaterThan(0);
  });

  it('leaves out what has no text, and fits a long headline in two lines', () => {
    const spot = layout({
      text: {
        headline: 'The very best fresh cakes in all of Kota',
        subline: '',
        badge: '',
        cta: '',
      },
    });
    expect(spot.badge).toBeNull();
    expect(spot.cta).toBeNull();
    expect(spot.subline.lines).toEqual([]);
    expect(spot.headline.lines.length).toBeLessThanOrEqual(2);
    expect(bottomOf(spot.headline)).toBe(940);
  });
});
