import { CLIENT_REVIEW_DECISIONS, CLIENT_REVIEW_LIMITS } from '@socialhub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MessageSquareText, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { Logo } from '../../components/ui/Brand.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Spinner } from '../../components/ui/Feedback.jsx';
import { FormError, Input, Textarea } from '../../components/ui/Field.jsx';
import { usePageTitle } from '../../hooks/usePageTitle.js';
import { api, resolveApiLink } from '../../lib/api.js';
import { cn, storage } from '../../lib/utils.js';
import { formatInZone } from '../publishing/schedule.js';

const NAME_KEY = 'sh-client-review-name';
const D = CLIENT_REVIEW_DECISIONS;
const STATE_TEXT = {
  SCHEDULED: null,
  PUBLISHED: 'Already published',
  CANCELLED: 'Cancelled by the team',
  NOT_POSTED: 'Not posted',
};

const readName = () => storage.get(NAME_KEY) ?? '';

function FeedbackLine({ feedback }) {
  if (!feedback) return null;
  const approved = feedback.decision === D.APPROVED;
  return (
    <p
      className={cn(
        'flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-sm',
        approved
          ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200'
          : 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100',
      )}
    >
      {approved ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      ) : (
        <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      <span>
        <span className="font-medium">
          {approved ? `Approved by ${feedback.name}` : `${feedback.name} asked for changes`}
        </span>
        {feedback.comment && <span className="block whitespace-pre-wrap">{feedback.comment}</span>}
      </span>
    </p>
  );
}

function PostCard({ post, timeZone, name, onAnswer, sending, error }) {
  const [comment, setComment] = useState('');
  const [asking, setAsking] = useState(false);
  const stateText = STATE_TEXT[post.state];
  const open = post.state === 'SCHEDULED';
  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-white/10 dark:bg-white/[0.03]">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900 dark:text-white">
          {post.scheduledAt ? formatInZone(post.scheduledAt, timeZone) : 'No time set'}
        </p>
        <p className="text-xs text-muted">{post.accounts.map((a) => a.name).join(', ')}</p>
      </div>
      {post.media.length > 0 && (
        <div
          className={cn('mb-3 grid gap-2', post.media.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}
        >
          {post.media.map((m) =>
            m.kind === 'VIDEO' ? (
              <video
                key={m.url}
                src={resolveApiLink(m.url) ?? m.url}
                controls
                preload="metadata"
                className="w-full rounded-xl bg-slate-100"
              />
            ) : (
              <img
                key={m.url}
                src={resolveApiLink(m.url) ?? m.url}
                alt=""
                loading="lazy"
                className="max-h-96 w-full rounded-xl object-cover"
              />
            ),
          )}
        </div>
      )}
      <p
        dir="auto"
        className="text-sm leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-100"
      >
        {post.caption}
      </p>
      <div className="mt-4 space-y-3">
        {stateText && (
          <Callout tone="info" size="sm">
            {stateText}
          </Callout>
        )}
        <FeedbackLine feedback={post.feedback} />
        {open && (
          <>
            {asking && (
              <Textarea
                label="What should change?"
                rows={3}
                maxLength={CLIENT_REVIEW_LIMITS.COMMENT_MAX}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            )}
            {error && <FormError message={error} />}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={!name.trim() || sending}
                onClick={() =>
                  onAnswer({ decision: D.APPROVED, comment: asking ? comment.trim() : '' })
                }
              >
                <ThumbsUp className="h-4 w-4" aria-hidden="true" />
                Approve
              </Button>
              {asking ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!name.trim() || !comment.trim() || sending}
                  onClick={() =>
                    onAnswer({ decision: D.CHANGES_REQUESTED, comment: comment.trim() })
                  }
                >
                  Send the changes
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={sending}
                  onClick={() => setAsking(true)}
                >
                  <MessageSquareText className="h-4 w-4" aria-hidden="true" />
                  Request changes
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * The client's side of a review link (/review/:token, no sign-in). Shows the posts the team
 * shared and lets the client approve each one or ask for changes. Nothing here publishes.
 */
export default function ClientReviewPage() {
  const { token } = useParams();
  const queryClient = useQueryClient();
  const [name, setName] = useState(readName);
  const [errors, setErrors] = useState({});
  const key = ['client-review', token];
  const view = useQuery({
    queryKey: key,
    queryFn: () => api.get(`/client-review/${encodeURIComponent(token)}`, { auth: false }),
    retry: false,
  });
  usePageTitle(view.data ? `Review: ${view.data.workspace.name}` : 'Review posts');
  const answer = useMutation({
    mutationFn: ({ jobId, ...body }) =>
      api.post(
        `/client-review/${encodeURIComponent(token)}/feedback`,
        { jobId, ...body, name: name.trim() },
        { auth: false },
      ),
  });

  const send = (jobId, body) => {
    storage.set(NAME_KEY, name.trim());
    setErrors((current) => ({ ...current, [jobId]: null }));
    answer.mutate(
      { jobId, ...body },
      {
        onSuccess: ({ feedback }) =>
          queryClient.setQueryData(key, (old) =>
            old
              ? { ...old, posts: old.posts.map((p) => (p.id === jobId ? { ...p, feedback } : p)) }
              : old,
          ),
        onError: (error) => setErrors((current) => ({ ...current, [jobId]: error.message })),
      },
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <header className="border-b border-slate-200 bg-white px-4 py-3 dark:border-white/10 dark:bg-slate-900">
        <div className="mx-auto flex max-w-2xl items-center">
          <Logo />
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-8">
        {view.isPending ? (
          <Spinner label="Loading the posts" />
        ) : view.isError ? (
          <Callout tone="warning" title="This link does not work">
            {view.error?.status === 404 || view.error?.status === 422
              ? 'It may have expired or been switched off. Ask the person who sent it for a new one.'
              : 'The posts could not be loaded. Please try again in a moment.'}
          </Callout>
        ) : (
          <>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Posts from {view.data.workspace.name} for your review
            </h1>
            <p className="mt-1 text-sm text-muted">
              Shared by {view.data.sharedBy} for {view.data.label}. Approve each post, or say what
              should change. The link works until{' '}
              {formatInZone(view.data.expiresAt, view.data.workspace.timezone, { weekday: false })}.
            </p>
            <div className="mt-5 max-w-xs">
              <Input
                label="Your name"
                maxLength={CLIENT_REVIEW_LIMITS.NAME_MAX}
                value={name}
                onChange={(e) => setName(e.target.value)}
                hint="Shown to the team with your answers."
              />
            </div>
            {view.data.posts.length === 0 ? (
              <p className="mt-6 text-sm text-muted">There are no posts to review any more.</p>
            ) : (
              <ul className="mt-6 space-y-4" aria-label="Posts to review">
                {view.data.posts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    timeZone={view.data.workspace.timezone}
                    name={name}
                    sending={answer.isPending && answer.variables?.jobId === post.id}
                    error={errors[post.id]}
                    onAnswer={(body) => send(post.id, body)}
                  />
                ))}
              </ul>
            )}
            <p className="mt-8 text-xs text-muted">
              Your answers and name go to {view.data.workspace.name}&apos;s team on SocialHub.
              Nothing is published from this page.
            </p>
          </>
        )}
      </main>
    </div>
  );
}
