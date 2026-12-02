import { ANALYTICS_SOURCES, ERROR_CODES, PERMISSIONS, SOCIAL_PLATFORMS } from '@socialhub/shared';
import { ExternalLink, PenSquare, RefreshCw, SearchX } from 'lucide-react';
import { useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { AccountPicture } from '../../components/accounts/AccountBadges.jsx';
import { PageHeader } from '../../components/layout/AppShell.jsx';
import { BackLink } from '../../components/ui/BackLink.jsx';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { buttonClass } from '../../components/ui/buttonClass.js';
import { Callout } from '../../components/ui/Callout.jsx';
import { Card } from '../../components/ui/Card.jsx';
import {
  EmptyState,
  ErrorState,
  RestrictedState,
  Skeleton,
} from '../../components/ui/Feedback.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { platformSiteName, platformUrl } from '../../lib/accountOrganization.js';
import { PLATFORM_LABELS } from '../../lib/meta.js';
import { useAccountDetail } from '../../lib/queries.js';
import { missingPermissionsText, syncState } from '../analytics/labels.js';
import {
  useAnalyticsOverview,
  useAnalyticsTrends,
  usePostInsights,
  useRefreshWhenSyncEnds,
  useRequestSync,
  useSyncStatus,
} from '../analytics/useAnalytics.js';
import { BestTimesSection } from '../analytics/BestTimesSection.jsx';
import { GlanceSection } from './GlanceSection.jsx';
import { GrowthSection } from './GrowthSection.jsx';
import { PageGroupsSection } from './PageGroupsSection.jsx';
import { PagePostsSection } from './PagePostsSection.jsx';
import {
  DASHBOARD_RANGES,
  DEFAULT_DASHBOARD_RANGE,
  dashboardParams,
  rangeDays,
  rangeFromParam,
} from './usePageDashboard.js';

/** A malformed id answers 422 and an account the member may not use answers 404: both "not found". */
const isNotFound = (error) => error?.status === 404 || error?.code === ERROR_CODES.VALIDATION_ERROR;

function syncToast(result) {
  const queued = result.queued?.length ?? 0;
  const running = result.alreadyRunning?.length ?? 0;
  const skipped = result.skipped?.length ?? 0;
  if (queued) return 'Sync started. New numbers show here when it finishes.';
  if (running) return 'This Page is already syncing.';
  if (skipped) return 'This Page was skipped: reconnect its Facebook login first.';
  return 'Nothing to sync';
}

function HeaderSkeleton() {
  return (
    <div aria-hidden="true" className="mb-6 flex items-start gap-4">
      <Skeleton className="h-14 w-14 rounded-xl" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-7 w-56 max-w-full" />
      </div>
    </div>
  );
}

function Dashboard({ account }) {
  const { workspace, can } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const range = rangeFromParam(searchParams.get('range'));
  const days = rangeDays(range);
  const params = dashboardParams(account.id, range, workspace.timezone);
  const canRead = can(PERMISSIONS.ANALYTICS_READ);
  const canSync = can(PERMISSIONS.ANALYTICS_SYNC);
  const composeHref = can(PERMISSIONS.CONTENT_CREATE) ? `/w/${workspace.slug}/compose` : null;
  const isPage = account.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE;
  const externalUrl = platformUrl(account);

  const timeZone = workspace.timezone ?? 'UTC';
  const enabled = { enabled: canRead };
  const overview = useAnalyticsOverview(workspace.id, params, enabled);
  const trends = useAnalyticsTrends(workspace.id, params, enabled);
  const postInsights = usePostInsights(workspace.id, params, enabled);
  const syncStatus = useSyncStatus(workspace.id, { accountId: account.id }, enabled);
  const sync = useRequestSync(workspace.id);
  const syncing = Boolean(syncStatus.data?.items?.some((item) => item.active));
  useRefreshWhenSyncEnds(workspace.id, syncing);

  const status = syncStatus.data?.analytics ?? overview.data?.analytics ?? null;
  const missing = postInsights.data?.missingPermissions ?? [];
  const syncItem = syncStatus.data?.items?.find((item) => item.account?.id === account.id);

  const runSync = () =>
    sync.mutate(
      { accountIds: [account.id] },
      {
        onSuccess: (result) => toast.success(syncToast(result)),
        onError: (err) => toast.error(err.message),
      },
    );

  const setRange = (value) =>
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value === DEFAULT_DASHBOARD_RANGE) next.delete('range');
      else next.set('range', value);
      return next;
    });

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {externalUrl && (
        <a
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass({ variant: 'secondary' })}
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          View on {platformSiteName(account)}
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      )}
      {canRead && canSync && (
        <Button
          variant="secondary"
          onClick={runSync}
          loading={sync.isPending || syncing}
          disabled={status?.source !== ANALYTICS_SOURCES.META || !status?.canSync}
          title={status?.canSync ? undefined : (status?.message ?? undefined)}
        >
          {!sync.isPending && !syncing && <RefreshCw className="h-4 w-4" aria-hidden="true" />}
          Sync insights
        </Button>
      )}
      {composeHref && (
        <ButtonLink to={composeHref}>
          <PenSquare className="h-4 w-4" aria-hidden="true" />
          Create post
        </ButtonLink>
      )}
    </div>
  );

  return (
    <>
      <PageHeader
        back={{ to: `/w/${workspace.slug}/accounts/pages`, label: 'Facebook Pages' }}
        media={<AccountPicture account={account} size="lg" />}
        eyebrow={PLATFORM_LABELS[account.platform] ?? 'Social account'}
        title={<span className="break-words">{account.name}</span>}
        description={syncItem ? syncState(syncItem).text : undefined}
        actions={actions}
      />
      <div className="space-y-6">
        <SegmentedControl
          label="Date range"
          options={DASHBOARD_RANGES.map(([value, label]) => ({
            value,
            label,
            ariaLabel: `Last ${label}`,
          }))}
          value={range}
          onChange={setRange}
          model="radio"
        />
        {canRead ? (
          <>
            {status && status.source === null && (
              <Callout tone="info" role="note" title="Insights are not switched on yet.">
                Followers, views, reach and engagement appear here once reading insights from Meta
                is switched on for SocialHub. Your posts and groups are still shown below.
              </Callout>
            )}
            {status?.source === ANALYTICS_SOURCES.SIMULATED && (
              <Callout tone="info" role="note" title="Only demo insights on this server.">
                This server makes demo numbers for testing and never reads them from Meta. Demo
                numbers are not shown on this dashboard, so the figures below read as unavailable.
              </Callout>
            )}
            {missing.length > 0 && (
              <Callout tone="warning" role="note" title="Facebook did not share every number.">
                {missingPermissionsText(missing)}
              </Callout>
            )}
            <GlanceSection overview={overview} postInsights={postInsights} days={days} />
            <GrowthSection trends={trends} />
            <PagePostsSection
              workspaceId={workspace.id}
              params={params}
              days={days}
              timeZone={timeZone}
              composeHref={composeHref}
            />
            <BestTimesSection workspaceId={workspace.id} params={params} />
          </>
        ) : (
          <RestrictedState
            title="Insights are restricted"
            description="Your role cannot see analytics in this workspace. Ask a workspace owner or admin if you need them."
          />
        )}
        {isPage && (
          <PageGroupsSection
            workspace={workspace}
            account={account}
            canManage={can(PERMISSIONS.GROUPS_MANAGE)}
          />
        )}
      </div>
    </>
  );
}

