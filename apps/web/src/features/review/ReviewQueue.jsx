import { PERMISSIONS, REVIEW_STATES } from '@socialhub/shared';
import { ArrowRight, ClipboardCheck } from 'lucide-react';
import { ButtonLink } from '../../components/ui/Button.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { timeAgo } from '../../lib/utils.js';
import { REVIEW_LABELS, REVIEW_TONES, useReviewQueue } from './api.js';

const preview = (draft) => {
  const text = (draft.caption ?? '').trim();
  return text ? [...text].slice(0, 120).join('') : 'No caption yet';
};

function Row({ draft, href, actionLabel, detail }) {
  const review = draft.review;
  return (
    <li
      className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6"
      data-testid={`review-${draft.id}`}
    >
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-medium text-slate-900 dark:text-white">
          {preview(draft)}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          <Badge tone={REVIEW_TONES[review.state]}>{REVIEW_LABELS[review.state]}</Badge>
          {detail}
        </p>
      </div>
      <ButtonLink to={href} variant="secondary" size="sm" className="self-start sm:self-center">
        {actionLabel} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </ButtonLink>
    </li>
  );
}

/**
 * The home screen's review work: drafts waiting for the person's review (when they may publish),
 * and their own drafts that came back with changes asked for. Nothing when there is none.
 */
export function ReviewQueue({ userId }) {
  const { workspace, can } = useWorkspace();
  const reviewer = can(PERMISSIONS.CONTENT_PUBLISH);
  const author = can(PERMISSIONS.CONTENT_CREATE);
  const pending = useReviewQueue(workspace.id, REVIEW_STATES.PENDING, { enabled: reviewer });
  const changes = useReviewQueue(workspace.id, REVIEW_STATES.CHANGES_REQUESTED, {
    enabled: author,
  });
  const compose = (draft) => `/w/${workspace.slug}/compose?draft=${draft.id}`;

  const toReview = reviewer ? (pending.data?.items ?? []) : [];
  const toFix = author
    ? (changes.data?.items ?? []).filter((draft) => draft.review?.requestedBy?.id === userId)
    : [];
  if (toReview.length === 0 && toFix.length === 0) return null;

  return (
    <Card aria-labelledby="home-reviews">
      <CardHeader
        icon={ClipboardCheck}
        iconTone="warning"
        titleId="home-reviews"
        title="Reviews"
        description={
          toReview.length
            ? `${toReview.length} ${toReview.length === 1 ? 'post is' : 'posts are'} waiting for your review`
            : 'Your posts that need changes'
        }
      />
      <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-white/5 dark:border-white/5">
        {toReview.map((draft) => (
          <Row
            key={draft.id}
            draft={draft}
            href={compose(draft)}
            actionLabel="Review"
            detail={
              <span>
                From {draft.review.requestedBy?.name ?? 'a teammate'}{' '}
                {timeAgo(draft.review.requestedAt)}
                {draft.review.note ? ` · “${draft.review.note}”` : ''}
              </span>
            }
          />
        ))}
        {toFix.map((draft) => (
          <Row
            key={draft.id}
            draft={draft}
            href={compose(draft)}
            actionLabel="Make changes"
            detail={
              <span>
                {draft.review.reviewedBy?.name ?? 'A reviewer'}: “{draft.review.comment}”
              </span>
            }
          />
        ))}
      </ul>
    </Card>
  );
}
