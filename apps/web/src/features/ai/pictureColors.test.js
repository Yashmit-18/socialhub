import { describe, expect, it } from 'vitest';
import { dominantColors } from './pictureColors.js';

/** RGBA pixel data: `count` pixels of each [r, g, b, a?]. */
function pixels(...runs) {
  const data = [];
  for (const [count, [r, g, b, a = 255]] of runs) {
    for (let i = 0; i < count; i += 1) data.push(r, g, b, a);
  }
  return new Uint8ClampedArray(data);
}

describe('dominantColors', () => {
  it('puts a lively brand colour ahead of a larger white background', () => {
    const data = pixels([500, [255, 255, 255]], [300, [200, 16, 46]], [100, [20, 20, 20]]);
    expect(dominantColors(data)).toEqual(['#C8102E', '#FFFFFF', '#141414']);
  });

  it('counts close shades as one colour and leaves out transparent pixels', () => {
    const data = pixels(
      [200, [34, 99, 215]],
      [200, [40, 104, 220]],
      [900, [255, 0, 0, 0]],
      [50, [250, 250, 250]],
    );
    const colors = dominantColors(data);
    expect(colors).toHaveLength(2);
    expect(colors[0]).toMatch(/^#2[2-8]6[3-8]D[7-C]$/);
    expect(colors[1]).toBe('#FAFAFA');
  });

  it('leaves out colours covering less than 1% of the picture', () => {
    const data = pixels([995, [255, 255, 255]], [5, [200, 16, 46]]);
    expect(dominantColors(data)).toEqual(['#FFFFFF']);
  });

  it('gives at most the number asked for, and nothing for an empty picture', () => {
    const data = pixels(
      [10, [255, 0, 0]],
      [10, [0, 255, 0]],
      [10, [0, 0, 255]],
      [10, [255, 255, 0]],
    );
    expect(dominantColors(data, 2)).toHaveLength(2);
    expect(dominantColors(new Uint8ClampedArray())).toEqual([]);
  });
});
