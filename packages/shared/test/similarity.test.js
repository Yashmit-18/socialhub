import { describe, expect, it } from 'vitest';
import {
  captionSimilarity,
  captionWords,
  isRepeatedCaption,
  similarPostsSchema,
} from '../src/index.js';

describe('repeated captions', () => {
  it('compares words only', () => {
    expect(captionWords('Fresh BREAD! 🥖 https://x.test/a #bakery Come by.')).toEqual([
      'fresh',
      'bread',
      'come',
      'by',
    ]);
    expect(
      captionSimilarity(
        'Fresh bread every morning, come by!',
        'fresh bread every morning come by 🥖',
      ),
    ).toBe(1);
  });

  it('finds near repeats but not posts that only share a few words', () => {
    const a = 'Our new sourdough is back this weekend, baked fresh every morning. Come early!';
    const b =
      'Our new sourdough is back this weekend, baked fresh every morning. Come early before it sells out!';
    const c = 'Meet Priya, our baker: she starts at 4 every morning so your bread is fresh.';
    expect(isRepeatedCaption(a, b)).toBe(true);
    expect(isRepeatedCaption(a, c)).toBe(false);
    expect(captionSimilarity(a, c)).toBeLessThan(0.2);
  });

  it('treats short captions as repeats only when they are the same', () => {
    expect(captionSimilarity('Good morning!', 'good morning')).toBe(1);
    expect(captionSimilarity('Good morning!', 'Good morning, Pune')).toBe(0);
    expect(captionSimilarity('', 'anything')).toBe(0);
  });

  it('checks the request', () => {
    expect(similarPostsSchema.safeParse({ captions: [] }).success).toBe(false);
    expect(similarPostsSchema.safeParse({ captions: ['a'], extra: 1 }).success).toBe(false);
    expect(similarPostsSchema.parse({ captions: ['a'] })).toEqual({ captions: ['a'] });
  });
});
