import { ANALYTICS_SOURCES } from '@socialhub/shared';
import { BarChart3, ExternalLink, History } from 'lucide-react';
import { useId, useState } from 'react';
import { AreaChart } from '../../components/charts/AreaChart.jsx';
import { ChartFrame } from '../../components/charts/ChartFrame.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { buttonClass } from '../../components/ui/buttonClass.js';
import { Callout } from '../../components/ui/Callout.jsx';
import { CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { EmptyState, ErrorState, RowsSkeleton, Skeleton } from '../../components/ui/Feedback.jsx';
import { InsightsArt, PostsArt } from '../../components/ui/illustrations.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { GRADIENT_TONES } from '../../components/ui/tones.js';
import { cn, timeAgo } from '../../lib/utils.js';
import { SimulatedBadge } from '../publishing/PublishingBadges.jsx';
import { safeExternalUrl } from '../publishing/labels.js';
import { controlClass } from './AnalyticsFilters.jsx';
import {
  UNAVAILABLE,
  changeDirection,
  formatChange,
  formatDate,
  formatDay,
  formatNumber,
  isNumber,
  metricLabel,
  platformLabel,
  postCoverageText,
} from './format.js';
import {
  POST_METRICS,
  POST_SORTS,
  missingPermissionsText,
  missingPostNumbersSentence,
} from './labels.js';
import { DayTable, MetricTile, PostThumbnail, SectionCard } from './parts.jsx';
import { PostHistoryDialog } from './PostHistoryDialog.jsx';
import { cleanParams, usePostInsights, usePostsPage } from './useAnalytics.js';

const PAGE_SIZE = 10;
const LONG_DAY = { weekday: 'short', day: 'numeric', month: 'short' };
const quiet = 'text-xs text-slate-500 dark:text-slate-400';
const CHANGE_TONE = {
  up: 'text-emerald-700 dark:text-emerald-400',
  down: 'text-rose-700 dark:text-rose-400',
  flat: 'text-slate-500 dark:text-slate-400',
};

/* ------------------------------------------------------------------ totals and growth */

function TotalsSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton
            key={i}
            className={cn('h-[100px] rounded-xl', i === 4 && 'col-span-2 sm:col-span-1')}
          />
        ))}
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/**
 * The totals of the posts published in the range (each tile also picks the chart's metric) and
 * how the chosen total grew from day to day. A day shows what was known by then: every post's
 * latest reading up to that day, added up. A day before the first reading is a gap.
 */
