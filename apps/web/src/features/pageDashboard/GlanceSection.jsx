import { ANALYTICS_METRICS } from '@socialhub/shared';
import { Gauge } from 'lucide-react';
import { CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { GRADIENT_TONES } from '../../components/ui/tones.js';
import { UNAVAILABLE, formatNumber, formatSigned, isNumber } from '../analytics/format.js';
import { Figure, SectionCard } from '../analytics/parts.jsx';

function GlanceSkeleton() {
  return (
    <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-[92px] rounded-xl" />
      ))}
    </div>
  );
}

/**
 * The Page's headline figures for the range: followers and their growth, views, reach and
 * engagement (from Meta), and how many posts SocialHub published. A figure Meta did not
 * report reads "Unavailable", never 0.
 */
export function GlanceSection({ overview, postInsights, days }) {
  const metrics = overview.data?.insights?.metrics ?? {};
  const value = (key) => metrics[key]?.value ?? null;
  const published = postInsights.data?.posts?.published;

  let body;
  if (overview.error) {
    body = (
      <ErrorState
        error={overview.error}
        onRetry={() => overview.refetch()}
        title="These figures could not be loaded"
      />
    );
  } else if (overview.isPending) {
    body = <GlanceSkeleton />;
  } else {
    const figures = [
      {
        key: 'followers',
        label: 'Followers',
        value: formatNumber(value('followers'), { short: true }),
        hint: isNumber(value('followers')) ? 'Latest reported' : null,
      },
      {
        key: 'followerGrowth',
        label: 'Follower growth',
        value: formatSigned(value('followerGrowth')),
        hint: isNumber(value('followerGrowth')) ? `In the last ${days} days` : null,
      },
      { key: 'views', label: 'Views', value: formatNumber(value('views'), { short: true }) },
      {
        key: 'reach',
        label: 'Reach',
        value: formatNumber(value('reach'), { short: true }),
        hint: isNumber(value('reach')) ? ANALYTICS_METRICS.reach.rangeLabel : null,
      },
      {
        key: 'engagement',
        label: 'Engagement',
        value: formatNumber(value('engagement'), { short: true }),
      },
      {
        key: 'published',
        label: 'Posts published',
        value: postInsights.error ? UNAVAILABLE : formatNumber(published ?? null),
        hint: postInsights.error
          ? 'Could not be loaded'
          : isNumber(published)
            ? 'Through SocialHub'
            : null,
      },
    ];
    body = (
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-slate-200/80 ring-1 ring-slate-200/80 sm:grid-cols-3 dark:bg-white/[0.08] dark:ring-white/[0.08]">
        {figures.map((figure) => (
          <Figure key={figure.key} label={figure.label} value={figure.value} hint={figure.hint} />
        ))}
      </div>
    );
  }

  return (
    <SectionCard label="At a glance" fetching={overview.isPlaceholderData}>
      <CardHeader
        icon={Gauge}
        tone={GRADIENT_TONES.teal}
        title="At a glance"
        description={`The last ${days} days, as Facebook reported them.`}
      />
      <CardBody>{body}</CardBody>
    </SectionCard>
  );
}
