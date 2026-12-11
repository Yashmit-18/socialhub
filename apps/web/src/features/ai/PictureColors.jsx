import { BRAND_KIT_LIMITS } from '@socialhub/shared';
import { Pipette } from 'lucide-react';
import { useState } from 'react';
import { colorsFromImage } from './pictureColors.js';

const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/** Largest picture read for its colours. */
const PICTURE_MAX_BYTES = 15 * 1024 * 1024;

/**
 * "Colours from a picture": the main colours of a screenshot of posts you like, or of your logo,
 * offered as brand colours. Worked out in the browser; the picture is never uploaded.
 */
export function PictureColors({ colors, onAdd }) {
  const [found, setFound] = useState(null);
  const [error, setError] = useState(null);
  const full = colors.length >= BRAND_KIT_LIMITS.COLORS_MAX;

  async function read(file) {
    setError(null);
    setFound(null);
    if (!file) return;
    if (!PICTURE_TYPES.includes(file.type)) {
      setError('Use a PNG, JPEG or WebP picture.');
      return;
    }
    if (file.size > PICTURE_MAX_BYTES) {
      setError('The picture is larger than 15 MB. Use a smaller version of it.');
      return;
    }
    try {
      setFound(await colorsFromImage(file));
    } catch (err) {
      setError(err.message || 'The colours of this picture could not be read.');
    }
  }

  return (
    <div className="space-y-2">
      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
        <Pipette className="h-3.5 w-3.5" aria-hidden="true" />
        Colours from a picture
        <input
          type="file"
          accept={PICTURE_TYPES.join(',')}
          aria-label="Picture for colours"
          className="sr-only"
          onChange={(e) => {
            read(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      {found && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted">
            {found.length === 0
              ? 'No colours were found in this picture.'
              : full
                ? `Colours in your picture. Remove a colour above to add one of these (up to ${BRAND_KIT_LIMITS.COLORS_MAX}).`
                : 'Colours in your picture. Press one to add it. The picture stays on your computer.'}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {found.map((color) => {
              const added = colors.includes(color);
              return (
                <button
                  key={color}
                  type="button"
                  disabled={full || added}
                  aria-label={added ? `${color} added` : `Add colour ${color}`}
                  title={color}
                  onClick={() => onAdd(color)}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 py-1 pr-2 pl-1 font-mono text-xs text-slate-700 transition hover:border-brand-300 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:text-slate-200"
                >
                  <span
                    aria-hidden="true"
                    className="h-5 w-5 rounded-full ring-1 ring-slate-900/10 dark:ring-white/20"
                    style={{ background: color }}
                  />
                  {color}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
