/**
 * A colour typed by hand as `#RRGGBB`, `RRGGBB`, `#RGB` or `rgb(r, g, b)`, as `#RRGGBB` in
 * capitals; null when it is not a colour.
 */
export function parseColor(input) {
  const text = String(input ?? '').trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((d) => d + d).join('') : hex[1];
    return `#${digits.toUpperCase()}`;
  }
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(text);
  if (rgb) {
    const parts = rgb.slice(1).map(Number);
    if (parts.some((n) => n > 255)) return null;
    return `#${parts
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()}`;
  }
  return null;
}
