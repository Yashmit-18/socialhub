import { LineChart } from 'lucide-react';
import { useState } from 'react';
import { AreaChart } from '../../components/charts/AreaChart.jsx';
import { ChartFrame } from '../../components/charts/ChartFrame.jsx';
import { CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { GRADIENT_TONES } from '../../components/ui/tones.js';
import { UNAVAILABLE, formatDay, formatNumber, isNumber } from '../analytics/format.js';
import { DayTable, SectionCard } from '../analytics/parts.jsx';

const METRICS = [
  ['followers', 'Followers'],
  ['views', 'Views'],
  ['reach', 'Reach'],
  ['engagement', 'Engagement'],
];
const LONG_DAY = { weekday: 'short', day: 'numeric', month: 'short' };

/**
 * One chart of the Page's daily figures from the trends series, with a switch for the metric.
 * A day Meta did not report is a gap in the line, never a 0.
 */
export function GrowthSection({ trends }) {
  const [metric, setMetric] = useState('followers');
  const [table, setTable] = useState(false);
  const label = METRICS.find(([key]) => key === metric)[1];
  const series = trends.data?.insights?.series ?? [];
  const points = series.map((point) => ({
    day: point.day,
    value: point.metrics?.[metric] ?? null,
  }));
  const reported = points.filter((point) => isNumber(point.value)).length;

  let body;
  if (trends.error) {
    body = (
      <ErrorState
        error={trends.error}
        onRetry={() => trends.refetch()}
        title="The chart could not be loaded"
      />
    );
  } else if (trends.isPending) {
    body = <Skeleton className="h-64 rounded-xl" />;
  } else {
    body = (
      <ChartFrame
        title={`${label} per day`}
        note={reported > 0 ? `Reported for ${reported} of ${points.length} days.` : undefined}
        table={table}
        onToggleTable={reported > 0 ? () => setTable((value) => !value) : undefined}
      >
        {reported === 0 ? (
          <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-600 dark:bg-white/[0.03] dark:text-slate-400">
            Facebook has not reported {label.toLowerCase()} for any day in this range yet, so there
            is nothing to draw.
          </p>
        ) : table ? (
          <DayTable
            caption={`${label} per day`}
            columns={['Day', label]}
            rows={series.map((point) => ({
              key: point.day,
              cells: [
                formatDay(point.day, LONG_DAY),
                isNumber(point.metrics?.[metric]) ? (
                  formatNumber(point.metrics[metric])
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">{UNAVAILABLE}</span>
                ),
              ],
            }))}
          />
        ) : (
          <AreaChart
            points={points}
            role="real"
            integer
            height={264}
            label={`${label}: reported for ${reported} of ${points.length} days`}
            seriesLabel={label}
          />
        )}
      </ChartFrame>
    );
  }

  return (
    <SectionCard label="Growth" fetching={trends.isPlaceholderData}>
      <CardHeader
        icon={LineChart}
        tone={GRADIENT_TONES.sky}
        title="Growth"
        description="How the Page changed from day to day."
      />
      <CardBody className="space-y-4">
        <SegmentedControl
          label="Chart metric"
          options={METRICS}
          value={metric}
          onChange={setMetric}
          size="sm"
        />
        {body}
      </CardBody>
    </SectionCard>
  );
}
