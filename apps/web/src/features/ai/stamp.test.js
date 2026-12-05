import { describe, expect, it } from 'vitest';
import { canStamp, isStamped, stampLayout, stampedName } from './stamp.js';

describe('logo and frame layout', () => {
  it('puts a medium logo in the chosen corner, inside a margin', () => {
    expect(
      stampLayout({
        width: 1000,
        height: 1000,
        logoWidth: 400,
        logoHeight: 200,
        position: 'bottom-right',
        size: 'medium',
        frame: false,
      }),
    ).toEqual({ border: 0, logo: { x: 770, y: 870, w: 200, h: 100 } });
    const topLeft = stampLayout({
      width: 1000,
      height: 1000,
      logoWidth: 400,
      logoHeight: 200,
      position: 'top-left',
      size: 'small',
      frame: true,
    });
    // The frame is 3% of the short side; the logo stays inside it.
    expect(topLeft.border).toBe(30);
    expect(topLeft.logo).toEqual({ x: 60, y: 60, w: 140, h: 70 });
  });

  it('keeps a tall logo from covering the picture', () => {
    const { logo } = stampLayout({
      width: 1000,
      height: 500,
      logoWidth: 100,
      logoHeight: 400,
      position: 'bottom-left',
      size: 'large',
      frame: false,
    });
    expect(logo.h).toBe(140);
    expect(logo.w).toBe(35);
  });

  it('draws only a frame when there is no logo', () => {
    expect(
      stampLayout({ width: 600, height: 400, position: 'top-right', size: 'medium', frame: true }),
    ).toEqual({ border: 12, logo: null });
  });

  it('knows what can be stamped and what already was', () => {
    expect(canStamp({ logo: 'data:image/png;base64,AA==' })).toBe(true);
    expect(canStamp({ frame: true, colors: ['#111111'] })).toBe(true);
    expect(canStamp({ frame: true, colors: [] })).toBe(false);
    expect(canStamp({})).toBe(false);
    expect(stampedName('photo.png')).toBe('photo-branded.jpg');
    expect(isStamped('photo-branded.jpg')).toBe(true);
    expect(isStamped('photo.jpg')).toBe(false);
  });
});
