import { PERMISSIONS, PUBLISHING_MODES } from '@socialhub/shared';
import { CalendarDays, FileSpreadsheet, List, Send } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { PageHeader } from '../../components/layout/AppShell.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card } from '../../components/ui/Card.jsx';
import {
  EmptyState,
  ErrorState,
  RestrictedState,
  Skeleton,
} from '../../components/ui/Feedback.jsx';
import { PostsArt } from '../../components/ui/illustrations.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { TabButtons } from '../../components/ui/Tabs.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { useSocialAccounts } from '../../lib/queries.js';
import { cn } from '../../lib/utils.js';
import { isMonth } from './calendar.js';
import { CalendarView } from './CalendarView.jsx';
import { JobDetailsModal } from './JobDetailsModal.jsx';
import { JobList } from './JobList.jsx';
import { PostAgainButton } from './PostAgainButton.jsx';
import { getComposerCapabilities } from '../composer/services/capabilities.js';
import { BulkUploadDialog } from './BulkUploadDialog.jsx';
import { PlanWeekButton } from '../ai/PlanWeekDialog.jsx';
import { ClientReviewButton } from '../clientReview/ClientReviewLinks.jsx';
import { BulkActionsBar, BulkCancelDialog, BulkMoveDialog } from './BulkScheduledActions.jsx';
import { PostFilters } from './PostFilters.jsx';
import { PublishDraftDialog } from './PublishDraftDialog.jsx';
import { RepeatDialog } from './RepeatDialog.jsx';
import { RescheduleDialog } from './RescheduleDialog.jsx';
import { Notice, StatusBanner } from './StatusBanner.jsx';
import { DEFAULT_TAB, EMPTY_TEXT, TABS, statusNotices, tabCount, tabFromParam } from './labels.js';
import {
  refreshIntervalForJobs,
  usePublishJob,
  usePublishJobSummary,
  usePublishJobs,
  usePublishingStatus,
} from './usePublishing.js';

/** Tabs for states that are usually empty: shown only while they hold posts (or are open). */
const OCCASIONAL_TABS = new Set(['queue', 'processing', 'partial', 'cancelled']);

// Failed and partly published posts are why people open this page: their counts stand out.
const ATTENTION = { failed: 'danger', partial: 'warning' };

function Tabs({ active, summary, onSelect }) {
  const tabs = TABS.flatMap((tab) => {
    const count = tabCount(tab, summary);
    const selected = tab.key === active.key;
    if (OCCASIONAL_TABS.has(tab.key) && !selected && !(count > 0)) return [];
    return [{ key: tab.key, label: tab.label, count, attention: ATTENTION[tab.key] }];
  });
  return (
    <TabButtons
      label="Show posts by status"
      value={active.key}
      onChange={(key) => onSelect(TABS.find((tab) => tab.key === key))}
      tabs={tabs}
      className="-mt-3 mb-6"
    />
  );
}

