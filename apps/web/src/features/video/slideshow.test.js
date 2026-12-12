import { describe, expect, it } from 'vitest';
import {
  closingRows,
  contactLine,
  coverRect,
  END_CARD_SECONDS,
  endCardLayout,
  FADE_SECONDS,
  frameAt,
  hasTitleCard,
  kenBurns,
  makeScene,
  MP4_TYPES,
  pickVideoType,
  PREVIEW_PARTS,
  previewTime,
  reraLine,
  safeArea,
  sameNumber,
  TITLE_CARD_SECONDS,
  titleCardLayout,
  titleMotion,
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
    expect(card.items.map((i) => i.kind)).toEqual(['logo', 'headline', 'cta', 'row']);
    const top = card.items[0].y;
    const last = card.items.at(-1);
    const middle = (top + last.y + last.h) / 2;
    expect(Math.abs(middle - height / 2)).toBeLessThanOrEqual(2);
    for (let i = 1; i < card.items.length; i += 1) {
      expect(card.items[i].y).toBeGreaterThan(card.items[i - 1].y + card.items[i - 1].h);
    }
    expect(endCardLayout({ width, height, text: {}, measureAt })).toEqual({
      items: [],
      rera: null,
    });
  });

  it('lists the call and WhatsApp numbers and the address, with the RERA number at the bottom', () => {
    for (const shape of VIDEO_SHAPES) {
      const { width, height } = shape;
      const card = endCardLayout({
        width,
        height,
        text: {
          headline: 'Royal Prime Villa',
          phone: '+91 90000 00000',
          whatsapp: '+91 91111 11111',
          address: 'Arjunpura Road, Manpura',
          rera: 'RAJ/P/2024/1234',
        },
        measureAt,
      });
      const rows = card.items.filter((i) => i.kind === 'row');
      expect(rows.map((r) => [r.label, r.value])).toEqual([
        ['Call', '+91 90000 00000'],
        ['WhatsApp', '+91 91111 11111'],
        ['', 'Arjunpura Road, Manpura'],
      ]);
      // The lines sit closer to each other than to the headline.
      expect(rows[1].y - (rows[0].y + rows[0].h)).toBeLessThan(
        rows[0].y - (card.items[0].y + card.items[0].h),
      );
      const safe = safeArea(width, height);
      expect(card.rera.text).toBe('RERA No. RAJ/P/2024/1234');
      expect(card.rera.y).toBeGreaterThan(rows.at(-1).y + rows.at(-1).h);
      expect(card.rera.y + card.rera.fontSize).toBeLessThanOrEqual(safe.bottom);
    }
  });
});

describe('contact details', () => {
  it('joins the phone and address for the band, unless one line is given', () => {
    expect(contactLine({ phone: ' +91 90000 00000 ', address: 'Manpura,  Kota' })).toBe(
      '+91 90000 00000 | Manpura, Kota',
    );
    expect(contactLine({ address: 'Kota' })).toBe('Kota');
    expect(contactLine({ contact: 'Call 9000', phone: '1' })).toBe('Call 9000');
    expect(contactLine({})).toBe('');
  });

  it('knows the same number written differently', () => {
    expect(sameNumber('+91 98290 12345', '098290-12345')).toBe(true);
    expect(sameNumber('+91 98290 12345', '+91 98290 12346')).toBe(false);
    expect(sameNumber('1234', '1234')).toBe(true);
    expect(sameNumber('1234', '01234')).toBe(false);
    expect(sameNumber('', '1234')).toBe(false);
  });

  it('shows one "Call or WhatsApp" line for the same number', () => {
    expect(closingRows({ phone: '+91 98290 12345', whatsapp: '9829012345' })).toEqual([
      { label: 'Call or WhatsApp', value: '+91 98290 12345' },
    ]);
    expect(closingRows({ whatsapp: '+91 98290 12345', address: 'Kota' })).toEqual([
      { label: 'WhatsApp', value: '+91 98290 12345' },
      { label: '', value: 'Kota' },
    ]);
    expect(closingRows({ contact: '+91 1 | Kota' })).toEqual([
      { label: '', value: '+91 1 | Kota' },
    ]);
    expect(closingRows({})).toEqual([]);
  });

  it('names the RERA number once', () => {
    expect(reraLine({ rera: 'RAJ/P/2024/1234' })).toBe('RERA No. RAJ/P/2024/1234');
    expect(reraLine({ rera: 'RERA: RAJ/P/2024/1234' })).toBe('RERA: RAJ/P/2024/1234');
    expect(reraLine({ rera: '  ' })).toBe('');
  });
});

