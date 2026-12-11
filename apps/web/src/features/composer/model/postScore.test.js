import { describe, expect, it } from 'vitest';
import { SCORE_STATUS, scoreLabel, scorePost, searchTerms } from './postScore.js';

const photo = (altText = '') => ({ id: 'm1', kind: 'IMAGE', altText });
const video = { id: 'v1', kind: 'VIDEO', altText: '' };
const KIT = { keywords: 'pizza in Kota, cafe in Talwandi', location: 'Talwandi, Kota' };
const statusOf = (result, id) => result.checks.find((c) => c.id === id).status;
const tipOf = (result, id) => result.checks.find((c) => c.id === id).tip;

const GREAT =
  'Wood-fired pizza night in Kota! 🍕\n\nFresh dough, real cheese and a warm oven every evening.\n\nCall 98290 12345 to book your table.';

describe('scorePost', () => {
  it('gives nothing to score for an empty post', () => {
    expect(scorePost({})).toEqual({ score: null, label: null, checks: [] });
  });

  it('scores a well-made post 100', () => {
    const result = scorePost({
      caption: GREAT,
      hashtags: ['KotaFood', 'Pizza'],
      media: [photo('A pizza on a wooden table')],
      brandKit: KIT,
    });
    expect(result.score).toBe(100);
    expect(result.label).toBe('Great');
    expect(result.checks.every((c) => c.status === SCORE_STATUS.GOOD && c.tip === null)).toBe(true);
    expect(result.checks.reduce((sum, c) => sum + c.weight, 0)).toBe(100);
  });

  it('points out each thing to fix, with the field to go to', () => {
    const result = scorePost({
      caption: `${'A very long opening line that goes on and on about our wonderful food and our friendly staff '.repeat(2)}\nLIKE AND SHARE this post!`,
      hashtags: Array.from({ length: 12 }, (_, i) => `tag${i}`),
      brandKit: KIT,
    });
    expect(statusOf(result, 'opening')).toBe(SCORE_STATUS.FIX);
    expect(tipOf(result, 'opening')).toMatch(/^Your first line is \d+ characters/);
    expect(statusOf(result, 'search')).toBe(SCORE_STATUS.FIX);
    expect(tipOf(result, 'search')).toContain('“pizza in Kota” or “cafe in Talwandi”');
    expect(statusOf(result, 'media')).toBe(SCORE_STATUS.FIX);
    expect(result.checks.find((c) => c.id === 'media').field).toBe('media');
    expect(statusOf(result, 'action')).toBe(SCORE_STATUS.FIX);
    expect(statusOf(result, 'bait')).toBe(SCORE_STATUS.FIX);
    expect(tipOf(result, 'bait')).toContain('“LIKE AND SHARE”');
    expect(statusOf(result, 'hashtags')).toBe(SCORE_STATUS.FIX);
    expect(tipOf(result, 'hashtags')).toContain('12 hashtags is a lot');
    expect(result.score).toBeLessThan(40);
    expect(result.label).toBe('Weak');
  });

  it('finds search words in any order, and places by each part', () => {
    const kit = { keywords: 'best pizza in Kota' };
    const inTop = scorePost({ caption: 'Kota, try our pizza tonight!', brandKit: kit });
    expect(statusOf(inTop, 'search')).toBe(SCORE_STATUS.GOOD);

    const place = scorePost({ caption: 'Fresh samosas in Talwandi today', brandKit: KIT });
    expect(statusOf(place, 'search')).toBe(SCORE_STATUS.GOOD);

    const late = scorePost({
      caption: `${'Our ovens are hot and our dough is fresh every single morning. '.repeat(3)}\nSee you in Kota!`,
      brandKit: KIT,
    });
    expect(statusOf(late, 'search')).toBe(SCORE_STATUS.OK);
    expect(tipOf(late, 'search')).toMatch(/^Move a search word/);

    // A word inside another word does not count ("Kotagiri" is not "Kota").
    const inside = scorePost({ caption: 'Hello from Kotagiri', brandKit: { location: 'Kota' } });
    expect(statusOf(inside, 'search')).toBe(SCORE_STATUS.FIX);

    // The post's own keywords count too.
    const own = scorePost({
      caption: 'Birthday cakes made to order',
      keywords: ['birthday cakes'],
    });
    expect(statusOf(own, 'search')).toBe(SCORE_STATUS.GOOD);
  });

  it('asks for search words in the brand kit when there are none', () => {
    const result = scorePost({ caption: GREAT, media: [photo('x')] });
    expect(statusOf(result, 'search')).toBe(SCORE_STATUS.OK);
    expect(tipOf(result, 'search')).toContain('Brand kit › Be found in search');
  });

  it('counts a phone number, a link or Hindi in Latin letters as a next step', () => {
    for (const caption of [
      'New menu is here. 0744 2345678',
      'New menu: https://example.com/menu',
      'Naya menu aa gaya hai, aaj hi aaiye!',
      'Order karein abhi',
    ]) {
      expect(statusOf(scorePost({ caption }), 'action')).toBe(SCORE_STATUS.GOOD);
    }
    expect(statusOf(scorePost({ caption: 'Welcome to our new shop' }), 'action')).toBe(
      SCORE_STATUS.FIX,
    );
  });

  it('checks hashtags written in the caption too, with Instagram limits for Instagram only', () => {
    const inline = scorePost({ caption: 'Pizza time #Kota #Pizza #Food #Dinner #Night #Friday' });
    expect(statusOf(inline, 'hashtags')).toBe(SCORE_STATUS.OK);
    const tags = Array.from({ length: 10 }, (_, i) => `t${i}`);
    expect(statusOf(scorePost({ caption: 'x', hashtags: tags }), 'hashtags')).toBe(SCORE_STATUS.OK);
    expect(
      statusOf(
        scorePost({ caption: 'x', hashtags: tags, platforms: ['INSTAGRAM_ACCOUNT'] }),
        'hashtags',
      ),
    ).toBe(SCORE_STATUS.GOOD);
    const none = scorePost({ caption: 'x' });
    expect(tipOf(none, 'hashtags')).toContain('two or three specific hashtags');
  });

  it('checks length, readability, emojis and photo descriptions', () => {
    expect(statusOf(scorePost({ caption: 'Open today' }), 'length')).toBe(SCORE_STATUS.FIX);
    const wall = scorePost({ caption: 'We bake every day. '.repeat(20) });
    expect(statusOf(wall, 'readable')).toBe(SCORE_STATUS.OK);
    expect(tipOf(wall, 'readable')).toContain('short paragraphs');
    const shout = scorePost({ caption: 'BIGGEST SALE OF THE YEAR STARTS TODAY AT OUR SHOP' });
    expect(tipOf(shout, 'readable')).toContain('capital letters');
    expect(statusOf(scorePost({ caption: '🍕🍕🍕🍕🍕🍕🍕🍕🍕 pizza' }), 'emojis')).toBe(
      SCORE_STATUS.OK,
    );
    expect(statusOf(scorePost({ caption: 'x', media: [photo(), video] }), 'altText')).toBe(
      SCORE_STATUS.OK,
    );
    expect(statusOf(scorePost({ caption: 'x', media: [photo('A cake'), video] }), 'altText')).toBe(
      SCORE_STATUS.GOOD,
    );
  });

  it('scores a post with only a photo', () => {
    const result = scorePost({ media: [photo()] });
    expect(result.score).not.toBeNull();
    expect(statusOf(result, 'opening')).toBe(SCORE_STATUS.FIX);
  });
});

describe('searchTerms and scoreLabel', () => {
  it('reads keywords, place parts and post keywords once each', () => {
    expect(
      searchTerms({
        brandKit: { keywords: 'pizza in Kota; Cafe ,', location: 'Talwandi, Kota' },
        keywords: ['cafe', 'Family dinner'],
      }),
    ).toEqual({
      keywords: ['pizza in Kota', 'Cafe', 'Family dinner'],
      places: ['Talwandi', 'Kota'],
    });
  });

  it('names each band', () => {
    expect([100, 80, 79, 60, 59, 40, 39, 0].map(scoreLabel)).toEqual([
      'Great',
      'Great',
      'Good',
      'Good',
      'Needs work',
      'Needs work',
      'Weak',
      'Weak',
    ]);
  });
});
