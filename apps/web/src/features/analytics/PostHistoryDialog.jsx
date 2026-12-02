import { ANALYTICS_SOURCES } from '@socialhub/shared';
import { useState } from 'react';
import { AreaChart } from '../../components/charts/AreaChart.jsx';
import { ChartFrame } from '../../components/charts/ChartFrame.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { InsightsArt } from '../../components/ui/illustrations.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { timeAgo } from '../../lib/utils.js';
import { SimulatedBadge } from '../publishing/PublishingBadges.jsx';
import {
  formatChange,
  formatDate,
  formatDay,
  formatNumber,
  metricLabel,
  platformLabel,
} from './format.js';
import { POST_METRICS } from './labels.js';
import { DayTable } from './parts.jsx';
import { historyPoints, historyRows, reportedMetrics } from './postData.js';
import { usePostHistory } from './useAnalytics.js';

const LONG_DAY = { weekday: 'short', day: 'numeric', month: 'short' };
const quiet = 'text-xs text-slate-500 dark:text-slate-400';

function HistorySkeleton() {
  return (
    <div>
      <p role="status" className="sr-only">
        Loading the history…
      </p>
      <div aria-hidden="true" className="space-y-4">
        <Skeleton className="h-8 w-64 max-w-full rounded-lg" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
    </div>
  );
}

/**
 * The saved readings of one post: the lifetime total of one metric on each day it was read. A
 * day without a reading is a gap in the line, never a 0.
 */
function HistoryBody({ history, simulated }) {
  const [chosen, setChosen] = useState(null);
  const [table, setTable] = useState(false);

  if (history.isPending) return <HistorySkeleton />;
  if (history.error) {
    return (
      <ErrorState
        error={history.error}
        onRetry={() => history.refetch()}
        title="The history could not be loaded"
      />
    );
  }

  const series = history.data?.series ?? [];
  const available = reportedMetrics(series, POST_METRICS);
  if (available.length === 0) {
    return (
      <EmptyState
        layout="inline"
        art={InsightsArt}
        tone="neutral"
        title="No readings yet"
        description="The numbers of this post have not been read yet. A sync reads them, and one reading per day is kept."
      />
    );
  }

  const metric = available.includes(chosen) ? chosen : available[0];
  const label = metricLabel(metric);
  const points = historyPoints(series, metric);
  const rows = historyRows(series, metric);
  const latest = series.at(-1)?.fetchedAt;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <SegmentedControl
          label="Metric"
          size="sm"
          value={metric}
          onChange={setChosen}
          options={available.map((key) => [key, metricLabel(key)])}
        />
        {simulated && <SimulatedBadge>DEMO</SimulatedBadge>}
        <p className={quiet}>
          {formatNumber(series.length)} {series.length === 1 ? 'reading' : 'readings'} saved
          {latest ? `, the latest ${timeAgo(latest)}` : ''}
        </p>
      </div>

      <ChartFrame
        title={`${label}, total on each day read`}
        note={`${rows.length} of ${points.length} days read.`}
        table={table}
        onToggleTable={() => setTable((value) => !value)}
        footnote={
          rows.length < 2
            ? 'One reading so far. Growth shows once the numbers have been read on two or more days.'
            : 'The total since the post was published, as it stood on each day it was read.'
        }
      >
        {table ? (
          <DayTable
            caption={`${label} on each day read`}
            columns={['Day', label, 'Change']}
            rows={rows.map((row) => ({
              key: row.day,
              cells: [
                formatDay(row.day, LONG_DAY),
                formatNumber(row.value),
                row.change === null ? (
                  <span className={quiet}>First reading</span>
                ) : (
                  formatChange(row.change)
                ),
              ],
            }))}
          />
        ) : (
          <AreaChart
            points={points}
            role={simulated ? 'simulated' : 'real'}
            integer
            height={232}
            label={`${label}: ${rows.length} of ${points.length} days read`}
            seriesLabel={label}
          />
        )}
      </ChartFrame>
    </div>
  );
}

/**
 * "History" of one post from the Post insights list. Open while `post` is set; the readings
 * are asked for only then.
 */
export function PostHistoryDialog({ workspaceId, post, source, timeZone = 'UTC', onClose }) {
  const history = usePostHistory(workspaceId, post?.id, { source }, { enabled: Boolean(post) });
  return (
    <Modal
      open={Boolean(post)}
      onClose={onClose}
      size="lg"
      title={
        <span className="line-clamp-2 break-words">{post?.captionPreview || 'Post history'}</span>
      }
      description={
        post
          ? `${post.account.name} · ${platformLabel(post.platform)} · published ${formatDate(post.publishedAt, timeZone)}`
          : undefined
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {post && (
        <HistoryBody
          key={post.id}
          history={history}
          simulated={source === ANALYTICS_SOURCES.SIMULATED}
        />
      )}
    </Modal>
  );
}