/**
 * Page dashboard (/w/:slug/p/:accountId): one Facebook Page on one screen, its headline
 * figures, growth, posts and groups. Every figure comes from the API (Meta only, never demo
 * data); a figure Meta did not report reads "Unavailable". An unknown id, or an account the
 * member may not use, shows "not found".
 */
export default function PageDashboardPage() {
  const { accountId } = useParams();
  const { workspace } = useWorkspace();
  const detail = useAccountDetail(workspace.id, accountId);
  const pagesUrl = `/w/${workspace.slug}/accounts/pages`;

  if (detail.isPending) return <HeaderSkeleton />;

  if (detail.error && (isNotFound(detail.error) || !detail.data)) {
    return (
      <>
        <BackLink to={pagesUrl}>Facebook Pages</BackLink>
        <Card>
          {isNotFound(detail.error) ? (
            <EmptyState
              icon={SearchX}
              title="Page not found"
              description="It may have been removed, or you may not have access to it."
              action={
                <ButtonLink to={pagesUrl} variant="secondary">
                  Back to Facebook Pages
                </ButtonLink>
              }
            />
          ) : (
            <ErrorState
              title="Could not load this Page"
              error={detail.error}
              onRetry={() => detail.refetch()}
            />
          )}
        </Card>
      </>
    );
  }

  return <Dashboard key={accountId} account={detail.data.account} />;
}
