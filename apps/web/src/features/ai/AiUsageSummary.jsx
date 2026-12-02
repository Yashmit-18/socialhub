import { useId } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Skeleton } from '../../components/ui/Feedback.jsx';
import { StatTile } from '../../components/ui/StatTile.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { AI_TEXT, failedCallsNote, formatUsdMicros, unpricedNote, usageHeading } from './labels.js';
import { useAiUsage } from './useAi.js';

const TILE = { variant: 'inset', size: 'sm', animate: false };

/**
 * This month's AI usage of the workspace, for members who may read it (owners and admins).
 *
 * Real and simulated calls are two blocks that are never added up: a simulated call contacted
 * no provider and cost nothing, so its figures would only distort the real ones. The cost is
 * an estimate from list prices; a month in which no call had a price shows a dash, never $0.00.
 */
export function AiUsageSummary() {
  const { workspace } = useWorkspace();
  const usage = useAiUsage(workspace.id);
  const headingId = useId();
  const failedId = useId();

  if (usage.isPending) {
    return (
      <div role="status" className="space-y-3">
        <span className="sr-only">{AI_TEXT.usageLoading}</span>
        <Skeleton className="h-4 w-56" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Skeleton className="h-[4.5rem]" />
          <Skeleton className="h-[4.5rem]" />
          <Skeleton className="h-[4.5rem]" />
          <Skeleton className="h-[4.5rem]" />
        </div>
      </div>
    );
  }
  if (usage.error) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p id={failedId} className="text-sm text-muted">
          {AI_TEXT.usageFailed}
        </p>
        <Button
          variant="secondary"
          size="sm"
          aria-describedby={failedId}
          onClick={() => usage.refetch()}
        >
          {AI_TEXT.retry}
        </Button>
      </div>
    );
  }

  const { live, simulated, period } = usage.data;
  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className="text-sm font-semibold text-slate-900 dark:text-white">
        {usageHeading(period)}
      </h3>
      {live.executions > 0 ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatTile {...TILE} label={AI_TEXT.usageCalls} value={live.executions} />
            <StatTile {...TILE} label={AI_TEXT.usageTokensIn} value={live.inputTokens} />
            <StatTile {...TILE} label={AI_TEXT.usageTokensOut} value={live.outputTokens} />
            <StatTile
              {...TILE}
              label={AI_TEXT.usageCost}
              value={formatUsdMicros(live.estimatedCostMicros)}
            />
          </div>
          <div className="mt-3 space-y-1 text-xs text-muted">
            {live.failed > 0 && <p>{failedCallsNote(live.failed)}</p>}
            {live.unpricedExecutions > 0 && <p>{unpricedNote(live.unpricedExecutions)}</p>}
            <p>{AI_TEXT.usageEstimateNote}</p>
          </div>
        </>
      ) : (
        <p className="mt-1 text-sm text-muted">{AI_TEXT.usageNone}</p>
      )}
      {simulated.executions > 0 && (
        <Callout tone="violet" role="note" title={AI_TEXT.simulatedUsageTitle} className="mt-4">
          {AI_TEXT.simulatedUsageBody}
          {/* No cost tile: nothing was billed, and a made-up cost would read like a real one. */}
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatTile {...TILE} label={AI_TEXT.usageCalls} value={simulated.executions} />
            <StatTile {...TILE} label={AI_TEXT.usageTokensIn} value={simulated.inputTokens} />
            <StatTile {...TILE} label={AI_TEXT.usageTokensOut} value={simulated.outputTokens} />
          </div>
        </Callout>
      )}
    </section>
  );
}
