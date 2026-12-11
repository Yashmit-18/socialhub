// The poster layout, colours and caption fallback (pure: the drawing itself is checked in a real
// browser, as jsdom has no canvas).
import { describe, expect, it } from 'vitest';
import { AI_POSTER_STYLES } from '@socialhub/shared';
import {
  POSTER_DEFAULT_COLOR,
  POSTER_STYLES,
  balancedLines,
  luxuryColors,
  luxuryLayout,
  posterDetails,
  rememberPosterStyle,
  rememberedPosterStyle,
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
      posterTextFromCaption(
        'Weekend treat: our famous cinnamon rolls are back in the shop! 🥐\n\n#weekend #bakery',
      ),
    ).toMatchObject({
      headline: 'Weekend treat',
      subline: 'our famous cinnamon rolls are back in the shop!',
    });
    // Short enough: the whole sentence is the headline.
    expect(posterTextFromCaption('Weekend treat: our cinnamon rolls are back! 🥐').headline).toBe(
      'Weekend treat: our cinnamon rolls are back!',
    );
    expect(
      posterTextFromCaption(
        'Our bakery opens early every single morning so you can grab warm bread',
      ).headline,
    ).toBe('Our bakery opens early every single morning so you');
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

describe('luxury look', () => {
  const luxury = (options) =>
    luxuryLayout({
      width: 1000,
      height: 1000,
      text: {
        headline: 'Don’t just ask Kitne ki hai?',
        subline: 'Premium 3 BHK villas near Tulsi Resort',
        badge: 'Booking open',
        cta: 'Book your site visit today',
      },
      measureAt,
      details: { registration: 'RAJ/P/2026/5141', contact: '+91 95495 68999 | Manpura, Kota' },
      logo: { x: 55, y: 55, w: 180, h: 120 },
      ...options,
    });

  it('matches the looks the server knows', () => {
    expect(POSTER_STYLES.map((s) => s.id)).toEqual([...AI_POSTER_STYLES]);
  });

  it('splits the headline into two balanced lines, after a comma when it can', () => {
    expect(balancedLines('Don’t just ask Kitne ki hai?')).toEqual([
      'Don’t just ask',
      'Kitne ki hai?',
    ]);
    expect(balancedLines('More Than a Home, It’s a Complete Lifestyle')).toEqual([
      'More Than a Home,',
      'It’s a Complete Lifestyle',
    ]);
    expect(balancedLines('Lifestyle')).toEqual(['Lifestyle']);
    expect(balancedLines('')).toEqual([]);
  });

  it('puts the registration top right, the text under the logo and a band at the bottom', () => {
    const spot = luxury();
    expect(spot.registration.x + spot.registration.w).toBe(945);
    expect(spot.registration.y).toBe(55);
    expect(spot.registration.number.text).toBe('RAJ/P/2026/5141');
    // Under the logo: the label, the two-line headline, the swoosh and the second line.
    expect(spot.badge.y).toBeGreaterThan(175);
    expect(spot.headline.top).toBeGreaterThan(spot.badge.y + spot.badge.h);
    expect(spot.headline.lines).toEqual(['Don’t just ask', 'Kitne ki hai?']);
    const headBottom = spot.headline.top + 2 * spot.headline.lineHeight;
    expect(spot.swoosh.y).toBeGreaterThanOrEqual(headBottom);
    expect(spot.subline.top).toBeGreaterThan(spot.swoosh.y + spot.swoosh.h);
    expect(spot.veilBottom).toBeGreaterThan(spot.subline.top);
    // The band: full width at the very bottom, the call to action centred in capitals.
    expect(spot.band.y + spot.band.h).toBe(1000);
    expect(spot.cta.text).toBe('BOOK YOUR SITE VISIT TODAY');
    expect(Math.abs(spot.cta.x + spot.cta.w / 2 - 500)).toBeLessThanOrEqual(1);
    expect(spot.contact.y).toBeGreaterThan(spot.cta.y + spot.cta.h);
    expect(spot.contact.text).toBe('+91 95495 68999 | Manpura, Kota');
    const subBottom = spot.subline.top + spot.subline.lines.length * spot.subline.lineHeight;
    expect(subBottom).toBeLessThan(spot.band.y);
  });

  it('leaves out what is not there, and fits a wide picture', () => {
    const plain = luxury({ details: null, logo: null, text: { headline: 'Lifestyle' } });
    expect(plain.registration).toBeNull();
    expect(plain.badge).toBeNull();
    expect(plain.band).toBeNull();
    expect(plain.headline.lines).toEqual(['Lifestyle']);
    expect(plain.headline.top).toBe(55 + Math.round(1000 * 0.035));

    const wide = luxury({ width: 1024, height: 576, logo: { x: 32, y: 32, w: 140, h: 90 } });
    const subBottom = wide.subline.top + wide.subline.lines.length * wide.subline.lineHeight;
    expect(subBottom).toBeLessThan(wide.band.y);
    expect(wide.band.y + wide.band.h).toBe(576);
  });

  it('uses the darkest brand colour for the band, or a deep brown', () => {
    expect(luxuryColors({ colors: ['#f5e6d3', '#0b3d2e', '#c8102e'] }).band).toBe('#0b3d2e');
    expect(luxuryColors({ colors: ['#f5e6d3'] }).band).toBe('#3a2414');
    expect(luxuryColors(null).band).toBe('#3a2414');
  });

  it('shows the saved Property poster details, the address otherwise from the brand kit', () => {
    expect(
      posterDetails({
        propertyPoster: {
          registration: ' RAJ/P/2026/5141 ',
          phone: '+91 95495 68999',
          address: '',
        },
        brandKit: { location: 'Manpura,  Kota' },
      }),
    ).toEqual({ registration: 'RAJ/P/2026/5141', contact: '+91 95495 68999 | Manpura, Kota' });
    expect(posterDetails({ brandKit: {} })).toEqual({ registration: '', contact: '' });
    expect(posterDetails(undefined)).toEqual({ registration: '', contact: '' });
    // No poster phone number: the WhatsApp number.
    expect(
      posterDetails({
        propertyPoster: { phone: '' },
        whatsapp: { number: '+91 98290 12345' },
        brandKit: { location: 'Kota' },
      }),
    ).toEqual({ registration: '', contact: '+91 98290 12345 | Kota' });
    expect(
      posterDetails({ propertyPoster: { phone: '+91 1' }, whatsapp: { number: '+91 2' } }).contact,
    ).toBe('+91 1');
  });

  it('remembers the chosen look per workspace', () => {
    expect(rememberedPosterStyle('w1')).toBe('bold');
    rememberPosterStyle('w1', 'luxury');
    expect(rememberedPosterStyle('w1')).toBe('luxury');
    expect(rememberedPosterStyle('w2')).toBe('bold');
    localStorage.setItem('socialhub:posterStyle:w3', 'neon');
    expect(rememberedPosterStyle('w3')).toBe('bold');
  });
});
