import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canStamp,
  dataUrlToBlob,
  fetchImage,
  isStamped,
  stampLayout,
  stampedName,
} from './stamp.js';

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

describe('logo data links (never fetched: the live CSP blocks fetch of data: URLs)', () => {
  afterEach(() => vi.unstubAllGlobals());

  // The first bytes of a PNG file, as the brand kit stores a logo.
  const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff];
  const PNG_DATA_URL = `data:image/png;base64,${btoa(String.fromCharCode(...PNG_BYTES))}`;

  it('decodes a base64 logo to the exact bytes and type', async () => {
    const blob = dataUrlToBlob(PNG_DATA_URL);
    expect(blob.type).toBe('image/png');
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual(PNG_BYTES);
  });

  it('decodes a percent-encoded data link (an SVG logo)', async () => {
    const blob = dataUrlToBlob('data:image/svg+xml,%3Csvg%20xmlns%3D%22x%22%2F%3E');
    expect(blob.type).toBe('image/svg+xml');
    expect(await blob.text()).toBe('<svg xmlns="x"/>');
  });

  it('refuses anything that is not a data link', () => {
    expect(() => dataUrlToBlob('https://example.com/logo.png')).toThrow(/could not be read/);
    expect(() => dataUrlToBlob(undefined)).toThrow(/could not be read/);
  });

  it('reads a data link without fetch(), and still fetches stored files', async () => {
    // A plain stand-in answer: Node 22's Response cannot wrap jsdom's Blob.
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      blob: async () => new Blob(['x'], { type: 'image/jpeg' }),
    }));
    vi.stubGlobal('fetch', fetchSpy);
    const logo = await fetchImage(PNG_DATA_URL);
    expect([...new Uint8Array(await logo.arrayBuffer())]).toEqual(PNG_BYTES);
    expect(fetchSpy).not.toHaveBeenCalled();

    await fetchImage('/api/v1/storage/objects/a.jpg?expires=1&signature=s');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
