import { AI_POSTER_LIMITS } from '@socialhub/shared';
import { useEffect, useId, useState } from 'react';
import { Input } from '../../components/ui/Field.jsx';
import { cn } from '../../lib/utils.js';
import { POSTER_STYLES, hasPosterText, posterBlob } from './poster.js';
import { fetchImage } from './stamp.js';

const FIELDS = [
  ['headline', 'Headline', AI_POSTER_LIMITS.HEADLINE_MAX, 'Fresh cakes every day'],
  ['subline', 'Second line', AI_POSTER_LIMITS.SUBLINE_MAX, 'Baked this morning in Kota'],
  ['badge', 'Label', AI_POSTER_LIMITS.BADGE_MAX, 'NEW'],
  ['cta', 'Button text', AI_POSTER_LIMITS.CTA_MAX, 'Order now'],
];

/**
 * The text on an AI picture and how it looks: four short fields, a choice of poster styles and a
 * live preview drawn in the browser (shown a moment after the person stops typing). `source` is
 * the picture (a link or a Blob); `previewUrl` the plain picture shown until the preview is ready,
 * described by `pictureAlt`.
 */
export function PosterEditor({
  source,
  previewUrl,
  pictureAlt = 'The picture',
  text,
  onTextChange,
  style,
  onStyleChange,
  kit,
  withLogo,
  details = null,
  onDetailsChange = null,
  disabled,
}) {
  const name = useId();
  const [preview, setPreview] = useState({ key: '', url: null });
  const ready = hasPosterText(text);
  const previewKey = JSON.stringify([
    source instanceof Blob ? 'blob' : source,
    text,
    style,
    withLogo,
    style === 'luxury' ? details : null,
  ]);
  const shown = ready && preview.key === previewKey ? preview.url : null;

  useEffect(() => {
    if (!ready) return undefined;
    let url = null;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const blob = await posterBlob(source instanceof Blob ? source : await fetchImage(source), {
          text,
          style,
          kit,
          withLogo,
          details,
        });
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview({ key: previewKey, url });
      } catch {
        // No preview: the plain picture is shown.
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [previewKey, ready, source, kit, text, style, withLogo, details]);

  return (
    <div className="space-y-3">
      <div className="flex justify-center rounded-xl bg-slate-50 p-3 dark:bg-white/[0.03]">
        <img
          src={shown ?? previewUrl}
          alt={shown ? `Preview with the text: ${text.headline.trim()}` : pictureAlt}
          className="max-h-80 rounded-lg object-contain"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map(([field, label, max, placeholder]) => (
          <Input
            key={field}
            label={label}
            maxLength={max}
            placeholder={placeholder}
            value={text[field]}
            disabled={disabled}
            onChange={(e) => onTextChange({ ...text, [field]: e.target.value })}
          />
        ))}
      </div>
      <fieldset disabled={disabled}>
        <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">Look</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {POSTER_STYLES.map((option) => (
            <label
              key={option.id}
              className={cn(
                'flex cursor-pointer flex-col rounded-xl border p-2.5 text-sm transition',
                style === option.id
                  ? 'border-brand-500 bg-brand-50/60 dark:border-brand-400 dark:bg-brand-500/10'
                  : 'border-slate-200 hover:border-slate-300 dark:border-white/10',
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.id}
                checked={style === option.id}
                onChange={() => onStyleChange(option.id)}
                className="sr-only"
              />
              <span className="font-medium text-slate-900 dark:text-white">{option.name}</span>
              <span className="mt-0.5 text-xs text-muted">{option.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {style === 'luxury' && details && onDetailsChange && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Registration number (top right)"
            hint="Your RERA number, if you have one."
            maxLength={40}
            placeholder="RAJ/P/2026/0000"
            value={details.registration}
            disabled={disabled}
            onChange={(e) => onDetailsChange({ ...details, registration: e.target.value })}
          />
          <Input
            label="Phone and address (bottom)"
            maxLength={140}
            placeholder="+91 98290 12345 | Talwandi, Kota"
            value={details.contact}
            disabled={disabled}
            onChange={(e) => onDetailsChange({ ...details, contact: e.target.value })}
          />
        </div>
      )}
      {!ready && <p className="text-xs text-muted">Write a headline to put text on the picture.</p>}
    </div>
  );
}