describe('title card', () => {
  const plan = videoTimeline({ count: 3, seconds: 3, endCard: true, titleCard: true });

  it('comes first and moves the photos later', () => {
    expect(plan).toMatchObject({
      photosStart: TITLE_CARD_SECONDS,
      photosEnd: TITLE_CARD_SECONDS + 9,
      total: TITLE_CARD_SECONDS + 9 + END_CARD_SECONDS,
    });
    expect(videoTimeline({ count: 3, seconds: 3, endCard: false }).photosStart).toBe(0);
  });

  it('covers the first photo, then fades into it; the headline comes in after it', () => {
    const start = frameAt(1, plan);
    expect(start).toMatchObject({ title: 1, intro: 0 });
    expect(start.layers).toEqual([expect.objectContaining({ index: 0, progress: 0 })]);
    const fading = frameAt(TITLE_CARD_SECONDS + FADE_SECONDS / 2, plan);
    expect(fading.title).toBeCloseTo(0.5);
    expect(frameAt(TITLE_CARD_SECONDS + FADE_SECONDS, plan).title).toBe(0);
    // The band, the headline and the first label wait for the card to be gone.
    expect(fading).toMatchObject({ intro: 0, overlay: 0 });
    expect(frameAt(TITLE_CARD_SECONDS + FADE_SECONDS * 1.5, plan).overlay).toBeCloseTo(0.5);
    expect(frameAt(TITLE_CARD_SECONDS + FADE_SECONDS * 2, plan).overlay).toBe(1);
    expect(frameAt(TITLE_CARD_SECONDS + FADE_SECONDS, plan)).toMatchObject({ intro: 0 });
    expect(frameAt(TITLE_CARD_SECONDS + FADE_SECONDS, plan).layers[0].label).toBe(0);
    expect(frameAt(TITLE_CARD_SECONDS + FADE_SECONDS + 0.75, plan).intro).toBe(1);
    expect(frameAt(TITLE_CARD_SECONDS + FADE_SECONDS + 0.75, plan).layers[0].label).toBe(1);
    // The photos keep their own timing: the second starts 3 s after the first.
    expect(frameAt(TITLE_CARD_SECONDS + 3.1, plan).layers.map((l) => l.index)).toEqual([0, 1]);
    expect(frameAt(1, videoTimeline({ count: 2, seconds: 3 })).title).toBe(0);
  });

  it('is whole from its first frame, then drifts and shines once', () => {
    // Chrome can hold the first frame while the recording starts: it must not be empty.
    expect(titleMotion(0)).toEqual({ drift: 0, shine: 0 });
    const middle = titleMotion(1);
    expect(middle.shine).toBeGreaterThan(0);
    expect(middle.shine).toBeLessThan(1);
    expect(titleMotion(2).shine).toBe(1);
    expect(titleMotion(2).drift).toBeGreaterThan(middle.drift);
    expect(titleMotion(TITLE_CARD_SECONDS + FADE_SECONDS).drift).toBe(1);
    expect(titleMotion(60).drift).toBe(1);
  });

  it('stacks the logo, title, gold line and small line inside its frame', () => {
    for (const shape of VIDEO_SHAPES) {
      const { width, height } = shape;
      const safe = safeArea(width, height);
      const card = titleCardLayout({
        width,
        height,
        text: { title: 'Royal Prime Villa', subtitle: 'Premium villa township', rera: 'RAJ/P/1' },
        measureAt,
        logo: { width: 1, height: 1 },
      });
      expect(card.items.map((i) => i.kind)).toEqual(['logo', 'title', 'line', 'subtitle']);
      const title = card.items[1];
      expect(title.lines).toEqual(['Royal Prime Villa']);
      expect(title.w).toBe(Math.round(measureAt('Royal Prime Villa', title.fontSize)));
      expect(title.x).toBe(Math.round((width - title.w) / 2));
      expect(card.items[3].text).toBe('PREMIUM VILLA TOWNSHIP');
      for (let i = 1; i < card.items.length; i += 1) {
        expect(card.items[i].y).toBeGreaterThanOrEqual(card.items[i - 1].y + card.items[i - 1].h);
      }
      expect(card.frame.y).toBeGreaterThanOrEqual(safe.top);
      expect(card.frame.y + card.frame.h).toBeLessThanOrEqual(safe.bottom);
      expect(card.items[0].y).toBeGreaterThan(card.frame.y);
      expect(card.rera.y).toBeGreaterThan(card.items.at(-1).y + card.items.at(-1).h);
      expect(card.rera.y + card.rera.fontSize).toBeLessThan(card.frame.y + card.frame.h);
    }
  });

  it('breaks a long title into two lines, and has no gold line without a small line', () => {
    const card = titleCardLayout({
      width: 1080,
      height: 1080,
      text: { title: 'The Royal Prime Villa Township of Kota City' },
      measureAt,
    });
    expect(card.items.map((i) => i.kind)).toEqual(['title']);
    expect(card.items[0].lines).toHaveLength(2);
    for (const line of card.items[0].lines) {
      expect(measureAt(line, card.items[0].fontSize)).toBeLessThanOrEqual(1080 - 216);
    }
    expect(titleCardLayout({ width: 1080, height: 1080, text: {}, measureAt }).items).toEqual([]);
  });

  it('is left out when it would have nothing on it', () => {
    expect(hasTitleCard({}, null)).toBe(false);
    expect(hasTitleCard({ title: '  ' }, null)).toBe(false);
    expect(hasTitleCard({ subtitle: 'Kota' }, null)).toBe(true);
    expect(hasTitleCard({}, { width: 1, height: 1 })).toBe(true);
    const scene = (text, logo = null) =>
      makeScene({
        shape: 'tall',
        photos: [{}, {}],
        logo,
        text,
        kit: {},
        seconds: 3,
        endCard: true,
        titleCard: true,
      });
    expect(scene({}).plan.titleCard).toBe(false);
    expect(scene({ title: 'Royal Prime Villa' }).plan).toMatchObject({
      titleCard: true,
      total: TITLE_CARD_SECONDS + 6 + END_CARD_SECONDS,
    });
  });
});

describe('still preview', () => {
  it('shows the title card, the first photo or the closing card', () => {
    const plan = videoTimeline({ count: 2, seconds: 3, endCard: true, titleCard: true });
    expect(previewTime(plan, PREVIEW_PARTS.TITLE)).toBe(0);
    expect(frameAt(0, plan).title).toBe(1);
    expect(previewTime(plan, PREVIEW_PARTS.PHOTOS)).toBe(TITLE_CARD_SECONDS + 1.5);
    expect(previewTime(plan, PREVIEW_PARTS.END)).toBe(plan.total);
    expect(frameAt(previewTime(plan, PREVIEW_PARTS.END), plan).end).toBe(1);
    // A part the video does not have: the photos.
    const plain = videoTimeline({ count: 2, seconds: 3, endCard: false });
    expect(previewTime(plain, PREVIEW_PARTS.TITLE)).toBe(1.5);
    expect(previewTime(plain, PREVIEW_PARTS.END)).toBe(1.5);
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
