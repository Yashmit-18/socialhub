/**
 * "Add my logo and frame": stamps the brand kit's logo (and an optional frame in the first brand
 * colour) onto a picture, in the browser. The result is a new JPEG the composer uploads like any
 * photo, so the stamped file is exactly what gets posted.
 */
import { BRAND_LOGO_SIZES } from '@socialhub/shared';
import { resolveApiLink } from '../../lib/api.js';

/** Whether the brand kit has anything to stamp. */
export const canStamp = (kit) => Boolean(kit?.logo || (kit?.frame && kit?.colors?.length));

/** Files already stamped are not stamped twice. */
export const isStamped = (fileName = '') => /-branded\.[a-z0-9]+$/i.test(fileName);
export const stampedName = (fileName = 'image') =>
  `${String(fileName).replace(/\.[^.]+$/, '') || 'image'}-branded.jpg`;

/**
 * Where everything goes on a `width` × `height` image: the frame's thickness (0 without one)
 * and the logo's box (null without one), kept inside the frame with a margin.
 */
export function stampLayout({ width, height, logoWidth, logoHeight, position, size, frame }) {
  const short = Math.min(width, height);
  const border = frame ? Math.max(4, Math.round(short * 0.03)) : 0;
  if (!logoWidth || !logoHeight) return { border, logo: null };
  const share = BRAND_LOGO_SIZES[size] ?? BRAND_LOGO_SIZES.medium;
  let w = Math.round(width * share);
  let h = Math.round((w * logoHeight) / logoWidth);
  // A tall logo is limited by height instead, so it never covers the picture.
  const maxH = Math.round(height * share);
  if (h > maxH) {
    h = maxH;
    w = Math.round((h * logoWidth) / logoHeight);
  }
  const margin = border + Math.round(short * 0.03);
  const right = (position ?? 'bottom-right').endsWith('right');
  const bottom = (position ?? 'bottom-right').startsWith('bottom');
  return {
    border,
    logo: {
      x: right ? width - margin - w : margin,
      y: bottom ? height - margin - h : margin,
      w,
      h,
    },
  };
}

export const bitmapOf = async (blob) => {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  // Older browsers: decode through an <img>.
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
};

/**
 * A data: URL (the brand kit's logo) as a Blob, decoded here instead of with fetch(): the live
 * site's Content-Security-Policy only lets fetch() reach the site and its API (connect-src), so
 * fetch('data:…') is blocked there and every picture with the logo failed with "Failed to fetch".
 */
export function dataUrlToBlob(dataUrl) {
  const match = /^data:([^,]*),(.*)$/is.exec(String(dataUrl ?? ''));
  if (!match) throw new Error('The picture could not be read.');
  const [, meta, data] = match;
  const base64 = /;base64$/i.test(meta);
  const type = meta.split(';')[0] || 'application/octet-stream';
  if (!base64) return new Blob([decodeURIComponent(data)], { type });
  const binary = atob(data.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** The picture at `url` (a stored file, a blob: URL or a data: URL) as a Blob. */
export async function fetchImage(url) {
  if (typeof url === 'string' && /^data:/i.test(url)) return dataUrlToBlob(url);
  const res = await fetch(resolveApiLink(url) ?? url);
  if (!res.ok) throw new Error('The picture could not be loaded.');
  return res.blob();
}

/** Stamps `image` (a Blob) with the brand kit → a JPEG Blob of the same size. */
export async function stampImage(image, kit) {
  const picture = await bitmapOf(image);
  const logo = kit.logo ? await bitmapOf(await dataUrlToBlob(kit.logo)) : null;
  const width = picture.width;
  const height = picture.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const layout = stampLayout({
    width,
    height,
    logoWidth: logo?.width,
    logoHeight: logo?.height,
    position: kit.logoPosition,
    size: kit.logoSize,
    frame: Boolean(kit.frame && kit.colors?.length),
  });
  ctx.drawImage(picture, 0, 0, width, height);
  if (layout.border) {
    ctx.strokeStyle = kit.colors[0];
    ctx.lineWidth = layout.border * 2;
    ctx.strokeRect(0, 0, width, height);
  }
  if (logo && layout.logo) {
    ctx.drawImage(logo, layout.logo.x, layout.logo.y, layout.logo.w, layout.logo.h);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be stamped.'))),
      'image/jpeg',
      0.92,
    );
  });
}

/** Stamps the picture at `url` and returns a File ready for the composer's upload. */
export async function stampedFile(source, kit, fileName) {
  const blob = source instanceof Blob ? source : await fetchImage(source);
  const stamped = await stampImage(blob, kit);
  return new File([stamped], stampedName(fileName), { type: 'image/jpeg' });
}
