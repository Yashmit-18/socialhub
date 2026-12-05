import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { api } from '../../lib/api.js';
import {
  REPEAT_EVERY,
  REPEAT_MAX_MORE,
  postsText,
  repeatTimes,
  runOneByOne,
} from './bulkActions.js';
import { newIdempotencyKey } from './labels.js';
import { RealPostConfirmation } from './RealPostConfirmation.jsx';
import { defaultTimeZone, formatInZone } from './schedule.js';
import { publishingKeys } from './usePublishing.js';

const base = (workspaceId) => `/workspaces/${workspaceId}`;

class StopRepeating extends Error {}

/**
 * Repeats a scheduled post: the same content, to the accounts still waiting for it, every day,
 * week, 2 weeks or month, a number of extra times, each at the same time of day.
 *
 * The server sends one draft to an account only once at a time, so every repeat is made from a
 * working copy of the post ("Post again"), scheduled, and the copy is then deleted: the new
 * post keeps its own copy of the content. Repeats are created one after the other; one that
 * fails does not stop the others, except when the post can no longer be copied as it was.
 */
export function RepeatDialog({ workspaceId, job, workspaceTimeZone, simulatedMode, onClose }) {
  const timeZone = defaultTimeZone(workspaceTimeZone);
  const queryClient = useQueryClient();
  const [every, setEvery] = useState('week');
  const [moreText, setMoreText] = useState('3');
  const [confirmed, setConfirmed] = useState(false);
  const [progress, setProgress] = useState(null);

  const waiting = (job.destinations ?? []).filter((d) => d.state === 'SCHEDULED');
  const accountIds = [...new Set(waiting.map((d) => d.socialAccountId))];
  const accountNames = [...new Set(waiting.map((d) => d.accountName))];
  const plan = repeatTimes(job.scheduledAt, { every, more: Number(moreText) }, timeZone);
  const count = plan.instants?.length ?? 0;
  const needsConfirm = !simulatedMode;
  const busy = progress !== null;
  const ready = count > 0 && accountIds.length > 0 && (!needsConfirm || confirmed) && !busy;

  const repeatOnce = (stopped) => async (instant) => {
    if (stopped.reason) throw new StopRepeating(stopped.reason);
    const copy = await api.post(`${base(workspaceId)}/publish-jobs/${job.id}/copy`);
    const draftId = copy?.contentPackage?.id;
    if (!draftId) throw new Error('SocialHub did not return a copy of the post.');
    try {
      if (copy.omitted?.media > 0) {
        stopped.reason =
          'Some files of this post were deleted since, so it cannot be repeated as it was.';
        throw new StopRepeating(stopped.reason);
      }
      return await api.post(`${base(workspaceId)}/publish-jobs`, {
        contentPackageId: draftId,
        idempotencyKey: newIdempotencyKey(),
        socialAccountIds: accountIds,
        scheduledAt: instant.toISOString(),
        ...(needsConfirm ? { confirmRealPost: true } : {}),
      });
    } finally {
      // The new post (if any) has its own copy of the content; the working copy is not needed.
      api.delete(`${base(workspaceId)}/content-packages/${draftId}`).catch(() => {});
    }
  };

  const submit = async () => {
    if (!ready) return;
    setProgress(0);
    const result = await runOneByOne(plan.instants, repeatOnce({ reason: null }), {
      onProgress: setProgress,
    });
    await queryClient.invalidateQueries({ queryKey: publishingKeys.all(workspaceId) });
    const made = result.done.length;
    if (result.failed.length === 0) {
      toast.success(
        `${postsText(made)} scheduled${simulatedMode ? ' (simulation: nothing will be posted)' : ''}`,
      );
    } else {
      const reasons = [...new Set(result.failed.map((f) => f.message))].slice(0, 2).join(' ');
      (made ? toast.warning : toast.error)(
        `${postsText(made)} scheduled, ${result.failed.length} could not be.`,
        { description: reasons },
      );
    }
    onClose();
  };

  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      dismissible={!busy}
      title="Repeat this post"
      description="The same post goes out again at the same time of day. Each repeat is its own scheduled post that you can move or cancel."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy} disabled={!ready}>
            {busy ? `Scheduling ${progress} of ${count}…` : `Schedule ${postsText(count)}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Repeat"
            value={every}
            disabled={busy}
            onChange={(e) => setEvery(e.target.value)}
          >
            {REPEAT_EVERY.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Input
            label="How many more times"
            type="number"
            inputMode="numeric"
            min={1}
            max={REPEAT_MAX_MORE}
            value={moreText}
            disabled={busy}
            onChange={(e) => setMoreText(e.target.value)}
          />
        </div>

        <div>
          <p className="text-sm font-medium">
            First time: {formatInZone(job.scheduledAt, timeZone)}
          </p>
          {plan.error ? (
            <p role="alert" className="mt-1 text-sm text-rose-700 dark:text-rose-300">
              {plan.error}
            </p>
          ) : (
            <ol className="mt-1.5 max-h-48 space-y-1 overflow-y-auto text-sm text-muted">
              {plan.instants.map((instant, i) => (
                <li key={instant.toISOString()}>
                  Repeat {i + 1}: {formatInZone(instant, timeZone)}
                </li>
              ))}
            </ol>
          )}
        </div>

        {accountIds.length === 0 ? (
          <p className="text-sm text-muted">No account is still waiting for this post.</p>
        ) : (
          <p className="text-sm text-muted">To: {accountNames.join(', ')}</p>
        )}

        {needsConfirm && count > 0 && accountIds.length > 0 && (
          <RealPostConfirmation
            accountNames={accountNames}
            scheduled
            postCount={count}
            severalText="Each repeat is published as its own post"
            scheduledText=" at the times listed above"
            checked={confirmed}
            disabled={busy}
            onChange={setConfirmed}
          />
        )}
      </div>
    </Modal>
  );
}
