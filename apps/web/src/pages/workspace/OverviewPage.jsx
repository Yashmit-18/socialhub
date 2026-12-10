import { PERMISSIONS, PUBLISH_JOB_STATUS } from '@socialhub/shared';
import {
  BarChart3,
  CalendarClock,
  CalendarPlus,
  CircleX,
  Megaphone,
  Plug,
  PlugZap,
  SquarePen,
} from 'lucide-react';
import { PageHeader } from '../../components/layout/AppShell.jsx';
import { ButtonLink } from '../../components/ui/Button.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { usePostsPage } from '../../features/analytics/useAnalytics.js';
import { connectionWarning, plural } from '../../features/home/homeData.js';
import { NeedsAttention } from '../../features/home/NeedsAttention.jsx';
import { QuickActions } from '../../features/home/QuickActions.jsx';
import { RECENT_POSTS_LIMIT, RecentPosts } from '../../features/home/RecentPosts.jsx';
import { YourPages } from '../../features/home/YourPages.jsx';
import { ReviewQueue } from '../../features/review/ReviewQueue.jsx';
import { SetupReminder } from '../../features/setup/SetupReminder.jsx';
import { useSharingTasks } from '../../features/groups/api.js';
import { addDays, startOfDay, todayIn } from '../../features/publishing/calendar.js';
import { defaultTimeZone } from '../../features/publishing/schedule.js';
import {
  usePublishCalendar,
  usePublishJobSummary,
} from '../../features/publishing/usePublishing.js';
import { useAccountSummary, useSocialAccounts } from '../../lib/queries.js';
import { firstName, greeting } from '../../lib/utils.js';

/** How far back the home screen looks for posts that failed. */
const RECENT_DAYS = 7;
/** How far ahead the home screen looks for scheduled posts. */
const AHEAD_DAYS = 7;

/**
 * The workspace home: a greeting with one main button, big quick actions, the member's Pages,
 * their latest posts with numbers, and what needs attention. Every section loads and fails on
 * its own, and shows only what the member's role and account access allow (the API filters).
 */
