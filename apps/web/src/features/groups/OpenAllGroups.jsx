import { SHARING_TASK_STATUS } from '@socialhub/shared';
import { CheckCircle2, ExternalLink, Layers, Repeat2, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { copyText } from '../../lib/accountOrganization.js';
import { useFinishTasks } from './api.js';
import { taskText } from './helpers.js';
import { OPEN_ALL_BATCH, REPEAT_WARNING_AT, bundlesByText, openTabs } from './shareRun.js';

const { DONE } = SHARING_TASK_STATUS;

/**
 * "Open all at once": the run's groups bundled by the text they get. One click per bundle
 * copies that text and opens its groups in new tabs (up to OPEN_ALL_BATCH at a time); the
 * person pastes and posts in each tab, then marks every group they posted in with one click.
 * SocialHub still never posts in a group itself.
 */
export function OpenAllGroups({ tasks, onFinished }) {
  const { workspace } = useWorkspace();
  const finishTasks = useFinishTasks(workspace.id);
  const [opened, setOpened] = useState({});
  const [ticked, setTicked] = useState({});
  const [blocked, setBlocked] = useState(0);

  const bundles = bundlesByText(tasks, taskText);
  const isTicked = (task) => ticked[task.id] ?? Boolean(opened[task.id]);
  const selected = tasks.filter(isTicked);
  const openedCount = tasks.filter((task) => opened[task.id]).length;

  async function openBundle(bundle) {
    const waiting = bundle.tasks.filter((task) => task.group?.url && !opened[task.id]);
    const batch = waiting.slice(0, OPEN_ALL_BATCH);
    if (batch.length === 0) return;
    const copied = await copyText(bundle.text);
    if (!copied) toast.error('Copying was blocked by the browser. Copy the text by hand.');
    const missed = openTabs(batch.map((task) => task.group.url));
    // Browsers let the first tabs through and block the rest, so those stay to open again.
    const through = batch.slice(0, batch.length - missed);
    setOpened((prev) => ({ ...prev, ...Object.fromEntries(through.map((t) => [t.id, true])) }));
    setBlocked(missed);
    if (through.length > 0) {
      toast.success(
        `${copied ? 'Text copied. ' : ''}Opened ${through.length} ${
          through.length === 1 ? 'group' : 'groups'
        }. Paste and post in each tab.`,
      );
    }
  }

  function markShared() {
    const taskIds = selected.map((task) => task.id);
    finishTasks.mutate(
      { taskIds, status: DONE },
      {
        onSuccess: ({ done, failed }) => {
          if (done.length) {
            onFinished(done, DONE);
            toast.success(
              `Marked as shared in ${done.length} ${done.length === 1 ? 'group' : 'groups'}`,
            );
          }
          if (failed.length) {
            toast.error(
              `${failed.length} could not be marked: ${failed[0].message ?? 'please try again'}`,
            );
          }
          // Unticked groups stay unticked: the person said they did not post there.
        },
      },
    );
  }

  return (
    <div className="space-y-4">
      <Callout tone="info" size="sm" icon={Layers} title="How it works:">
        Each button copies the text and opens its groups in new tabs. Paste and post in every tab,
        come back here, untick any group you did not post in, and mark the rest as shared.
      </Callout>

      {blocked > 0 && (
        <Callout tone="warning" size="sm" icon={ShieldAlert} title="Some tabs were blocked:">
          Your browser stopped {blocked} {blocked === 1 ? 'tab' : 'tabs'}. Allow pop-ups for this
          site (the icon at the right of the address bar), then press the button again. Groups
          already open are not opened twice.
        </Callout>
      )}

      {bundles.map((bundle, bundleIndex) => {
        const left = bundle.tasks.filter((task) => task.group?.url && !opened[task.id]).length;
        const next = Math.min(left, OPEN_ALL_BATCH);
        return (
          <section
            key={bundleIndex}
            aria-label={`Text for ${bundle.tasks.length} ${bundle.tasks.length === 1 ? 'group' : 'groups'}`}
            className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-white/10"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p className="line-clamp-4 min-w-0 flex-1 text-sm whitespace-pre-wrap break-words text-slate-800 dark:text-slate-100">
                {bundle.text || <span className="text-muted">No text: only the link.</span>}
              </p>
              <Button size="sm" disabled={next === 0} onClick={() => openBundle(bundle)}>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                {next === 0
                  ? 'All opened'
                  : left > next
                    ? `Copy & open next ${next} of ${left}`
                    : `Copy & open ${next} ${next === 1 ? 'group' : 'groups'}`}
              </Button>
            </div>
            {bundle.tasks.length >= REPEAT_WARNING_AT && (
              <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                <Repeat2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {bundle.tasks.length} groups get exactly this text. Facebook may treat that as spam;
                use “One at a time” to give some groups their own version.
              </p>
            )}
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {bundle.tasks.map((task) => (
                <li key={task.id} className="flex items-center gap-3 py-1.5 text-sm">
                  <label className="flex min-w-0 flex-1 items-center gap-2.5">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-brand-600"
                      checked={isTicked(task)}
                      onChange={(e) =>
                        setTicked((prev) => ({ ...prev, [task.id]: e.target.checked }))
                      }
                    />
                    <span className="min-w-0 truncate text-slate-800 dark:text-slate-100">
                      {task.group?.name ?? 'Removed group'}
                      {task.page && (
                        <span className="text-xs text-muted"> · as {task.page.name}</span>
                      )}
                    </span>
                  </label>
                  {task.group?.notes && (
                    <span
                      title={task.group.notes}
                      className="shrink-0 text-xs text-amber-700 dark:text-amber-300"
                    >
                      Has rules
                    </span>
                  )}
                  {opened[task.id] ? (
                    <span className="shrink-0 text-xs text-muted">Opened</span>
                  ) : (
                    task.group?.url && (
                      <a
                        href={task.group.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setOpened((prev) => ({ ...prev, [task.id]: true }))}
                        className="shrink-0 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300"
                      >
                        Open
                      </a>
                    )
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4 dark:border-white/5">
        <span className="mr-auto text-xs text-muted">
          {openedCount} of {tasks.length} opened · {selected.length} ticked
        </span>
        <Button
          loading={finishTasks.isPending}
          disabled={selected.length === 0}
          onClick={markShared}
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Mark {selected.length} as shared
        </Button>
      </div>
    </div>
  );
}
