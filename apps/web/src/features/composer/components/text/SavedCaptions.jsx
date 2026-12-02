import { CAPTION_TEMPLATE_LIMITS } from '@socialhub/shared';
import { BookmarkPlus, Library, Search, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../../../components/ui/Button.jsx';
import { ErrorState } from '../../../../components/ui/Feedback.jsx';
import { Input } from '../../../../components/ui/Field.jsx';
import { Modal } from '../../../../components/ui/Modal.jsx';
import { cn } from '../../../../lib/utils.js';
import { composerActions } from '../../model/composerState.js';
import { captionWithTemplate } from '../../model/text.js';

const NAME_MAX = CAPTION_TEMPLATE_LIMITS.NAME_MAX;
const TEXT_MAX = CAPTION_TEMPLATE_LIMITS.TEXT_MAX;

const hashtagText = (n) => (n === 1 ? '1 hashtag' : `${n} hashtags`);
const matches = (template, query) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    template.name.toLowerCase().includes(q) ||
    template.caption.toLowerCase().includes(q) ||
    template.hashtags.some((tag) => tag.toLowerCase().includes(q))
  );
};

function TemplateRow({ template, onUse, onDelete, deleting }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-slate-900 dark:text-white">{template.name}</p>
          <p
            dir="auto"
            className="mt-0.5 line-clamp-3 text-sm whitespace-pre-line text-slate-600 dark:text-slate-300"
          >
            {template.caption}
          </p>
          <p className="mt-1 text-xs text-muted">
            {[
              template.hashtags.length ? hashtagText(template.hashtags.length) : null,
              template.createdBy ? `Saved by ${template.createdBy.name}` : null,
              template.useCount ? `Used ${template.useCount}×` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {template.canEdit &&
            (confirming ? (
              <Button
                variant="danger"
                size="sm"
                loading={deleting}
                onClick={() => onDelete(template)}
                aria-label={`Confirm deleting ${template.name}`}
              >
                Delete?
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Delete ${template.name}`}
                onClick={() => setConfirming(true)}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            ))}
          <Button size="sm" onClick={() => onUse(template)} aria-label={`Use ${template.name}`}>
            Use
          </Button>
        </div>
      </div>
    </li>
  );
}

function PickDialog({ captions, onUse, onClose }) {
  const [query, setQuery] = useState('');
  const shown = captions.templates.filter((t) => matches(t, query));
  const remove = async (template) => {
    try {
      await captions.remove(template.id);
      toast.success(`Deleted “${template.name}”`);
    } catch (err) {
      toast.error(err?.message ?? 'The saved caption could not be deleted.');
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Saved captions"
      description="Captions your team saved to reuse. Using one adds its text and hashtags to this post."
    >
      {captions.status === 'error' ? (
        <ErrorState error={captions.error} onRetry={captions.refetch} />
      ) : captions.status === 'loading' ? (
        <p role="status" className="py-6 text-center text-sm text-muted">
          Loading saved captions…
        </p>
      ) : captions.templates.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">
          No saved captions yet. Write a caption and choose “Save caption” to keep it for later.
        </p>
      ) : (
        <>
          {captions.templates.length > 5 && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search saved captions"
                placeholder="Search saved captions"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white pr-3 pl-9 text-sm focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none dark:border-white/10 dark:bg-slate-900"
              />
            </div>
          )}
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No saved caption matches.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {shown.map((template) => (
                <TemplateRow
                  key={template.id}
                  template={template}
                  onUse={onUse}
                  onDelete={remove}
                  deleting={captions.removingId === template.id}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}

function SaveDialog({ captions, caption, hashtags, onClose }) {
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const inputRef = useRef(null);
  const tooLong = [...caption].length > TEXT_MAX;

  const submit = async (event) => {
    event.preventDefault();
    const clean = name.trim();
    if (!clean) {
      setError('Give the caption a name.');
      inputRef.current?.focus();
      return;
    }
    try {
      await captions.create({ name: clean, caption, hashtags });
      toast.success(`Saved “${clean}”`, {
        description: 'Everyone who writes posts in this workspace can use it.',
      });
      onClose();
    } catch (err) {
      setError(err?.details?.fields?.name ?? err?.message ?? 'The caption could not be saved.');
      inputRef.current?.focus();
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Save caption"
      description={`Keep this caption${hashtags.length ? ` and its ${hashtagText(hashtags.length)}` : ''} to reuse in later posts.`}
    >
      <form onSubmit={submit}>
        <Input
          ref={inputRef}
          label="Name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (error) setError(null);
          }}
          maxLength={NAME_MAX}
          placeholder="e.g. Weekend offer"
          autoComplete="off"
          readOnly={captions.creating}
          error={error ?? undefined}
        />
        {tooLong && (
          <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">
            Saved captions can be at most {TEXT_MAX.toLocaleString()} characters. Shorten this one
            to save it.
          </p>
        )}
        <p className="mt-3 text-xs text-muted">
          Shared with this workspace: everyone who writes posts here can use it.
        </p>
        <div className="-mx-6 mt-6 -mb-5 flex flex-wrap justify-end gap-3 rounded-b-2xl border-t border-slate-100 bg-slate-50/70 px-6 py-4 dark:border-white/5 dark:bg-white/[0.02]">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={captions.creating} disabled={tooLong}>
            Save caption
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * "Saved captions" under the caption: puts a saved caption (and its hashtags) into the post,
 * or saves the current caption for later. Shared with the workspace.
 *
 * Props: state, dispatch (the composer's), captions (useCaptionTemplates()).
 */
export function SavedCaptions({ state, dispatch, captions, className }) {
  const [open, setOpen] = useState(null);
  if (!captions.available) return null;
  const hasCaption = state.caption.trim().length > 0;
  const count = captions.templates.length;

  const use = (template) => {
    dispatch(composerActions.setCaption(captionWithTemplate(state.caption, template)));
    if (template.hashtags.length) dispatch(composerActions.addHashtags(template.hashtags));
    captions.markUsed(template.id);
    setOpen(null);
    toast.success(`Added “${template.name}” to the caption`);
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <Button variant="secondary" size="sm" onClick={() => setOpen('pick')}>
        <Library className="h-3.5 w-3.5" aria-hidden="true" />
        Saved captions{count ? ` (${count})` : ''}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={!hasCaption}
        title={hasCaption ? undefined : 'Write a caption first'}
        onClick={() => setOpen('save')}
      >
        <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
        Save caption
      </Button>
      {open === 'pick' && (
        <PickDialog captions={captions} onUse={use} onClose={() => setOpen(null)} />
      )}
      {open === 'save' && (
        <SaveDialog
          captions={captions}
          caption={state.caption}
          hashtags={state.hashtags}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
