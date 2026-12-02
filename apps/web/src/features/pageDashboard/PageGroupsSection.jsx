import { GROUP_LIMITS } from '@socialhub/shared';
import { ExternalLink, Plus, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { EmptyState, ErrorState, RowsSkeleton } from '../../components/ui/Feedback.jsx';
import { GroupsArt } from '../../components/ui/illustrations.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { GRADIENT_TONES } from '../../components/ui/tones.js';
import { cn } from '../../lib/utils.js';
import { formatDate } from '../analytics/format.js';
import { useFacebookGroups } from '../groups/api.js';
import { safeExternalUrl } from '../publishing/labels.js';
import { useAddPageToGroups } from './usePageDashboard.js';

// The directory answers at most this many groups at once.
const LIST_LIMIT = GROUP_LIMITS.PAGE_SIZE_MAX;
const LINK_CLASS =
  'inline-flex max-w-full items-center gap-1 font-medium break-words text-slate-900 hover:text-brand-600 dark:text-white dark:hover:text-brand-300';

const EXPLANATION =
  'Facebook does not let apps read which groups a Page is in, so this list comes from your group directory in SocialHub.';

function GroupName({ group }) {
  const href = safeExternalUrl(group.url);
  if (!href) {
    return (
      <span className="font-medium break-words text-slate-900 dark:text-white">{group.name}</span>
    );
  }
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={LINK_CLASS}>
      <span className="min-w-0 break-words">{group.name}</span>
      <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
      <span className="sr-only">(opens Facebook in a new tab)</span>
    </a>
  );
}

