import { REVIEW_STATES } from '@socialhub/shared';
import { CircleCheck, MessageSquareWarning, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { FormError, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { timeAgo } from '../../lib/utils.js';
import { REVIEW_LABELS, useReviewActions } from './api.js';

const NOTE_MAX = 1000;
const TONES = {
  [REVIEW_STATES.PENDING]: 'warning',
  [REVIEW_STATES.CHANGES_REQUESTED]: 'danger',
  [REVIEW_STATES.APPROVED]: 'success',
};

const firstMessage = (error) =>
  Object.values(error?.details?.fields ?? {})[0] ?? error?.message ?? 'Please try again.';

/** A text box in a dialog: a note for the reviewer, or what should change. */
function TextDialog({
  title,
  description,
  label,
  hint,
  confirmLabel,
  required = false,
  onSubmit,
  onClose,
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async () => {
    if (busy || (required && !text.trim())) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(text.trim());
      onClose();
    } catch (err) {
      setError(firstMessage(err));
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      dismissible={!busy}
      size="sm"
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy} disabled={required && !text.trim()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <Textarea
        label={label}
        hint={hint}
        rows={4}
        maxLength={NOTE_MAX}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
      />
      {error && (
        <div className="mt-3">
          <FormError message={error} />
        </div>
      )}
    </Modal>
  );
}

/**
 * "Send for review": saves the draft (`prepare` resolves to its id), then sends it to the
 * workspace's reviewers with an optional note.
 */
export function SendForReviewDialog({ workspaceId, prepare, onSent, onClose }) {
  const { request } = useReviewActions(workspaceId);
  return (
    <TextDialog
      title="Send for review"
      description="An owner or admin checks the post, then publishes it or asks for changes. You can keep editing it meanwhile."
      label="Note for the reviewer (optional)"
      hint="For example: when it should go out, or what to check."
      confirmLabel="Send for review"
      onSubmit={async (note) => {
        const draftId = await prepare();
        const { contentPackage } = await request.mutateAsync({ draftId, note });
        toast.success('Sent for review', {
          description: 'You will see here when it is approved or needs changes.',
        });
        onSent?.(contentPackage);
      }}
      onClose={onClose}
    />
  );
}

/**
 * Where the open draft is in review, and what the person can do about it: reviewers approve it
 * or ask for changes; its author can take it out of review.
 *
 *  - `draft`: the open team draft (server.draft), with `version`; `review` is its current
 *    review (the parent keeps the latest answer: useDraftReview), `onChange(contentPackage)`
 *    gets the draft as each action left it.
 *  - `dirty`: the composer has unsaved changes. A reviewer approves what is saved, so they
 *    save first.
 *  - `canReview`: the person may publish in this workspace (owners and admins, and editors when
 *    approval is not required).
 */
export function ReviewBanner({ workspaceId, draft, review, onChange, dirty, canReview, userId }) {
  const { decide, withdraw } = useReviewActions(workspaceId);
  const [asking, setAsking] = useState(false);
  if (!draft || !review) return null;

  const mine = review.requestedBy?.id === userId;
  const open = review.state !== REVIEW_STATES.APPROVED;
  const after =
    (verb) =>
    ({ contentPackage }) => {
      onChange(contentPackage);
      toast.success(verb);
    };
  const approve = () =>
    decide
      .mutateAsync({ draftId: draft.id, decision: 'APPROVE', version: draft.version })
      .then(after('Approved'))
      .catch((err) =>
        toast.error('The draft was not approved', { description: firstMessage(err) }),
      );
  const takeBack = () =>
    withdraw
      .mutateAsync({ draftId: draft.id })
      .then(after('Taken out of review'))
      .catch((err) => toast.error('Nothing changed', { description: firstMessage(err) }));

  const who = (person) => person?.name ?? 'Someone';
  let text;
  if (review.state === REVIEW_STATES.PENDING) {
    text = `${mine ? 'You' : who(review.requestedBy)} sent it ${timeAgo(review.requestedAt)}.`;
  } else if (review.state === REVIEW_STATES.CHANGES_REQUESTED) {
    text = `${who(review.reviewedBy)} asked for changes ${timeAgo(review.reviewedAt)}. ${
      canReview ? '' : 'Make them, then send it for review again.'
    }`.trim();
  } else {
    text = `${who(review.reviewedBy)} approved it ${timeAgo(review.reviewedAt)}.${
      canReview ? ' Publish it when you are ready.' : ''
    }`;
  }

  return (
    <>
      <Callout
        as="section"
        aria-label="Review"
        tone={TONES[review.state]}
        title={`${REVIEW_LABELS[review.state]}.`}
        className="mb-6"
        action={
          <div className="flex flex-wrap justify-end gap-2">
            {canReview && open && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={decide.isPending}
                  onClick={() => setAsking(true)}
                >
                  <MessageSquareWarning className="h-3.5 w-3.5" aria-hidden="true" />
                  Ask for changes
                </Button>
                <Button
                  size="sm"
                  loading={decide.isPending}
                  disabled={dirty}
                  title={
                    dirty
                      ? 'Save your changes first: the saved draft is what you approve'
                      : undefined
                  }
                  onClick={approve}
                >
                  <CircleCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Approve
                </Button>
              </>
            )}
            {(mine || !canReview) && open && (
              <Button size="sm" variant="ghost" loading={withdraw.isPending} onClick={takeBack}>
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                Take out of review
              </Button>
            )}
          </div>
        }
      >
        {text}
        {review.note && (
          <span className="mt-1 block">
            <span className="font-medium">Note from {mine ? 'you' : who(review.requestedBy)}:</span>{' '}
            “{review.note}”
          </span>
        )}
        {review.comment && (
          <span className="mt-1 block">
            <span className="font-medium">{who(review.reviewedBy)}:</span> “{review.comment}”
          </span>
        )}
        {canReview && open && dirty && (
          <span className="mt-1 block text-xs">Save your changes to approve this draft.</span>
        )}
      </Callout>
      {asking && (
        <TextDialog
          title="Ask for changes"
          description="The author sees your comment on the draft and on their home screen."
          label="What should change"
          confirmLabel="Send back"
          required
          onSubmit={async (comment) => {
            const result = await decide.mutateAsync({
              draftId: draft.id,
              decision: 'REQUEST_CHANGES',
              comment,
              version: draft.version,
            });
            after('Sent back with your comment')(result);
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
