import { MEDIA_KINDS } from '@socialhub/shared';
import { Bookmark, Check, Clock, Film, Sparkles } from 'lucide-react';
import { resolveApiLink } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import { timeUntil } from './api.js';

/** The picture (or the first frame of the video) of one library file, as a square. */
export function LibraryThumb({ item, className }) {
  const src = item.url ? (resolveApiLink(item.url) ?? item.url) : null;
  const box = cn(
    'aspect-square w-full overflow-hidden rounded-xl bg-slate-100 dark:bg-white/[0.05]',
    className,
  );
  if (!src) {
    return (
      <div className={cn(box, 'flex items-center justify-center text-xs text-muted')}>
        Not available
      </div>
    );
  }
  if (item.kind === MEDIA_KINDS.VIDEO) {
    return (
      <div className={cn(box, 'relative')}>
        <video
          src={`${src}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          className="h-full w-full object-cover"
          aria-label={item.fileName}
        />
        <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-md bg-slate-900/70 px-1.5 py-0.5 text-[11px] font-medium text-white">
          <Film className="h-3 w-3" aria-hidden="true" />
          {item.durationSec ? `${Math.round(item.durationSec)} s` : 'Video'}
        </span>
      </div>
    );
  }
  return <img src={src} alt={item.fileName} loading="lazy" className={cn(box, 'object-cover')} />;
}

/** Small labels on a file: AI-made, kept, used by drafts, or removed soon. */
export function LibraryLabels({ item }) {
  return (
    <div className="flex flex-wrap gap-1 text-[11px] font-medium">
      {item.aiGenerated && (
        <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-1.5 py-0.5 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          AI
        </span>
      )}
      {item.saved && (
        <span className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-1.5 py-0.5 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
          <Bookmark className="h-3 w-3" aria-hidden="true" />
          Kept
        </span>
      )}
      {item.usedInDrafts > 0 && (
        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300">
          In {item.usedInDrafts} {item.usedInDrafts === 1 ? 'draft' : 'drafts'}
        </span>
      )}
      {item.removedAfter && (
        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          <Clock className="h-3 w-3" aria-hidden="true" />
          Removed {timeUntil(item.removedAfter)}
        </span>
      )}
    </div>
  );
}

/** A file the person can tick (the picker, and choosing several on the library page). */
export function SelectableTile({ item, selected, disabled, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled && !selected}
      aria-pressed={selected}
      aria-label={`${selected ? 'Unselect' : 'Select'} ${item.fileName}`}
      className={cn(
        'group relative block w-full rounded-xl text-left ring-2 ring-transparent transition focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        selected
          ? 'ring-brand-500'
          : 'hover:ring-slate-300 focus-visible:ring-brand-400 dark:hover:ring-white/20',
      )}
    >
      <LibraryThumb item={item} />
      <span
        className={cn(
          'absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white shadow',
          selected
            ? 'bg-brand-600 text-white'
            : 'bg-white/80 text-transparent dark:bg-slate-900/70',
        )}
        aria-hidden="true"
      >
        <Check className="h-3.5 w-3.5" />
      </span>
    </button>
  );
}