/** The directory's active groups this Page is not in yet, to tick and add it to. */
function AddToGroupsDialog({ open, onClose, workspace, account }) {
  const [chosen, setChosen] = useState(() => new Set());
  const groups = useFacebookGroups(
    workspace.id,
    { limit: LIST_LIMIT, sort: 'name' },
    { enabled: open },
  );
  const add = useAddPageToGroups(workspace.id);
  const candidates = (groups.data?.items ?? []).filter(
    (group) => !(group.pages ?? []).some((page) => page.id === account.id),
  );
  const full = (group) => (group.pages ?? []).length >= GROUP_LIMITS.PAGES_PER_GROUP_MAX;

  const close = () => {
    setChosen(new Set());
    onClose();
  };
  const toggle = (id) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const save = () => {
    const picked = candidates.filter((group) => chosen.has(group.id));
    add.mutate(
      { groups: picked, pageId: account.id },
      {
        onSuccess: ({ added, failed }) => {
          if (added.length) {
            toast.success(
              `${account.name} added to ${added.length} ${added.length === 1 ? 'group' : 'groups'}`,
            );
          }
          if (failed.length) {
            toast.error(
              `Could not add it to ${failed.map((f) => f.group.name).join(', ')}: ${failed[0].error?.message ?? 'please try again.'}`,
            );
            setChosen(new Set(failed.map((f) => f.group.id)));
          } else {
            close();
          }
        },
      },
    );
  };

  let body;
  if (groups.error) {
    body = (
      <ErrorState
        error={groups.error}
        onRetry={() => groups.refetch()}
        title="The group directory could not be loaded"
      />
    );
  } else if (groups.isPending) {
    body = <RowsSkeleton rows={3} label="Loading groups…" />;
  } else if (candidates.length === 0) {
    body = (
      <p className="text-sm text-slate-600 dark:text-slate-400">
        {groups.data?.items?.length
          ? 'This Page is already in every group of your directory.'
          : 'Your group directory is empty.'}{' '}
        Add a new group in the directory first.
      </p>
    );
  } else {
    body = (
      <fieldset>
        <legend className="sr-only">Groups to add {account.name} to</legend>
        <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200 dark:divide-white/5 dark:ring-white/10">
          {candidates.map((group) => {
            const disabled = full(group);
            const id = `add-group-${group.id}`;
            return (
              <li key={group.id} className="flex items-start gap-3 px-4 py-3">
                <input
                  id={id}
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-brand-600 focus:ring-brand-500 dark:border-white/20 dark:bg-white/5"
                  checked={chosen.has(group.id)}
                  disabled={disabled}
                  onChange={() => toggle(group.id)}
                />
                <label htmlFor={id} className="min-w-0 flex-1 text-sm">
                  <span className="block font-medium break-words text-slate-900 dark:text-white">
                    {group.name}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {disabled
                      ? `Already lists ${GROUP_LIMITS.PAGES_PER_GROUP_MAX} Pages, the most a group can have`
                      : group.category?.name || 'No category'}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {groups.data?.total > (groups.data?.items?.length ?? 0) && (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Showing the first {LIST_LIMIT} groups by name. Use the group directory for the rest.
          </p>
        )}
      </fieldset>
    );
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={`Add ${account.name} to groups`}
      description="Tick the groups this Page is a member of on Facebook. This only updates your directory; nothing is posted."
      footer={
        <>
          <ButtonLink
            to={`/w/${workspace.slug}/groups/directory`}
            variant="ghost"
            className="mr-auto"
          >
            Add a new group
          </ButtonLink>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button onClick={save} loading={add.isPending} disabled={chosen.size === 0}>
            {chosen.size > 1 ? `Add to ${chosen.size} groups` : 'Add to group'}
          </Button>
        </>
      }
    >
      {body}
    </Modal>
  );
}

/**
 * The directory groups that list this Page as a member. `canManage` (groups:manage) adds the
 * "Add this Page to a group" dialog and the link to add a new group to the directory.
 */
export function PageGroupsSection({ workspace, account, canManage }) {
  const [adding, setAdding] = useState(false);
  const groups = useFacebookGroups(workspace.id, {
    pageId: account.id,
    limit: LIST_LIMIT,
    sort: 'name',
  });
  const items = groups.data?.items ?? [];
  const directoryHref = `/w/${workspace.slug}/groups/directory`;

  const actions = canManage ? (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" onClick={() => setAdding(true)}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        Add this Page to a group
      </Button>
      <ButtonLink to={directoryHref} variant="secondary" size="sm">
        Add a new group
      </ButtonLink>
    </div>
  ) : null;

  let body;
  if (groups.error) {
    body = (
      <ErrorState
        error={groups.error}
        onRetry={() => groups.refetch()}
        title="The groups could not be loaded"
      />
    );
  } else if (groups.isPending) {
    body = <RowsSkeleton rows={3} label="Loading groups…" />;
  } else if (items.length === 0) {
    body = (
      <EmptyState
        layout="inline"
        art={GroupsArt}
        tone="neutral"
        title="No groups yet"
        description={
          canManage
            ? 'No group in your directory lists this Page. Add the Page to a group it belongs to, or add a new group to the directory.'
            : 'No group in your directory lists this Page yet.'
        }
        action={actions}
      />
    );
  } else {
    body = (
      <div className="space-y-4">
        <ul
          aria-label="Groups this Page is in"
          className={cn(
            'divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200 dark:divide-white/5 dark:ring-white/10',
            groups.isPlaceholderData && 'opacity-60',
          )}
        >
          {items.map((group) => (
            <li
              key={group.id}
              className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <div className="min-w-0 text-sm">
                <GroupName group={group} />
                {group.category?.name && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {group.category.name}
                  </p>
                )}
              </div>
              <p className="shrink-0 text-xs text-slate-600 dark:text-slate-400">
                {group.lastSharedAt
                  ? `Last shared ${formatDate(group.lastSharedAt, workspace.timezone ?? 'UTC')}`
                  : 'Not shared yet'}
              </p>
            </li>
          ))}
        </ul>
        {groups.data?.total > items.length && (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Showing {items.length} of {groups.data.total} groups. See all of them in the group
            directory.
          </p>
        )}
        {actions}
      </div>
    );
  }

  return (
    <Card aria-label="Groups this Page is in">
      <CardHeader
        icon={UsersRound}
        tone={GRADIENT_TONES.pink}
        title="Groups this Page is in"
        description={EXPLANATION}
      />
      <CardBody>{body}</CardBody>
      {canManage && (
        <AddToGroupsDialog
          open={adding}
          onClose={() => setAdding(false)}
          workspace={workspace}
          account={account}
        />
      )}
    </Card>
  );
}
