import { describe, expect, it } from 'vitest';
import {
  coverRect,
  END_CARD_SECONDS,
  endCardLayout,
  FADE_SECONDS,
  frameAt,
  kenBurns,
  MP4_TYPES,
  pickVideoType,
  safeArea,
  VIDEO_SHAPES,
  videoBitrate,
  videoFileName,
  videoLayout,
  videoShapeById,
  videoTimeline,
} from './slideshow.js';

/** Every character as wide as 0.55 of the font size: enough to check fitting. */
const measureAt = (text, size) => text.length * size * 0.55;

describe('video type', () => {
  it('picks H.264 MP4 first, and nothing when the browser cannot record MP4', () => {
    expect(pickVideoType(() => true)).toBe(MP4_TYPES[0]);
    expect(pickVideoType((t) => t === 'video/mp4')).toBe('video/mp4');
    expect(pickVideoType((t) => t.startsWith('video/webm'))).toBeNull();
    expect(
      pickVideoType(() => {
        throw new Error('no MediaRecorder');
      }),
    ).toBeNull();
  });
});

describe('timeline', () => {
  const plan = videoTimeline({ count: 3, seconds: 3, endCard: true });

  it('adds up the photos and the closing card', () => {
    expect(plan).toMatchObject({ photosEnd: 9, total: 9 + END_CARD_SECONDS });
    expect(videoTimeline({ count: 4, seconds: 2, endCard: false }).total).toBe(8);
  });

  it('shows one photo, then cross-fades into the next', () => {
    expect(frameAt(1.5, plan).layers).toEqual([expect.objectContaining({ index: 0, alpha: 1 })]);
    const fading = frameAt(3 + FADE_SECONDS / 2, plan).layers;
    expect(fading.map((l) => l.index)).toEqual([0, 1]);
    expect(fading[1].alpha).toBeCloseTo(0.5);
    expect(frameAt(3 + FADE_SECONDS + 0.01, plan).layers.map((l) => l.index)).toEqual([1]);
    // The zoom keeps moving through the fade, then stops at its end.
    expect(fading[0].progress).toBeGreaterThan(frameAt(2.9, plan).layers[0].progress);
    expect(frameAt(8.99, plan).layers[0].progress).toBeLessThanOrEqual(1);
  });

  it('fades the headline in at the start and everything out under the closing card', () => {
    expect(frameAt(0, plan).intro).toBe(0);
    expect(frameAt(1, plan).intro).toBe(1);
    expect(frameAt(8, plan)).toMatchObject({ end: 0, overlay: 1 });
    const fading = frameAt(9 + FADE_SECONDS / 2, plan);
    expect(fading.end).toBeCloseTo(0.5);
    expect(fading.overlay).toBeCloseTo(0.5);
    expect(frameAt(11, plan)).toMatchObject({ end: 1, overlay: 0 });
    // Past the end: the last frame.
    expect(frameAt(99, plan)).toMatchObject({ end: 1 });
    expect(frameAt(-1, plan).layers[0].index).toBe(0);
  });

  it('fades each photo’s label in a moment after the photo', () => {
    expect(frameAt(3.1, plan).layers[1].label).toBe(0);
    expect(frameAt(4, plan).layers[0].label).toBe(1);
  });
});

describe('slow zoom', () => {
  it('never shows the edge of a photo', () => {
    for (let index = 0; index < 6; index += 1) {
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        const move = kenBurns(index, progress);
        const r = coverRect({
          width: 1080,
          height: 1350,
          imageWidth: 4000,
          imageHeight: 3000,
          ...move,
        });
        expect(r.x).toBeLessThanOrEqual(0);
        expect(r.y).toBeLessThanOrEqual(0);
        expect(r.x + r.w).toBeGreaterThanOrEqual(1080);
        expect(r.y + r.h).toBeGreaterThanOrEqual(1350);
      }
    }
    // In on one photo, out on the next.
    expect(kenBurns(0, 1).scale).toBeGreaterThan(kenBurns(0, 0).scale);
    expect(kenBurns(1, 1).scale).toBeLessThan(kenBurns(1, 0).scale);
  });
});