export default function OverviewPage() {
  const { user } = useAuth();
  const { workspace, can } = useWorkspace();
  const base = `/w/${workspace.slug}`;

  const canCreate = can(PERMISSIONS.CONTENT_CREATE);
  const canRead = can(PERMISSIONS.CONTENT_READ);
  const canInsights = can(PERMISSIONS.ANALYTICS_READ);
  const canManage = can(PERMISSIONS.SOCIAL_CONNECTIONS_MANAGE);
  const canShare = can(PERMISSIONS.SHARING_TASKS_COMPLETE);

  const accounts = useSocialAccounts(workspace.id);
  const summary = useAccountSummary(workspace.id);
  const jobs = usePublishJobSummary(workspace.id, { enabled: canRead });
  // Problems only from the last week: an old failure is not something to act on today.
  const recentJobs = usePublishJobSummary(workspace.id, {
    enabled: canRead,
    recentDays: RECENT_DAYS,
  });
  const tasks = useSharingTasks(
    workspace.id,
    { status: 'OPEN', assignee: 'available', limit: 1 },
    { enabled: canShare },
  );
  const posts = usePostsPage(
    workspace.id,
    { sortBy: 'publishedAt', sortOrder: 'desc', limit: RECENT_POSTS_LIMIT },
    { enabled: canInsights },
  );

  // Posts planned for the coming week (from the start of today, in the workspace time zone).
  const timeZone = defaultTimeZone(workspace.timezone);
  const today = todayIn(timeZone);
  const upcoming = usePublishCalendar(workspace.id, {
    from: startOfDay(today, timeZone),
    to: startOfDay(addDays(today, AHEAD_DAYS + 1), timeZone),
    enabled: canRead && canCreate,
  });
  const hasPages = (accounts.data ?? []).length > 0;
  const nothingPlanned =
    hasPages &&
    upcoming.data &&
    !upcoming.data.entries.some((entry) => entry.state === 'SCHEDULED');

  const counts = jobs.data?.counts;
  const scheduled = counts?.[PUBLISH_JOB_STATUS.SCHEDULED] ?? 0;

  const actions = [
    canCreate && {
      key: 'create',
      to: `${base}/compose`,
      icon: SquarePen,
      tone: 'brand',
      title: 'Create post',
      text: 'Write a new post',
    },
    canRead && {
      key: 'scheduled',
      to: `${base}/publishing?tab=scheduled`,
      icon: CalendarClock,
      tone: 'brand',
      title: 'Scheduled posts',
      text: scheduled > 0 ? `${plural(scheduled, 'post', 'posts')} waiting` : 'See what is coming',
    },
    canInsights && {
      key: 'insights',
      to: `${base}/analytics`,
      icon: BarChart3,
      tone: 'brand',
      title: 'Analytics',
      text: 'Views, likes and followers',
    },
    canRead && {
      key: 'groups',
      to: `${base}/groups`,
      icon: Megaphone,
      tone: 'brand',
      title: 'Group sharing',
      text: 'Share in your groups',
    },
    canManage && {
      key: 'connect',
      to: `${base}/accounts`,
      icon: Plug,
      tone: 'brand',
      title: 'Connect a Page',
      text: 'Add or reconnect Pages',
    },
  ].filter(Boolean);

  // Needs attention: only what the existing answers report, only when there is something.
  const reconnect = (accounts.data ?? []).filter((account) => connectionWarning(account));
  const recentCounts = recentJobs.data?.counts;
  const failed = recentCounts?.[PUBLISH_JOB_STATUS.FAILED] ?? 0;
  const partial = recentCounts?.[PUBLISH_JOB_STATUS.PARTIALLY_PUBLISHED] ?? 0;
  const toShare = tasks.data?.total ?? 0;
  const attention = [
    reconnect.length > 0 && {
      key: 'reconnect',
      icon: PlugZap,
      tone: 'warning',
      text: `${plural(reconnect.length, 'Page needs', 'Pages need')} reconnecting`,
      note: canManage
        ? reconnect.map((account) => account.name).join(', ')
        : `${reconnect.map((account) => account.name).join(', ')}. Ask an admin to reconnect.`,
      to: canManage ? `${base}/accounts` : undefined,
      linkLabel: 'Reconnect',
    },
    failed > 0 && {
      key: 'failed',
      icon: CircleX,
      tone: 'danger',
      text: `${plural(failed, 'post', 'posts')} could not be published in the last ${RECENT_DAYS} days`,
      to: `${base}/publishing?tab=failed`,
      linkLabel: 'See why',
    },
    partial > 0 && {
      key: 'partial',
      icon: CircleX,
      tone: 'warning',
      text: `${plural(partial, 'post was', 'posts were')} published to only some Pages in the last ${RECENT_DAYS} days`,
      to: `${base}/publishing?tab=partial`,
      linkLabel: 'See why',
    },
    recentJobs.error && {
      key: 'jobs-error',
      icon: CircleX,
      tone: 'warning',
      text: 'Couldn’t check your posts for problems',
      onRetry: recentJobs.refetch,
    },
    nothingPlanned && {
      key: 'plan',
      icon: CalendarPlus,
      tone: 'info',
      text: `Nothing is scheduled for the next ${AHEAD_DAYS} days`,
      note: 'Plan a few posts ahead so your Pages stay active, even on busy days.',
      to: `${base}/publishing?view=calendar`,
      linkLabel: 'Plan posts',
    },
    toShare > 0 && {
      key: 'groups',
      icon: Megaphone,
      tone: 'info',
      text: `${plural(toShare, 'group is', 'groups are')} waiting for your post`,
      to: `${base}/groups`,
      linkLabel: 'Share now',
    },
    tasks.error && {
      key: 'groups-error',
      icon: Megaphone,
      tone: 'warning',
      text: 'Couldn’t check your group shares',
      onRetry: tasks.refetch,
    },
  ].filter(Boolean);

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${firstName(user?.name)}`}
        description="What would you like to do today?"
        actions={
          canCreate && (
            <ButtonLink to={`${base}/compose`} size="lg">
              <SquarePen className="h-4 w-4" aria-hidden="true" /> Create post
            </ButtonLink>
          )
        }
      />

      <div className="space-y-8">
        <SetupReminder />
        <QuickActions actions={actions} />

        <ReviewQueue userId={user?.id} />

        <YourPages base={base} accounts={accounts} summary={summary} canManage={canManage} />

        {canInsights && (
          <RecentPosts
            base={base}
            posts={posts}
            timeZone={workspace.timezone}
            canCreate={canCreate}
          />
        )}

        <NeedsAttention items={attention} />
      </div>
    </>
  );
}
