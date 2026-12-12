import { PERMISSIONS, SHARING_TASK_STATUS, isFacebookUrl } from '@socialhub/shared';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCopy,
  Copy,
  PartyPopper,
  Pencil,
  Repeat2,
  ShieldAlert,
  SkipForward,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { Input, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { copyText } from '../../lib/accountOrganization.js';
import { readyProvider } from '../ai/labels.js';
import { useAiStatus } from '../ai/useAi.js';
import { useSharingTasks, useUpdateTask, useWriteGroupVersion } from './api.js';
import { taskText } from './helpers.js';
import {
  REPEAT_WARNING_AT,
  canWorkTask,
  repeatCounts,
  runShortcut,
  taskMessage,
} from './shareRun.js';
import { OpenAllGroups } from './OpenAllGroups.jsx';
import { FacebookShareButton } from './FacebookShareButton.jsx';
import { ExternalAnchor } from './TasksPage.jsx';

const { OPEN, DONE, SKIPPED } = SHARING_TASK_STATUS;
const RUN_SIZE = 100;

function Kbd({ children }) {
  return (
    <kbd className="ml-1 hidden rounded border border-current/25 px-1 font-sans text-[10px] leading-4 opacity-70 sm:inline">
      {children}
    </kbd>
  );
}

function RunSkeleton() {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">Loading the groups to share in…</span>
      <Skeleton className="h-2 w-full" />
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}

function Summary({ results, total }) {
  const values = Object.values(results);
  const shared = values.filter((v) => v === DONE).length;
  const skipped = values.filter((v) => v === SKIPPED).length;
  const left = total - shared - skipped;
  return (
    <div className="py-6 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
        <PartyPopper className="h-6 w-6" aria-hidden="true" />
      </span>
      <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
        {left === 0 ? 'Every group is done' : 'Run finished'}
      </h3>
      <p className="mt-1 text-sm text-muted">
        Shared in {shared} {shared === 1 ? 'group' : 'groups'}, skipped {skipped}
        {left > 0 ? `, ${left} still to share` : ''}.
      </p>
    </div>
  );
}

/**
 * Share run: the open sharing tasks one group at a time. One click copies this group's text
 * and opens the group; the person posts it, marks it shared and the next group comes up. It
 * warns when the same words would go to many groups (Facebook may treat that as spam) and lets
 * the person write this group's own version, by hand or with AI.
 */
export function ShareRun({ me, canManage, onClose }) {
  const { workspace, can } = useWorkspace();
  const tasks = useSharingTasks(workspace.id, {
    status: OPEN,
    assignee: canManage ? 'any' : 'available',
    limit: RUN_SIZE,
  });
  const update = useUpdateTask(workspace.id);
  const writeVersion = useWriteGroupVersion(workspace.id);
  const ai = useAiStatus(workspace.id);
  const aiOn = can(PERMISSIONS.AI_USE) && Boolean(ai.data?.enabled);
  const aiReady = aiOn && Boolean(readyProvider(ai.data));

  // The run's groups are fixed when it starts, so finished ones stay countable and the order
  // never jumps while the list refreshes.
  const [queue, setQueue] = useState(null);
  const [changed, setChanged] = useState({});
  const [results, setResults] = useState({});
  const [index, setIndex] = useState(0);
  const [opened, setOpened] = useState({});
  const [draft, setDraft] = useState(null);
  const [postUrl, setPostUrl] = useState('');
  const [ended, setEnded] = useState(false);
  /** 'one': one group at a time; 'all': open every group at once. */
  const [mode, setMode] = useState('one');

  if (queue === null && tasks.data) {
    setQueue(tasks.data.items.filter((task) => canWorkTask(task, me, canManage)));
  }

  const runTasks = (queue ?? []).map((task) => changed[task.id] ?? task);
  const remaining = runTasks.filter((task) => !results[task.id]);
  const finished = queue !== null && (ended || remaining.length === 0);
  const current = finished ? null : runTasks[index];
  const repeats = repeatCounts(remaining);
  const doneCount = Object.keys(results).length;

  const nextUnfinished = (from, nextResults = results) => {
    const n = runTasks.length;
    for (let step = 1; step <= n; step += 1) {
      const i = (from + step) % n;
      if (!nextResults[runTasks[i].id]) return i;
    }
    return from;
  };
  const go = (i) => {
    setIndex(i);
    setDraft(null);
    setPostUrl('');
  };
  const goPrevious = () => {
    const n = runTasks.length;
    for (let step = 1; step < n; step += 1) {
      const i = (index - step + n) % n;
      if (!results[runTasks[i].id]) return go(i);
    }
    return undefined;
  };

  const finish = (status) => {
    if (!current || update.isPending) return;
    const url = postUrl.trim();
    if (status === DONE && url && !isFacebookUrl(url)) {
      toast.error('Paste the https:// link of the post on Facebook, or leave it empty');
      return;
    }
    const body = { taskId: current.id, status };
    if (status === DONE && url) body.postUrl = url;
    update.mutate(body, {
      onSuccess: () => {
        const nextResults = { ...results, [current.id]: status };
        setResults(nextResults);
        toast.success(
          status === DONE
            ? `Marked as shared in ${current.group?.name ?? 'the group'}`
            : `Skipped ${current.group?.name ?? 'the group'}`,
        );
        go(nextUnfinished(index, nextResults));
      },
      onError: (error) => toast.error(error?.message ?? 'The task could not be updated.'),
    });
  };

  const copyAndOpen = async () => {
    if (!current) return;
    const copied = await copyText(taskText(current));
    if (copied) toast.success('Text copied. Paste it in the group.');
    else toast.error('Copying was blocked by the browser. Select the text instead.');
    if (current.group?.url) window.open(current.group.url, '_blank', 'noopener,noreferrer');
    setOpened((prev) => ({ ...prev, [current.id]: true }));
  };

  const saveVersion = (message) => {
    update.mutate(
      { taskId: current.id, message },
      {
        onSuccess: (data) => {
          if (data?.task) setChanged((prev) => ({ ...prev, [current.id]: data.task }));
          setDraft(null);
          toast.success(message ? 'This group’s version is saved' : 'Back to the original text');
        },
        onError: (error) => toast.error(error?.message ?? 'The text could not be saved.'),
      },
    );
  };

  const writeWithAi = () =>
    writeVersion.mutate(current.id, {
      onSuccess: (data) => {
        if (data?.task) setChanged((prev) => ({ ...prev, [current.id]: data.task }));
        toast.success(`A version for ${current.group?.name ?? 'this group'} is ready`, {
          description: data?.simulated
            ? 'Simulated answer: no AI provider was contacted.'
            : 'Check it before you post.',
        });
      },
      onError: (error) => toast.error(error?.message ?? 'No version could be written.'),
    });

  const onKey = useEffectEvent((event) => {
    if (!current || draft !== null || mode !== 'one') return;
    const action = runShortcut(event);
    if (!action) return;
    event.preventDefault();
    if (action === 'open') copyAndOpen();
    else if (action === 'done') finish(DONE);
    else if (action === 'skip') finish(SKIPPED);
    else if (action === 'next') go(nextUnfinished(index));
    else if (action === 'previous') goPrevious();
  });
  useEffect(() => {
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const total = queue?.length ?? 0;
  const percent = total ? Math.round((doneCount / total) * 100) : 0;
  const repeated = current ? (repeats[current.id] ?? 0) : 0;
  const message = current ? taskMessage(current) : '';
  const nextTask = current && remaining.length > 1 ? runTasks[nextUnfinished(index)] : null;

  let body;
  if (tasks.error && queue === null) {
    body = (
      <ErrorState
        title="Could not load the sharing tasks"
        error={tasks.error}
        onRetry={() => tasks.refetch()}
      />
    );
  } else if (queue === null) {
    body = <RunSkeleton />;
  } else if (total === 0) {
    body = (
      <p className="py-6 text-center text-sm text-muted">
        No open sharing tasks you can share right now.
      </p>
    );
  } else if (finished) {
    body = <Summary results={results} total={total} />;
  } else if (mode === 'all') {
    body = (
      <OpenAllGroups
        tasks={remaining}
        onFinished={(ids, status) => {
          const nextResults = { ...results, ...Object.fromEntries(ids.map((id) => [id, status])) };
          setResults(nextResults);
          if (nextResults[runTasks[index]?.id]) go(nextUnfinished(index, nextResults));
        }}
      />
    );
  } else {
    const group = current.group;
    body = (
      <div className="space-y-4">
        <div>
          <div className="flex items-center justify-between text-xs text-muted">
            <span>
              Group {index + 1} of {total}
            </span>
            <span>
              {doneCount} done · {remaining.length} to go
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Share run progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-white/10"
          >
            <div
              className="h-full rounded-full bg-brand-500 transition-[width] duration-500"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>

        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1877F2]/10 text-[#1877F2] dark:bg-[#1877F2]/20 dark:text-[#6ea8ff]"
          >
            <UsersRound className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {group ? (
                <ExternalAnchor
                  href={group.url}
                  className="text-slate-900 hover:text-brand-600 dark:text-white dark:hover:text-brand-300"
                >
                  {group.name}
                </ExternalAnchor>
              ) : (
                'Removed group'
              )}
            </h3>
            <p className="mt-0.5 text-xs text-muted">
              {current.page ? <>Post as {current.page.name} · </> : null}
              {current.share?.title}
            </p>
          </div>
          {opened[current.id] && (
            <Badge tone="brand" className="ml-auto shrink-0">
              Opened
            </Badge>
          )}
        </div>

        {group?.notes && (
          <Callout tone="warning" size="sm" icon={ShieldAlert} title="Group rules:">
            {group.notes}
          </Callout>
        )}

        {repeated >= REPEAT_WARNING_AT && draft === null && (
          <Callout tone="info" size="sm" icon={Repeat2} title="Same words in many groups:">
            {repeated} groups in this run get exactly this text. Facebook may treat the same post in
            many groups as spam, so give this group its own version.
          </Callout>
        )}

        {draft !== null ? (
          <div className="space-y-2">
            <Textarea
              label={`Text for ${group?.name ?? 'this group'}`}
              rows={6}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="tonal"
                loading={update.isPending}
                disabled={!draft.trim()}
                onClick={() => saveVersion(draft.trim())}
              >
                Save for this group
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
            {current.message && (
              <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-brand-300">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                {current.messageByAi
                  ? 'Version for this group, written with AI'
                  : 'Version for this group'}
              </p>
            )}
            <p className="max-h-48 overflow-y-auto text-sm whitespace-pre-wrap break-words text-slate-800 dark:text-slate-100">
              {message || <span className="text-muted">No text: only the link is shared.</span>}
            </p>
            {current.share?.link && (
              <p className="mt-2 text-sm break-all">
                <ExternalAnchor href={current.share.link}>{current.share.link}</ExternalAnchor>
              </p>
            )}
            {current.pagePost?.url && (
              <p className="mt-2 text-xs text-muted">
                The link to the Page post is added when you copy, so the group sees its photo.
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" onClick={() => setDraft(message)}>
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit for this group
              </Button>
              {aiOn && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!aiReady || !current.share?.message?.trim()}
                  title={
                    aiReady ? undefined : 'An owner or admin sets up AI in Settings › AI providers'
                  }
                  loading={writeVersion.isPending}
                  onClick={writeWithAi}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {current.message ? 'Write another version' : 'Write a version with AI'}
                </Button>
              )}
              {current.message && (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={update.isPending}
                  onClick={() => saveVersion(null)}
                >
                  Use the original text
                </Button>
              )}
            </div>
          </div>
        )}

        {opened[current.id] && (
          <Input
            label={
              <>
                Link to your post in the group{' '}
                <span className="font-normal text-muted">(optional)</span>
              </>
            }
            type="url"
            inputMode="url"
            placeholder="https://www.facebook.com/groups/…/posts/…"
            value={postUrl}
            onChange={(e) => setPostUrl(e.target.value)}
          />
        )}

        {nextTask && (
          <p className="text-xs text-muted">Next: {nextTask.group?.name ?? 'Removed group'}</p>
        )}
      </div>
    );
  }

  const running = Boolean(current);
  const modeSwitch = running && (remaining.length > 1 || mode === 'all') && (
    <SegmentedControl
      label="How to share"
      model="radio"
      size="sm"
      className="mb-4"
      options={[
        ['one', 'One at a time'],
        ['all', remaining.length > 1 ? `Open all ${remaining.length} at once` : 'Open all at once'],
      ]}
      value={mode}
      onChange={(next) => {
        setDraft(null);
        setMode(next);
      }}
    />
  );
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title="Share run"
      description="Copy the text, open the groups, post it there, then mark them as shared. Facebook lets no app post in groups, so the posting itself is yours."
      footer={
        running && mode === 'all' ? (
          <Button variant="ghost" size="sm" onClick={() => setEnded(true)}>
            End run
          </Button>
        ) : running ? (
          <>
            <div className="mr-auto flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                aria-label="Previous group"
                disabled={remaining.length < 2}
                onClick={goPrevious}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={remaining.length < 2}
                onClick={() => go(nextUnfinished(index))}
              >
                Later <ArrowRight className="h-4 w-4" aria-hidden="true" />
                <Kbd>N</Kbd>
              </Button>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setEnded(true)}>
              End run
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={update.isPending}
              onClick={() => finish(SKIPPED)}
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" /> Skip
              <Kbd>K</Kbd>
            </Button>
            <FacebookShareButton
              task={current}
              onOpened={() => setOpened((prev) => ({ ...prev, [current.id]: true }))}
            />
            {opened[current.id] ? (
              <>
                <Button variant="secondary" size="sm" onClick={copyAndOpen}>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copy again
                </Button>
                <Button size="sm" loading={update.isPending} onClick={() => finish(DONE)}>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Shared, next
                  <Kbd>S</Kbd>
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={copyAndOpen}>
                <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" /> Copy & open group
                <Kbd>C</Kbd>
              </Button>
            )}
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      {modeSwitch}
      {body}
    </Modal>
  );
}