/** First load: rows shaped like the posts that are coming. */
function JobsSkeleton() {
  return (
    <div role="status">
      <span className="sr-only">Loading posts…</span>
      <ul aria-hidden="true" className="divide-y divide-slate-100 dark:divide-white/5">
        {[0, 1, 2].map((n) => (
          <li key={n} className="px-5 py-4 sm:px-6">
            <Skeleton className={cn('h-4', n % 2 ? 'w-1/2' : 'w-2/3')} />
            <div className="mt-2.5 flex items-center gap-2">
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-3 w-40" />
            </div>
            <div className="mt-3 flex gap-1.5">
              <Skeleton className="h-6 w-32" />
              <Skeleton className="h-6 w-28" />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A post picked on the calendar: its details open once they have loaded. */
function CalendarJobModal({ workspaceId, jobId, ...props }) {
  const job = usePublishJob(workspaceId, jobId);
  if (!job.data) return null;
  return <JobDetailsModal workspaceId={workspaceId} job={job.data} {...props} />;
}

const VIEWS = [
  { value: 'list', label: 'List', icon: List },
  { value: 'calendar', label: 'Calendar', icon: CalendarDays },
];

export default function PublishingPage() {
  const { workspace, can } = useWorkspace();
  const allowed = can(PERMISSIONS.CONTENT_READ);
  const canAct = can(PERMISSIONS.CONTENT_PUBLISH);
  const composeHref = can(PERMISSIONS.CONTENT_CREATE) ? `/w/${workspace.slug}/compose` : null;
  // "Post again" makes a team draft, so it needs team drafts on this site.
  const postAgain = (job) =>
    composeHref && getComposerCapabilities().serverDrafts ? (
      <PostAgainButton workspaceId={workspace.id} composeHref={composeHref} job={job} />
    ) : null;

  const [searchParams, setSearchParams] = useSearchParams();
  const tab = tabFromParam(searchParams.get('tab'));
  const view = searchParams.get('view') === 'calendar' ? 'calendar' : 'list';
  const monthParam = searchParams.get('month');
  const month = isMonth(monthParam) ? monthParam : null;
  const [calendarJobId, setCalendarJobId] = useState(null);
  // `?post=<id>` (from a notification) opens that post's details.
  const postParam = searchParams.get('post');
  const [seenPost, setSeenPost] = useState(null);
  if (postParam !== seenPost) {
    setSeenPost(postParam);
    if (postParam) setCalendarJobId(postParam);
  }
  const [openJob, setOpenJob] = useState(null);
  const [rescheduling, setRescheduling] = useState(null);
  const [draftDialogOpen, setDraftDialogOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [filters, setFilters] = useState({});
  const [picked, setPicked] = useState(() => new Set());
  const [bulkAction, setBulkAction] = useState(null);
  const [repeating, setRepeating] = useState(null);
  const changeFilters = useCallback((next) => setFilters(next), []);

  const status = usePublishingStatus(workspace.id, { enabled: allowed });
  const accounts = useSocialAccounts(workspace.id, { enabled: allowed });
  const jobs = usePublishJobs(workspace.id, tab.statuses, {
    enabled: allowed && view === 'list',
    order: tab.order,
    filters,
  });
  const summary = usePublishJobSummary(workspace.id, {
    enabled: allowed,
    interval: refreshIntervalForJobs(jobs.items),
  });

  if (!allowed) {
    return (
      <RestrictedState
        title="Posts are restricted"
        description="You do not have access to posts in this workspace. Ask a workspace owner or admin if you need it."
      />
    );
  }

  const setParam = (name, value) =>
    setSearchParams((params) => {
      const updated = new URLSearchParams(params);
      if (value) updated.set(name, value);
      else updated.delete(name);
      return updated;
    });

  const selectTab = (next) =>
    setSearchParams((params) => {
      const updated = new URLSearchParams(params);
      if (next.key === DEFAULT_TAB.key) updated.delete('tab');
      else updated.set('tab', next.key);
      return updated;
    });

  const simulatedMode = status.data?.mode === PUBLISHING_MODES.SIMULATED;
  const canPublishNow = canAct && status.data?.canPublish === true;
  // Repeats are made from copies of the post (team drafts), and need publishing available.
  const onRepeat =
    canPublishNow && composeHref && getComposerCapabilities().serverDrafts
      ? (job) => {
          setOpenJob(null);
          setCalendarJobId(null);
          setRepeating(job);
        }
      : undefined;
  const showsSimulatedJobs = !simulatedMode && jobs.items.some((job) => job.simulated);
  const filtered = Boolean(filters.q?.trim() || filters.accountId);
  const empty = filtered
    ? {
        title: 'No posts match',
        description: 'Try other words, another account, or clear the search.',
      }
    : EMPTY_TEXT[tab.key];
  // Several scheduled posts can be moved or cancelled together.
  const selectableJobs =
    canAct && tab.key === 'scheduled' ? jobs.items.filter((job) => job.canReschedule) : [];
  const selected = new Set(selectableJobs.filter((job) => picked.has(job.id)).map((j) => j.id));
  const selectedJobs = selectableJobs.filter((job) => selected.has(job.id));
  const toggle = (jobId) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(jobId)) next.delete(jobId);
      else next.add(jobId);
      return next;
    });

  return (
    <>
      <PageHeader
        title="Posts"
        description="Everything you published or scheduled, and how it went on each account."
        actions={
          (canPublishNow || (composeHref && !canAct)) && (
            <div className="flex flex-wrap gap-2">
              {/* "Plan my week" and Bulk upload save each post as a team draft first. Editors
                  who need approval plan too: their posts go to review instead. */}
              {composeHref && getComposerCapabilities().serverDrafts && (
                <PlanWeekButton simulatedMode={simulatedMode} />
              )}
              {canPublishNow && <ClientReviewButton />}
              {canPublishNow && composeHref && getComposerCapabilities().serverDrafts && (
                <Button variant="secondary" onClick={() => setBulkOpen(true)}>
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  Bulk upload
                </Button>
              )}
              {canPublishNow && (
                <Button onClick={() => setDraftDialogOpen(true)}>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Publish a draft
                </Button>
              )}
            </div>
          )
        }
      />

      <div className="mb-6 space-y-3 empty:hidden">
        {status.error && (
          <Notice
            tone="warning"
            title="We could not check whether publishing is available."
            text="New posts cannot be sent from here until this is known."
          />
        )}
        <StatusBanner notices={statusNotices(status.data)} />
        {showsSimulatedJobs && (
          <Notice
            tone="info"
            title="Some posts below were simulated."
            text="Nothing was posted to Facebook or Instagram for them."
          />
        )}
      </div>

      <SegmentedControl
        label="How to show posts"
        options={VIEWS}
        value={view}
        onChange={(next) => setParam('view', next === 'calendar' ? 'calendar' : null)}
        size="sm"
        className="mb-4"
      />

      {view === 'calendar' ? (
        <CalendarView
          workspaceId={workspace.id}
          workspaceTimeZone={workspace.timezone}
          month={month}
          onMonthChange={(next) => setParam('month', next)}
          onOpen={(entry) => setCalendarJobId(entry.jobId)}
          composeHref={composeHref}
          canReschedule={canAct}
        />
      ) : (
        <>
          <Tabs active={tab} summary={summary.data} onSelect={selectTab} />

          <PostFilters value={filters} onChange={changeFilters} accounts={accounts.data ?? []} />

          <Card>
            {jobs.isPending ? (
              <JobsSkeleton />
            ) : jobs.error ? (
              <ErrorState error={jobs.error} onRetry={jobs.refetch} />
            ) : jobs.items.length === 0 ? (
              <EmptyState
                art={PostsArt}
                title={empty.title}
                description={empty.description}
                action={
                  filtered ? (
                    <Button variant="secondary" onClick={() => setFilters({})}>
                      Clear search
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                {selectableJobs.length > 0 && (
                  <BulkActionsBar
                    jobs={selectableJobs}
                    selected={selected}
                    onSelect={setPicked}
                    onMove={() => setBulkAction({ kind: 'move', jobs: selectedJobs })}
                    onCancel={() => setBulkAction({ kind: 'cancel', jobs: selectedJobs })}
                  />
                )}
                <JobList
                  jobs={jobs.items}
                  onOpen={setOpenJob}
                  onReschedule={canAct ? setRescheduling : undefined}
                  timeZone={workspace.timezone}
                  selected={selectableJobs.length ? selected : undefined}
                  onToggle={selectableJobs.length ? toggle : undefined}
                />
                {jobs.hasNextPage && (
                  <div className="flex justify-center border-t border-slate-100 px-5 py-4 dark:border-white/5">
                    <Button
                      variant="secondary"
                      loading={jobs.isFetchingNextPage}
                      onClick={() => jobs.fetchNextPage()}
                    >
                      Load more
                    </Button>
                  </div>
                )}
              </>
            )}
          </Card>
        </>
      )}

      {calendarJobId && (
        <CalendarJobModal
          key={calendarJobId}
          workspaceId={workspace.id}
          jobId={calendarJobId}
          canAct={canAct}
          footerExtra={postAgain({ id: calendarJobId })}
          timeZone={workspace.timezone}
          onReschedule={(job) => {
            setCalendarJobId(null);
            setRescheduling(job);
          }}
          onRepeat={onRepeat}
          onClose={() => {
            setCalendarJobId(null);
            if (postParam) {
              const next = new URLSearchParams(searchParams);
              next.delete('post');
              setSearchParams(next, { replace: true });
            }
          }}
        />
      )}
      {openJob && (
        <JobDetailsModal
          key={openJob.id}
          workspaceId={workspace.id}
          job={openJob}
          canAct={canAct}
          footerExtra={postAgain(openJob)}
          timeZone={workspace.timezone}
          onReschedule={(job) => {
            setOpenJob(null);
            setRescheduling(job);
          }}
          onRepeat={onRepeat}
          onClose={() => setOpenJob(null)}
        />
      )}
      {rescheduling && (
        <RescheduleDialog
          key={rescheduling.id}
          workspaceId={workspace.id}
          job={rescheduling}
          workspaceTimeZone={workspace.timezone}
          onClose={() => setRescheduling(null)}
        />
      )}
      {repeating && (
        <RepeatDialog
          key={repeating.id}
          workspaceId={workspace.id}
          job={repeating}
          workspaceTimeZone={workspace.timezone}
          simulatedMode={simulatedMode}
          onClose={() => setRepeating(null)}
        />
      )}
      {bulkAction?.kind === 'move' && (
        <BulkMoveDialog
          workspaceId={workspace.id}
          jobs={bulkAction.jobs}
          workspaceTimeZone={workspace.timezone}
          onDone={() => setPicked(new Set())}
          onClose={() => setBulkAction(null)}
        />
      )}
      {bulkAction?.kind === 'cancel' && (
        <BulkCancelDialog
          workspaceId={workspace.id}
          jobs={bulkAction.jobs}
          simulatedMode={simulatedMode}
          onDone={() => setPicked(new Set())}
          onClose={() => setBulkAction(null)}
        />
      )}
      {bulkOpen && (
        <BulkUploadDialog
          workspaceId={workspace.id}
          workspaceTimeZone={workspace.timezone}
          simulatedMode={simulatedMode}
          onClose={() => setBulkOpen(false)}
        />
      )}
      {draftDialogOpen && (
        <PublishDraftDialog
          workspaceId={workspace.id}
          workspaceTimeZone={workspace.timezone}
          simulatedMode={simulatedMode}
          onClose={() => setDraftDialogOpen(false)}
        />
      )}
    </>
  );
}