describe('layout', () => {
  const text = {
    headline: 'More than a home, a complete lifestyle',
    cta: 'Book your site visit today',
    contact: '+91 90000 00000 | Manpura, Kota',
  };

  it('keeps the text inside the part a Facebook feed shows, on every shape', () => {
    for (const shape of VIDEO_SHAPES) {
      const { width, height } = shape;
      const safe = safeArea(width, height);
      const spot = videoLayout({ width, height, text, measureAt, logo: { width: 2, height: 1 } });
      expect(spot.logo.y).toBeGreaterThanOrEqual(safe.top);
      expect(spot.headline.top).toBeGreaterThan(spot.logo.y + spot.logo.h);
      expect(spot.headline.lines).toEqual(['More than a home,', 'a complete lifestyle']);
      for (const line of spot.headline.lines) {
        expect(measureAt(line, spot.headline.fontSize)).toBeLessThanOrEqual(
          width - spot.margin * 2,
        );
      }
      expect(spot.cta.text).toBe('BOOK YOUR SITE VISIT TODAY');
      expect(spot.contact.y + spot.contact.fontSize).toBeLessThanOrEqual(safe.bottom);
      expect(spot.band.y + spot.band.h).toBe(height);
      expect(spot.label.y + spot.label.h).toBeLessThan(spot.band.y);
    }
    expect(safeArea(1080, 1920)).toEqual({ top: 285, bottom: 1635, height: 1350 });
    expect(safeArea(1080, 1080)).toEqual({ top: 0, bottom: 1080, height: 1080 });
  });

  it('has no band without a call to action or contact line, and shortens a long contact line', () => {
    const bare = videoLayout({ width: 1080, height: 1350, text: { headline: 'Hi' }, measureAt });
    expect(bare.band).toBeNull();
    expect(bare.logo).toBeNull();
    expect(bare.label.y + bare.label.h).toBeLessThan(1350);
    const long = videoLayout({
      width: 1080,
      height: 1080,
      text: { contact: 'Call '.repeat(40).trim() },
      measureAt,
    });
    expect(long.contact.text.endsWith('…')).toBe(true);
    expect(measureAt(long.contact.text, long.contact.fontSize)).toBeLessThanOrEqual(
      1080 - long.margin * 2,
    );
  });

  it('stacks the closing card in the middle', () => {
    const { width, height } = videoShapeById('tall');
    const card = endCardLayout({ width, height, text, measureAt, logo: { width: 1, height: 1 } });
    expect(card.items.map((i) => i.kind)).toEqual(['logo', 'headline', 'cta', 'contact']);
    const top = card.items[0].y;
    const last = card.items.at(-1);
    const middle = (top + last.y + last.h) / 2;
    expect(Math.abs(middle - height / 2)).toBeLessThanOrEqual(2);
    for (let i = 1; i < card.items.length; i += 1) {
      expect(card.items[i].y).toBeGreaterThan(card.items[i - 1].y + card.items[i - 1].h);
    }
    expect(endCardLayout({ width, height, text: {}, measureAt }).items).toEqual([]);
  });
});

describe('file', () => {
  it('uses a phone-camera bit rate and a dated name', () => {
    expect(videoBitrate({ width: 1080, height: 1350 })).toBe(6_561_000);
    expect(videoBitrate({ width: 1080, height: 1920 })).toBe(9_331_200);
    expect(videoBitrate({ width: 4000, height: 4000 })).toBe(10_000_000);
    expect(videoFileName(new Date('2026-12-11T10:00:00Z'))).toBe(
      'video-from-photos-2026-12-11.mp4',
    );
    expect(videoShapeById('nope').id).toBe('portrait');
  });
});
