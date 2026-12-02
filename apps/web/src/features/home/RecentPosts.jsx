import { ANALYTICS_SOURCES } from '@socialhub/shared';
import { ArrowRight, Newspaper, SquarePen } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { ButtonLink } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { cn } from '../../lib/utils.js';
import { formatDate, formatNumber, isNumber, platformLabel } from '../analytics/format.js';
import { PostThumbnail } from '../analytics/parts.jsx';
import { SimulatedBadge } from '../publishing/PublishingBadges.jsx';

export const RECENT_POSTS_LIMIT = 5;

const METRICS = [
  ['views', 'Views'],
  ['likes', 'Likes'],
  ['comments', 'Comments'],
];

/** One number of a post; a number the platform did not report reads "—", never 0. */
function Metric({ label, value }) {
  const known = isNumber(value);
  return (
    <div className="min-w-0 rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-white/[0.04]">
      <dt className="text-[11px] leading-4 text-slate-600 dark:text-slate-400">{label}</dt>
      <dd
        className={cn(
          'text-sm font-semibold tabular-nums',
          known ? 'text-slate-900 dark:text-white' : 'text-slate-400 dark:text-slate-500',
        )}
      >
        {known ? (
          formatNumber(value, { short: true })
        ) : (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Unavailable</span>
          </>
        )}
      </dd>
    </div>
  );
}

function PostRow({ post, timeZone }) {
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <PostThumbnail post={post} />
        <div className="min-w-0">
          <p className="line-clamp-2 text-sm font-medium break-words text-slate-900 dark:text-white">
            {post.captionPreview || (
              <span className="text-slate-500 italic dark:text-slate-400">No caption</span>
            )}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
            <span className="min-w-0 break-words">{post.account?.name}</span>
            <span aria-hidden="true">·</span>
            <span>{platformLabel(post.platform)}</span>
            <span aria-hidden="true">·</span>
            <span>{formatDate(post.publishedAt, timeZone)}</span>
            {post.simulated && <SimulatedBadge />}
            {post.metricsSource === ANALYTICS_SOURCES.SIMULATED && (
              <Badge tone="violet">Demo metrics</Badge>
            )}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 sm:w-64 sm:shrink-0">
        {METRICS.map(([key, label]) => (
          <Metric key={key} label={label} value={post.metrics?.[key]} />
        ))}
      </dl>
    </li>
  );
}

function PostsSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-5">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-start gap-3">
          <Skeleton className="h-14 w-14 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className={cn('h-3.5', i % 2 ? 'w-1/2' : 'w-3/5')} />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The latest posts published through SocialHub (last 30 days, the analytics default) with the
 * numbers the platform reported for them.
 */
export function RecentPosts({ base, posts, timeZone, canCreate }) {
  const items = posts.data?.items ?? [];
  let body;
  if (posts.error) {
    body = (
      <ErrorState title="Couldn’t load recent posts" error={posts.error} onRetry={posts.refetch} />
    );
  } else if (posts.isPending) {
    body = <PostsSkeleton />;
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon={Newspaper}
        title="No posts yet"
        description="Posts you publish through SocialHub show up here with their views, likes and comments."
        action={
          canCreate ? (
            <ButtonLink to={`${base}/compose`} variant="secondary" size="sm">
              <SquarePen className="h-4 w-4" aria-hidden="true" /> Create post
            </ButtonLink>
          ) : undefined
        }
        className="py-8"
      />
    );
  } else {
    body = (
      <>
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {items.map((post) => (
            <PostRow key={post.id} post={post} timeZone={timeZone} />
          ))}
        </ul>
        <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
          “—” means Facebook or Instagram has not reported that number.
        </p>
      </>
    );
  }

  return (
    <Card aria-labelledby="home-posts">
      <CardHeader
        icon={Newspaper}
        iconTone="brand"
        titleId="home-posts"
        title="Recent posts"
        description="Published through SocialHub in the last 30 days."
      />
      <CardBody>{body}</CardBody>
      <CardFooter className="justify-start">
        <ButtonLink to={`${base}/analytics`} variant="ghost" size="sm">
          See all insights <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </ButtonLink>
      </CardFooter>
    </Card>
  );
}