function Totals({ data, role }) {
  const [metric, setMetric] = useState(POST_METRICS[0]);
  const [table, setTable] = useState(false);
  const label = metricLabel(metric);
  const series = data.series ?? [];
  const points = series.map((point) => ({
    day: point.day,
    value: point.metrics?.[metric] ?? null,
    postsReporting: point.postsReporting,
  }));
  const reported = points.filter((point) => isNumber(point.value)).length;

  let chart;
  if (reported === 0) {
    chart = (
      <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-600 dark:bg-white/[0.03] dark:text-slate-400">
        {label} was not reported for any of these posts, so there is nothing to draw.
      </p>
    );
  } else if (reported < 2) {
    chart = (
      <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-600 dark:bg-white/[0.03] dark:text-slate-400">
        Growth shows here once the numbers have been read on two or more days. A sync reads them,
        and one reading per day is kept.
      </p>
    );
  } else if (table) {
    chart = (
      <DayTable
        caption={`${label} on your posts, total per day`}
        columns={['Day', label, 'Posts with a reading']}
        rows={series.map((point) => ({
          key: point.day,
          cells: [
            formatDay(point.day, LONG_DAY),
            isNumber(point.metrics?.[metric]) ? (
              formatNumber(point.metrics[metric])
            ) : (
              <span className={quiet}>{UNAVAILABLE}</span>
            ),
            formatNumber(point.postsReporting),
          ],
        }))}
      />
    );
  } else {
    chart = (
      <AreaChart
        points={points}
        role={role}
        integer
        height={264}
        label={`${label} on your posts: known for ${reported} of ${points.length} days`}
        seriesLabel={label}
        tooltipRows={(point) => [
          {
            key: 'posts',
            label: 'Posts with a reading',
            value: formatNumber(point.postsReporting),
          },
        ]}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div
        role="group"
        aria-label="Metric"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
      >
        {POST_METRICS.map((key, i) => {
          const total = data.totals?.[key];
          return (
            <MetricTile
              key={key}
              label={metricLabel(key)}
              value={formatNumber(total?.value ?? null, { short: true })}
              hint={postCoverageText(total, data.posts?.published)}
              selected={metric === key}
              role={role}
              onSelect={() => setMetric(key)}
              className={i === POST_METRICS.length - 1 ? 'col-span-2 sm:col-span-1' : undefined}
            />
          );
        })}
      </div>

      <ChartFrame
        title={`${label} on your posts, total per day`}
        note={reported >= 2 ? `Known for ${reported} of ${points.length} days.` : undefined}
        table={table}
        onToggleTable={reported >= 2 ? () => setTable((value) => !value) : undefined}
        footnote={
          reported >= 2
            ? 'Each day adds up the latest reading of every post up to that day, so the line shows how the total grew.'
            : undefined
        }
      >
        {chart}
      </ChartFrame>
    </div>
  );
}

/* ------------------------------------------------------------------ the posts */

/** One number of a post, with how much it changed since the earlier reading under it. */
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
        {direction && (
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
          <span>{post.account.name}</span>
          <span aria-hidden="true">·</span>
          <span>{platformLabel(post.platform)}</span>
          <span aria-hidden="true">·</span>
          <span>{formatDate(post.publishedAt, timeZone)}</span>
          {post.mediaKind === 'VIDEO' && <Badge>Video</Badge>}
          {post.simulated && <SimulatedBadge />}
          {post.metricsSource === ANALYTICS_SOURCES.SIMULATED && (
            <Badge tone="violet">Demo metrics</Badge>
          )}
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
        <p className={cn(quiet, 'col-span-2 sm:col-start-2 sm:row-start-2')}>Not read yet</p>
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

/** The posts of the range, a page at a time, in the order chosen. */
function PostsList({ query, sortBy, onSortChange, page, onPageChange, timeZone, onHistory }) {
  const sortId = useId();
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
    body = <p className={cn(quiet, 'px-5 py-6 sm:px-6')}>No posts on this page.</p>;
  } else {
    body = (
      <ul
        aria-label="Posts"
        aria-busy={query.isPlaceholderData || undefined}
        className={cn(
          'divide-y divide-slate-100 transition-opacity duration-200 dark:divide-white/5',
          query.isPlaceholderData && 'opacity-60',
        )}
      >
        {items.map((post) => (
          <PostRow key={post.id} post={post} timeZone={timeZone} onHistory={onHistory} />
        ))}
      </ul>
    );
  }
  return (
    <div className="border-t border-slate-100 dark:border-white/5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-4 pb-1 sm:px-6">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Posts</h3>
        <div className="flex items-center gap-2">
          <label
            htmlFor={sortId}
            className="text-xs font-medium whitespace-nowrap text-slate-600 dark:text-slate-400"
          >
            Sort by
          </label>
          <select
            id={sortId}
            className={cn(controlClass, 'select-chevron w-44 pr-9')}
            value={sortBy}
            onChange={(event) => onSortChange(event.target.value)}
          >
            {POST_SORTS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {body}
      {!query.error && (
        <Pagination
          page={page}
          pages={query.data?.pages ?? 1}
          total={query.data?.total ?? 0}
          limit={PAGE_SIZE}
          onPageChange={onPageChange}
          noun="posts"
          className="rounded-b-xl"
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ the section */

/**
 * Every post published through SocialHub in the range, with the numbers Meta reported for it,
 * how they changed since the earlier reading, and how the totals grew. One source at a time
 * (Meta, or demo data the person chose, labelled as such). A number Meta did not report reads
 * "Unavailable", never 0; a post nobody has read yet says so once.
 *
 * `params` are the page's API filters; `serverSource` is where this server reads insights from
 * (META, SIMULATED or null when reading them is switched off).
 */
export function PostInsightsSection({ workspaceId, params, serverSource, timeZone = 'UTC' }) {
  const simulated = params.source === ANALYTICS_SOURCES.SIMULATED;
  const role = simulated ? 'simulated' : 'real';
  const [sortBy, setSortBy] = useState(POST_SORTS[0][0]);
  // The page belongs to one set of filters: other filters start again at page 1.
  const filterKey = JSON.stringify(cleanParams(params));
  const [paging, setPaging] = useState({ key: filterKey, page: 1 });
  const page = paging.key === filterKey ? paging.page : 1;
  const [historyPost, setHistoryPost] = useState(null);

  const summary = usePostInsights(workspaceId, params);
  const posts = usePostsPage(workspaceId, {
    ...params,
    page,
    limit: PAGE_SIZE,
    sortBy,
    sortOrder: 'desc',
  });

  const data = summary.data;
  const published = data?.posts?.published ?? 0;
  const withInsights = data?.posts?.withInsights ?? 0;
  const missing = simulated ? [] : (data?.missingPermissions ?? []);

  let body;
  if (summary.error) {
    body = (
      <ErrorState
        error={summary.error}
        onRetry={() => summary.refetch()}
        title="Post insights could not be loaded"
      />
    );
  } else if (summary.isPending) {
    body = <TotalsSkeleton />;
  } else if (published === 0) {
    body = (
      <EmptyState
        layout="inline"
        art={PostsArt}
        tone="neutral"
        title="No posts published in this range"
        description="Posts published through SocialHub show here with their numbers. Choose a longer date range to see earlier posts."
      />
    );
  } else {
    body = (
      <div className="space-y-5">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
          <span>
            Posts published:{' '}
            <span className="font-semibold text-slate-900 tabular-nums dark:text-white">
              {formatNumber(published)}
            </span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {formatNumber(withInsights)} with numbers
            {simulated ? ' (demo)' : ''}
          </span>
          {data.lastFetchedAt && (
            <>
              <span aria-hidden="true">·</span>
              <span>Last read {timeAgo(data.lastFetchedAt)}</span>
            </>
          )}
        </p>
        {missing.length > 0 && (
          <Callout tone="warning" role="note" title="Facebook did not share every number.">
            {missingPermissionsText(missing)}
          </Callout>
        )}
        {withInsights === 0 ? (
          <EmptyState
            layout="inline"
            art={InsightsArt}
            tone="neutral"
            title="No numbers for these posts yet"
            description={missingPostNumbersSentence({ demoView: simulated, serverSource })}
          />
        ) : (
          <Totals data={data} role={role} />
        )}
      </div>
    );
  }

  // The list stands on its own: it stays when only the totals fail.
  const showList = !summary.isPending && (Boolean(summary.error) || published > 0);

  return (
    <SectionCard label="Post insights" fetching={summary.isPlaceholderData}>
      <CardHeader
        icon={BarChart3}
        tone={GRADIENT_TONES.sky}
        title="Post insights"
        description={
          simulated
            ? 'Every post published through SocialHub in this range, with demo numbers made up for testing.'
            : 'Every post published through SocialHub in this range, with the numbers Meta reported for it.'
        }
        action={simulated ? <SimulatedBadge>DEMO</SimulatedBadge> : null}
      />
      <CardBody>{body}</CardBody>
      {showList && (
        <PostsList
          query={posts}
          sortBy={sortBy}
          onSortChange={(value) => {
            setSortBy(value);
            setPaging({ key: filterKey, page: 1 });
          }}
          page={page}
          onPageChange={(next) => setPaging({ key: filterKey, page: next })}
          timeZone={timeZone}
          onHistory={setHistoryPost}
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
