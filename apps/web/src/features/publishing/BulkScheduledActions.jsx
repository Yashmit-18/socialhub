import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { api } from '../../lib/api.js';
import { BULK_SHIFT_MAX_DAYS, postsText, runOneByOne, shiftByDays } from './bulkActions.js';
import { defaultTimeZone, formatInZone } from './schedule.js';
import { publishingKeys } from './usePublishing.js';

const base = (workspaceId) => `/workspaces/${workspaceId}/publish-jobs`;

/** One toast for the whole batch: what worked, and why the rest did not. */
function reportResult({ done, failed }, verb) {
  if (failed.length === 0) {
    toast.success(`${postsText(done.length)} ${verb}`);
    return;
  }
  const reasons = [...new Set(failed.map((f) => f.message))].slice(0, 2).join(' ');
  const text = `${postsText(done.length)} ${verb}, ${failed.length} could not be.`;
  (done.length ? toast.warning : toast.error)(text, { description: reasons });
}

/** The checkbox, count and actions above the list while posts can be picked. */
export function BulkActionsBar({ jobs, selected, onSelect, onMove, onCancel }) {
  const boxRef = useRef(null);
  const count = selected.size;
  const all = jobs.length > 0 && count === jobs.length;
  useEffect(() => {
    if (boxRef.current) boxRef.current.indeterminate = count > 0 && !all;
  }, [count, all]);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-100 px-5 py-3 sm:px-6 dark:border-white/5">
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium">
        <input
          ref={boxRef}
          type="checkbox"
          className="h-4 w-4 rounded border-slate-300 accent-brand-600"
          checked={all}
          onChange={() => onSelect(all ? new Set() : new Set(jobs.map((job) => job.id)))}
        />
        {count ? `${postsText(count)} selected` : 'Select all shown'}
      </label>
      <div className="ml-auto flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" disabled={!count} onClick={onMove}>
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          Move
        </Button>
        <Button variant="secondary" size="sm" disabled={!count} onClick={onCancel}>
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Cancel posts
        </Button>
      </div>
    </div>
  );
}

const QUICK_SHIFTS = [
  { days: 1, label: '+1 day' },
  { days: 7, label: '+1 week' },
  { days: -1, label: '−1 day' },
];

/**
 * Moves the selected scheduled posts by a number of days, each keeping its time of day.
 * Posts whose new time would not be allowed (in the past, too far ahead) are shown and left
 * where they are.
 */
export function BulkMoveDialog({ workspaceId, jobs, workspaceTimeZone, onClose, onDone }) {
  const timeZone = defaultTimeZone(workspaceTimeZone);
  const queryClient = useQueryClient();
  const [daysText, setDaysText] = useState('7');
  const [progress, setProgress] = useState(null);
  const days = Number(daysText);
  const validDays = Number.isInteger(days) && days !== 0 && Math.abs(days) <= BULK_SHIFT_MAX_DAYS;

  const plan = validDays
    ? jobs.map((job) => ({ job, ...shiftByDays(job.scheduledAt, days, timeZone) }))
    : [];
  const movable = plan.filter((p) => p.instant);
  const blocked = plan.filter((p) => p.error);

  const submit = async () => {
    if (!movable.length || progress !== null) return;
    setProgress(0);
    const result = await runOneByOne(
      movable,
      (p) =>
        api.patch(`${base(workspaceId)}/${p.job.id}/schedule`, {
          scheduledAt: p.instant.toISOString(),
        }),
      { onProgress: setProgress },
    );
    await queryClient.invalidateQueries({ queryKey: publishingKeys.all(workspaceId) });
    reportResult(result, 'moved');
    onDone?.();
    onClose();
  };

  const busy = progress !== null;
  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      dismissible={!busy}
      title={`Move ${postsText(jobs.length)}`}
      description="Each post keeps its time of day. Every account of a post moves with it."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep times
          </Button>
          <Button onClick={submit} loading={busy} disabled={!movable.length}>
            {busy
              ? `Moving ${progress} of ${movable.length}…`
              : `Move ${postsText(movable.length)}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <Input
            label="Move by how many days"
            hint="Use a minus sign to move earlier, for example -2."
            type="number"
            inputMode="numeric"
            min={-BULK_SHIFT_MAX_DAYS}
            max={BULK_SHIFT_MAX_DAYS}
            className="w-48"
            value={daysText}
            disabled={busy}
            error={
              daysText !== '' && !validDays
                ? `Choose a whole number of days, from -${BULK_SHIFT_MAX_DAYS} to ${BULK_SHIFT_MAX_DAYS}, not 0.`
                : undefined
            }
            onChange={(e) => setDaysText(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {QUICK_SHIFTS.map((shift) => (
            <Button
              key={shift.days}
              variant={days === shift.days ? 'primary' : 'secondary'}
              size="sm"
              disabled={busy}
              onClick={() => setDaysText(String(shift.days))}
            >
              {shift.label}
            </Button>
          ))}
        </div>
        {plan.length > 0 && (
          <ul className="max-h-56 space-y-1.5 overflow-y-auto text-sm" aria-label="New times">
            {plan.map((p) => (
              <li key={p.job.id} className="flex flex-col">
                <span className="truncate font-medium">
                  {p.job.content?.captionPreview || 'No caption'}
                </span>
                {p.instant ? (
                  <span className="text-xs text-muted">→ {formatInZone(p.instant, timeZone)}</span>
                ) : (
                  <span className="text-xs text-rose-700 dark:text-rose-300">
                    Stays where it is. {p.error}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {blocked.length > 0 && movable.length === 0 && (
          <p className="text-sm text-muted">None of these posts can move by that many days.</p>
        )}
      </div>
    </Modal>
  );
}

/** Cancels the selected scheduled posts on every account; nothing of them is published. */
export function BulkCancelDialog({ workspaceId, jobs, simulatedMode, onClose, onDone }) {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState(null);
  const submit = async () => {
    if (progress !== null) return;
    setProgress(0);
    const result = await runOneByOne(
      jobs,
      (job) => api.post(`${base(workspaceId)}/${job.id}/cancel`),
      { onProgress: setProgress },
    );
    await queryClient.invalidateQueries({ queryKey: publishingKeys.all(workspaceId) });
    reportResult(result, 'cancelled');
    onDone?.();
    onClose();
  };
  return (
    <ConfirmDialog
      open
      title={`Cancel ${postsText(jobs.length)}?`}
      description={
        simulatedMode
          ? 'They will not be simulated. This cannot be undone. "Post again" in the details of a post makes a new draft of it.'
          : 'They will not be posted to any account. This cannot be undone. "Post again" in the details of a post makes a new draft of it.'
      }
      confirmLabel={
        progress === null
          ? `Cancel ${postsText(jobs.length)}`
          : `Cancelling ${progress} of ${jobs.length}…`
      }
      loading={progress !== null}
      onConfirm={submit}
      onClose={progress === null ? onClose : () => {}}
    />
  );
}
