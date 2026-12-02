import { ExternalLink, History, Newspaper } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { buttonClass } from '../../components/ui/buttonClass.js';
import { CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { EmptyState, ErrorState, RowsSkeleton } from '../../components/ui/Feedback.jsx';
import { PostsArt } from '../../components/ui/illustrations.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { GRADIENT_TONES } from '../../components/ui/tones.js';
import { cn } from '../../lib/utils.js';
import { SimulatedBadge } from '../publishing/PublishingBadges.jsx';
import { safeExternalUrl } from '../publishing/labels.js';
import {
  UNAVAILABLE,
  changeDirection,
  formatChange,
  formatDate,
  formatDay,
  formatNumber,
  isNumber,
  metricLabel,
} from '../analytics/format.js';
import { POST_METRICS } from '../analytics/labels.js';
import { PostThumbnail, SectionCard } from '../analytics/parts.jsx';
import { PostHistoryDialog } from '../analytics/PostHistoryDialog.jsx';
import { cleanParams, usePostsPage } from '../analytics/useAnalytics.js';

const PAGE_SIZE = 10;
const SORTS = [
  ['publishedAt', 'Newest'],
  ['views', 'Most views'],
  ['likes', 'Most likes'],
];
const quiet = 'text-xs text-slate-500 dark:text-slate-400';
const CHANGE_TONE = {
  up: 'text-emerald-700 dark:text-emerald-400',
  down: 'text-rose-700 dark:text-rose-400',
  flat: 'text-slate-500 dark:text-slate-400',
};

/** One number of a post, with how much it changed since the earlier reading. */
function MetricCell({ label, value, change, since }) {
  const direction = changeDirection(change);
  return (
    <div className="min-w-0">
      <dt className="text-[11px] leading-4 text-slate-600 dark:text-slate-400">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-1.5 text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
        {isNumber(value) ? (
          formatNumber(value, { short: true })
        ) : (
          <>
            <span aria-hidden="true" className="font-normal text-slate-400 dark:text-slate-500">
              —
            </span>
            <span className="sr-only">{UNAVAILABLE}</span>
          </>
        )}
        {direction && since && (
          <span
            title={`Since ${since}`}
            className={cn('text-xs font-medium', CHANGE_TONE[direction])}
          >
            {formatChange(change)}
            <span className="sr-only"> since {since}</span>
          </span>
        )}
      </dd>
    </div>
  );
}

function PostRow({ post, timeZone, onHistory }) {
  const href = safeExternalUrl(post.url);
  const read = Boolean(post.metricsFetchedAt);
  const since = post.change?.since ? formatDay(post.change.since) : null;
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-3 px-5 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:px-6">
      <PostThumbnail post={post} className="sm:row-span-2" />
      <div className="min-w-0">
        <p className="line-clamp-2 text-sm font-medium break-words text-slate-900 dark:text-white">
          {post.captionPreview || (
            <span className="text-slate-500 italic dark:text-slate-400">No caption</span>
          )}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span>{formatDate(post.publishedAt, timeZone)}</span>
          {post.mediaKind === 'VIDEO' && <Badge>Video</Badge>}
          {post.simulated && <SimulatedBadge />}
        </p>
      </div>
      {read ? (
        <dl className="col-span-2 grid grid-cols-3 gap-x-3 gap-y-2 sm:col-start-2 sm:row-start-2 sm:grid-cols-5">
          {POST_METRICS.map((key) => (
            <MetricCell
              key={key}
              label={metricLabel(key)}
              value={post.metrics?.[key]}
              change={post.change?.metrics?.[key]}
              since={since}
            />
          ))}
        </dl>
      ) : (
        <p className={cn(quiet, 'col-span-2 sm:col-start-2 sm:row-start-2')}>No numbers read yet</p>
      )}
      {(read || href) && (
        <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:col-start-3 sm:row-start-1 sm:justify-end">
          {read && (
            <Button variant="ghost" size="sm" onClick={() => onHistory(post)}>
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              History
              <span className="sr-only">
                {post.captionPreview ? `: ${post.captionPreview}` : ' of this post'}
              </span>
            </Button>
          )}
          {href && (
            <a
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className={buttonClass({ variant: 'secondary', size: 'sm' })}
            >
              View post <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The posts SocialHub published on this Page in the range, with the numbers Meta reported for
 * each, a page at a time. `params` are the dashboard's analytics query (this account, META).
 */
export function PagePostsSection({ workspaceId, params, days, timeZone, composeHref }) {
  const [sortBy, setSortBy] = useState(SORTS[0][0]);
  const filterKey = JSON.stringify(cleanParams(params));
  const [paging, setPaging] = useState({ key: filterKey, page: 1 });
  const page = paging.key === filterKey ? paging.page : 1;
  const [historyPost, setHistoryPost] = useState(null);
  const query = usePostsPage(workspaceId, {
    ...params,
    page,
    limit: PAGE_SIZE,
    sortBy,
    sortOrder: 'desc',
  });
  const items = query.data?.items ?? [];

  let body;
  if (query.error) {
    body = (
      <ErrorState
        error={query.error}
        onRetry={() => query.refetch()}
        title="The posts could not be loaded"
      />
    );
  } else if (query.isPending) {
    body = <RowsSkeleton rows={3} shape="tile" label="Loading posts…" />;
  } else if (items.length === 0) {
    body = (
      <div className="px-5 pb-5 sm:px-6">
        <EmptyState
          layout="inline"
          art={PostsArt}
          tone="neutral"
          title={`No posts in the last ${days} days`}
          description="Posts you publish to this Page through SocialHub show here with their numbers."
          action={
            composeHref ? (
              <ButtonLink to={composeHref} variant="secondary" size="sm">
                Create post
              </ButtonLink>
            ) : null
          }
        />
      </div>
    );
  } else {
    body = (
      <ul
        aria-label="Posts on this Page"
        aria-busy={query.isPlaceholderData || undefined}
        className={cn(
          'divide-y divide-slate-100 border-t border-slate-100 transition-opacity duration-200 dark:divide-white/5 dark:border-white/5',
          query.isPlaceholderData && 'opacity-60',
        )}
      >
        {items.map((post) => (
          <PostRow key={post.id} post={post} timeZone={timeZone} onHistory={setHistoryPost} />
        ))}
      </ul>
    );
  }

  return (
    <SectionCard label="Posts on this Page">
      <CardHeader
        icon={Newspaper}
        tone={GRADIENT_TONES.violet}
        title="Posts on this Page"
        description={`Published through SocialHub in the last ${days} days.`}
      />
      <CardBody className="pb-3">
        <SegmentedControl
          label="Sort posts"
          options={SORTS}
          value={sortBy}
          onChange={(value) => {
            setSortBy(value);
            setPaging({ key: filterKey, page: 1 });
          }}
          size="sm"
        />
      </CardBody>
      {body}
      {!query.error && items.length > 0 && (
        <Pagination
          page={page}
          pages={query.data?.pages ?? 1}
          total={query.data?.total ?? 0}
          limit={PAGE_SIZE}
          onPageChange={(next) => setPaging({ key: filterKey, page: next })}
          noun="posts"
          className="rounded-b-xl"
        />
      )}
      <PostHistoryDialog
        workspaceId={workspaceId}
        post={historyPost}
        source={params.source}
        timeZone={timeZone}
        onClose={() => setHistoryPost(null)}
      />
    </SectionCard>
  );
}
