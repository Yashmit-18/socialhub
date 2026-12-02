import { BookmarkCheck, BookmarkPlus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../../../components/ui/Button.jsx';
import { cn } from '../../../../lib/utils.js';
import { DEFAULTS_STORAGE } from '../../hooks/useComposerDefaults.js';
import { HASHTAG_PLACEMENTS } from '../../model/text.js';

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const sameList = (a = [], b = []) => a.length === b.length && a.every((v, i) => v === b[i]);

/** "3 hashtags at the end of the caption · 2 keywords" */
function describeDefaults(d) {
  const parts = [];
  if (d.hashtags?.length) {
    parts.push(
      `${count(d.hashtags.length, 'hashtag', 'hashtags')} ${
        d.hashtagPlacement === HASHTAG_PLACEMENTS.FIRST_COMMENT
          ? 'in the first comment'
          : 'at the end of the caption'
      }`,
    );
  }
  if (d.keywords?.length) parts.push(count(d.keywords.length, 'SEO keyword', 'SEO keywords'));
  return parts.join(' · ');
}

/**
 * "Remember my settings" for the hashtags, their placement and the SEO keywords: saves what
 * is in this post as the person's defaults, which every new post then starts with.
 *
 * Props: state (composer state), defaults (useComposerDefaults()).
 */
export function ComposerDefaultsBar({ state, defaults }) {
  const saved = defaults.defaults;
  const current = {
    hashtags: state.hashtags,
    hashtagPlacement: state.hashtagPlacement,
    keywords: state.keywords,
  };
  const currentHasAny = current.hashtags.length > 0 || current.keywords.length > 0;
  const matches =
    saved &&
    sameList(saved.hashtags, current.hashtags) &&
    sameList(saved.keywords, current.keywords) &&
    (!current.hashtags.length || saved.hashtagPlacement === current.hashtagPlacement);
  const unavailable = defaults.mode === DEFAULTS_STORAGE.UNAVAILABLE;
  const disabled = defaults.saving || defaults.status === 'loading';

  const save = async () => {
    try {
      await defaults.save(current);
      toast.success('Saved as your defaults', {
        description: 'Every new post will start with these hashtags and keywords.',
      });
    } catch (err) {
      toast.error(err?.message ?? 'Your defaults could not be saved.');
    }
  };
  const clear = async () => {
    try {
      await defaults.clear();
      toast.success('Your defaults were removed', {
        description: 'New posts start without hashtags or keywords again.',
      });
    } catch (err) {
      toast.error(err?.message ?? 'Your defaults could not be removed.');
    }
  };

  let message;
  if (defaults.status === 'error') {
    message = 'Your saved defaults could not be loaded. You can still save new ones.';
  } else if (matches) {
    message = `These are your defaults (${describeDefaults(saved)}). Every new post starts with them.`;
  } else if (saved) {
    message = `Your defaults: ${describeDefaults(saved)}. Every new post starts with them.`;
  } else {
    message =
      'Remember these hashtags, where they go and the SEO keywords, so every new post starts with them.';
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-white/10 dark:bg-white/[0.02]">
      {state.appliedDefaults && (
        <p className="text-xs font-medium text-brand-700 dark:text-brand-300">
          Your default hashtags and keywords were added to this post. Remove any you don’t need
          here; your defaults stay as they are.
        </p>
      )}
      <p className="text-sm text-slate-700 dark:text-slate-200">{message}</p>
      {unavailable ? (
        <p className="text-xs text-muted">
          This browser doesn’t let SocialHub store data, so defaults can’t be saved here.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {!matches && (
            <Button
              variant="secondary"
              size="sm"
              onClick={save}
              disabled={disabled || !currentHasAny}
              title={currentHasAny ? undefined : 'Add hashtags or keywords above first'}
            >
              {saved ? (
                <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {saved ? 'Save these as my defaults' : 'Remember as my defaults'}
            </Button>
          )}
          {saved && (
            <Button variant="ghost" size="sm" onClick={clear} disabled={disabled}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Remove my defaults
            </Button>
          )}
          {!currentHasAny && !saved && (
            <span className={cn('text-xs text-muted')}>Add hashtags or keywords above first.</span>
          )}
        </div>
      )}
      <p className="text-xs text-muted">
        {defaults.mode === DEFAULTS_STORAGE.SERVER
          ? 'Saved in your SocialHub account for this workspace, on every device. Only you see them.'
          : 'Saved in this browser only.'}
      </p>
    </div>
  );
}
