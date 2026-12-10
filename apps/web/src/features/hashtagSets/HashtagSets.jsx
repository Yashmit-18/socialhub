import { HASHTAG_SET_LIMITS, PERMISSIONS } from '@socialhub/shared';
import { Hash, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { composerActions } from '../composer/model/composerState.js';
import { useHashtagSetActions, useHashtagSets } from './api.js';

/**
 * Hashtag sets under the composer's hashtags: one click adds a whole saved set; the hashtags
 * of the post can be saved as a new set. Shared by the workspace's composers.
 */
export function HashtagSets({ state, dispatch }) {
  const { workspace, can } = useWorkspace();
  const allowed = can(PERMISSIONS.CONTENT_CREATE);
  const sets = useHashtagSets(workspace.id, { enabled: allowed });
  const actions = useHashtagSetActions(workspace.id);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  if (!allowed) return null;
  const items = sets.data?.items ?? [];
  const current = state.hashtags ?? [];

  const add = (set) => {
    const fresh = set.hashtags.filter(
      (tag) => !current.some((t) => t.toLowerCase() === tag.toLowerCase()),
    );
    dispatch(composerActions.addHashtags(set.hashtags));
    actions.markUsed(set.id);
    toast.success(
      fresh.length
        ? `${fresh.length} ${fresh.length === 1 ? 'hashtag' : 'hashtags'} from “${set.name}” added`
        : `The post already has every hashtag of “${set.name}”`,
    );
  };

  const save = () =>
    actions.create.mutate(
      { name: name.trim(), hashtags: current.slice(0, HASHTAG_SET_LIMITS.TAGS_MAX) },
      {
        onSuccess: ({ set }) => {
          toast.success(`Saved as “${set.name}”`);
          setNaming(false);
          setName('');
        },
        onError: (err) => toast.error('The set was not saved', { description: err?.message }),
      },
    );

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Hashtag sets</span>
        {items.length === 0 && !sets.isPending && (
          <span className="text-xs text-muted">
            None yet: add hashtags, then save them as a set.
          </span>
        )}
        <ul className="flex flex-wrap gap-1.5" aria-label="Hashtag sets">
          {items.map((set) => (
            <li
              key={set.id}
              className="inline-flex items-center rounded-full border border-slate-200 bg-white text-xs dark:border-white/10 dark:bg-white/[0.04]"
            >
              <button
                type="button"
                onClick={() => add(set)}
                title={set.hashtags.map((t) => `#${t}`).join(' ')}
                className="inline-flex items-center gap-1 rounded-l-full py-1 pr-1.5 pl-2.5 font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-white/[0.06]"
                aria-label={`Add the hashtag set ${set.name} (${set.hashtags.length} hashtags)`}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                {set.name}
                <span className="text-muted">{set.hashtags.length}</span>
              </button>
              {set.canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    actions.remove.mutate(set.id, {
                      onSuccess: () => toast.success(`“${set.name}” deleted`),
                    })
                  }
                  className="rounded-r-full py-1 pr-2 pl-1 text-slate-400 hover:text-rose-600"
                  aria-label={`Delete the hashtag set ${set.name}`}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
      {current.length > 0 &&
        (naming ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) save();
            }}
          >
            <label className="sr-only" htmlFor="hashtag-set-name">
              Name of the set
            </label>
            <input
              id="hashtag-set-name"
              autoFocus
              maxLength={HASHTAG_SET_LIMITS.NAME_MAX}
              placeholder="Name, e.g. Pune bakery"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-8 w-48 rounded-lg border border-slate-200 bg-white px-2.5 text-sm dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
            />
            <Button
              size="sm"
              type="submit"
              disabled={!name.trim()}
              loading={actions.create.isPending}
            >
              Save set
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setNaming(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setNaming(true)}>
            <Hash className="h-3.5 w-3.5" aria-hidden="true" />
            Save these {Math.min(current.length, HASHTAG_SET_LIMITS.TAGS_MAX)} hashtags as a set
          </Button>
        ))}
    </div>
  );
}
