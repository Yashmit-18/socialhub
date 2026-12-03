import { ANALYTICS_SOURCES } from '@socialhub/shared';
import { Clock } from 'lucide-react';
import { CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { InsightsArt } from '../../components/ui/illustrations.jsx';
import { GRADIENT_TONES } from '../../components/ui/tones.js';
import { cn } from '../../lib/utils.js';
import { SimulatedBadge } from '../publishing/PublishingBadges.jsx';
import { formatNumber, metricLabel } from './format.js';
import { SectionCard } from './parts.jsx';
import { useBestTimes } from './useAnalytics.js';

const WEEKDAY_NAMES = Object.freeze([
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]);

const pad = (n) => String(n).padStart(2, '0');
/** "18:00–21:00" for a slot starting at 18. */
const slotLabel = (startHour, hours = 3) =>
  `${pad(startHour)}:00–${pad((startHour + hours) % 24)}:00`;
const postsText = (n) => (n === 1 ? '1 post' : `${n} posts`);
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/** One row per weekday or time slot: a bar for its average, and how many posts it is from. */
function Bars({ title, rows, best, labelOf }) {
  const max = Math.max(0, ...rows.map((r) => r.average ?? 0));
  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">{title}</h3>
      <ul className="space-y-1.5">
        {rows.map((row) => {
          const isBest = best === row;
          const width = max > 0 && row.average ? Math.max(2, (row.average / max) * 100) : 0;
          return (
            <li key={labelOf(row)} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3">
              <span
                className={cn(
                  'text-sm text-slate-600 dark:text-slate-300',
                  isBest && 'font-semibold text-slate-900 dark:text-white',
                )}
              >
                {labelOf(row)}
              </span>
              <span className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">
                <span
                  className={cn(
                    'block h-full rounded-full',
                    isBest ? 'bg-emerald-500' : 'bg-brand-400/70',
                  )}
                  style={{ width: `${width}%` }}
                />
              </span>
              <span className="w-28 text-right text-xs text-slate-500 tabular-nums">
                {row.posts
                  ? `${formatNumber(Math.round(row.average))} avg · ${postsText(row.posts)}`
                  : 'No posts'}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Suggestion({ data }) {
  const metric = lower(metricLabel(data.metric));
  const { weekday, slot } = data.best ?? {};
  if (!weekday && !slot) {
    return (
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Nothing to compare yet: no two days, and no two times of day, have at least two posts each.
        Post on different days and at different times, and SocialHub will show which works best.
      </p>
    );
  }
  const parts = [];
  if (weekday) parts.push(WEEKDAY_NAMES[weekday.weekday]);
  if (slot) parts.push(slotLabel(slot.startHour));
  const lift = slot?.liftPercent ?? weekday?.liftPercent;
  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 dark:border-emerald-400/20 dark:bg-emerald-500/10">
      <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
        Your best time so far
      </p>
      <p className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-white">
        {parts.join(', ')}
      </p>
      {lift > 0 && (
        <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
          Posts then got {lift}% more {metric} than your average.
        </p>
      )}
    </div>
  );
}

/**
 * Best time to post: the workspace's own published posts in the range, grouped by weekday and
 * by time of day (in the workspace time zone), with the average of one metric. Nothing is
 * suggested until the server says there are enough posts with numbers.
 */
export function BestTimesSection({ workspaceId, params }) {
  const simulated = params.source === ANALYTICS_SOURCES.SIMULATED;
  const query = useBestTimes(workspaceId, params);
  const data = query.data;

  let body;
  if (query.error) {
    body = (
      <ErrorState
        error={query.error}
        onRetry={() => query.refetch()}
        title="Best times could not be worked out"
      />
    );
  } else if (query.isPending) {
    body = (
      <div aria-hidden="true" className="space-y-3">
        <Skeleton className="h-16 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    );
  } else if (!data.enough) {
    body = (
      <EmptyState
        layout="inline"
        art={InsightsArt}
        tone="neutral"
        title="Not enough posts with numbers yet"
        description={`SocialHub suggests a time once ${data.minPosts} posts have numbers from ${
          simulated ? 'the demo' : 'Facebook'
        }. So far: ${data.posts.withData} of ${data.posts.published} published ${
          data.posts.published === 1 ? 'post' : 'posts'
        } in this range. Choose a longer date range, or sync insights.`}
      />
    );
  } else {
    const bestWeekday = data.weekdays.find((w) => w.weekday === data.best?.weekday?.weekday);
    const bestSlot = data.slots.find((s) => s.slot === data.best?.slot?.slot);
    body = (
      <div className="space-y-6">
        <Suggestion data={data} />
        <div className="grid gap-6 lg:grid-cols-2">
          <Bars
            title="By day of the week"
            rows={data.weekdays}
            best={bestWeekday}
            labelOf={(row) => WEEKDAY_NAMES[row.weekday]}
          />
          <Bars
            title="By time of day"
            rows={data.slots}
            best={bestSlot}
            labelOf={(row) => slotLabel(row.startHour)}
          />
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Average {lower(metricLabel(data.metric))} per post, from {data.posts.withData} of your
          posts, by when they were published ({data.range.timeZone} time). This is what worked for
          your Pages so far, not a guarantee.
        </p>
      </div>
    );
  }

  return (
    <SectionCard label="Best time to post" fetching={query.isPlaceholderData}>
      <CardHeader
        icon={Clock}
        tone={GRADIENT_TONES.teal}
        title="Best time to post"
        description="When your posts got the most response, worked out from your own results."
        action={simulated ? <SimulatedBadge>DEMO</SimulatedBadge> : null}
      />
      <CardBody>{body}</CardBody>
    </SectionCard>
  );
}
