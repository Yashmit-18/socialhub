import { describe, expect, it } from 'vitest';
import { parseColor } from './colorCode.js';
import { clampOffset, clampZoom, frameSize, placement } from './logoCrop.js';

describe('typed colour codes', () => {
  it.each([
    ['#1a2b3c', '#1A2B3C'],
    ['1A2B3C', '#1A2B3C'],
    ['#abc', '#AABBCC'],
    [' rgb(26, 43, 60) ', '#1A2B3C'],
    ['RGB(255,255,255)', '#FFFFFF'],
  ])('reads %s as %s', (input, expected) => expect(parseColor(input)).toBe(expected));

  it.each(['', '#12', '#12345G', 'red', 'rgb(256, 0, 0)', '#1234567'])('refuses %s', (input) =>
    expect(parseColor(input)).toBeNull(),
  );
});

describe('logo crop geometry', () => {
  it('sizes the frame by shape within the bounds', () => {
    expect(frameSize({ shape: 'square', width: 800, height: 200 })).toEqual({
      width: 260,
      height: 260,
    });
    expect(frameSize({ shape: 'wide', width: 100, height: 100 })).toEqual({
      width: 320,
      height: 160,
    });
    expect(frameSize({ shape: 'original', width: 800, height: 200 })).toEqual({
      width: 320,
      height: 80,
    });
  });

  it('fits the whole picture at zoom 1 and moves it with the offset', () => {
    const frame = { width: 200, height: 200 };
    expect(placement({ frame, width: 400, height: 200, zoom: 1, offset: { x: 0, y: 0 } })).toEqual({
      x: 0,
      y: 50,
      w: 200,
      h: 100,
    });
    expect(
      placement({ frame, width: 400, height: 200, zoom: 2, offset: { x: 30, y: -10 } }),
    ).toEqual({ x: -70, y: -10, w: 400, h: 200 });
  });

  it('never lets the picture leave the frame entirely', () => {
    const frame = { width: 200, height: 200 };
    const geometry = { frame, width: 200, height: 200, zoom: 1 };
    expect(clampOffset({ ...geometry, offset: { x: 5000, y: -5000 } })).toEqual({
      x: 176,
      y: -176,
    });
    expect(clampOffset({ ...geometry, offset: { x: 10, y: 10 } })).toEqual({ x: 10, y: 10 });
    expect(clampZoom(100)).toBe(6);
    expect(clampZoom(0)).toBe(0.2);
  });
});
