import { CalendarDays, CalendarRange, Clock } from 'lucide-react';
import { PageHeader } from '../../components/layout/AppShell.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { useNow } from '../composer/hooks/useNow.js';
import { LatePostSetting } from './LatePostSetting.jsx';
import { WeeklyThemesCard } from './WeeklyThemesCard.jsx';
import { PostingScheduleSettings } from './PostingScheduleSettings.jsx';
import {
  POSTING_SLOT_GAP_MS,
  POSTING_SLOT_LOOKAHEAD_DAYS,
  WEEKDAY_SHORT,
  slotLabel,
  upcomingSlots,
} from './postingSlots.js';
import { usePublishCalendar } from './usePublishing.js';

const DAY_MS = 86_400_000;
const COMING_UP = 6;

/** The saved week at a glance: one column per day with its posting times. */
function WeekOverview({ slots }) {
  return (
    <Card>
      <CardHeader icon={CalendarRange} title="Your week" description="Posting times per day." />
      <CardBody>
        <ol className="grid grid-cols-7 gap-1.5" aria-label="Posting times per day">
          {WEEKDAY_SHORT.map((day, weekday) => {
            const times = slots.filter((s) => s.weekday === weekday).map((s) => s.time);
            return (
              <li
                key={day}
                className="flex min-h-24 flex-col items-center gap-1 rounded-xl bg-slate-50 px-1 py-2 dark:bg-white/[0.04]"
                aria-label={`${day}: ${times.length ? times.join(', ') : 'no posting time'}`}
              >
                <span className="text-[11px] font-semibold text-slate-500 uppercase">{day}</span>
                {times.length === 0 ? (
                  <span className="mt-2 text-xs text-slate-400">–</span>
                ) : (
                  times.map((time) => (
                    <span
                      key={time}
                      className="rounded-md bg-brand-600 px-1.5 py-0.5 text-[11px] font-medium text-white tabular-nums dark:bg-brand-500"
                    >
                      {time}
                    </span>
                  ))
                )}
              </li>
            );
          })}
        </ol>
        <p className="mt-3 text-xs text-muted">
          {slots.length === 0
            ? 'No posting times yet.'
            : `${slots.length} posting ${slots.length === 1 ? 'time' : 'times'} a week.`}
        </p>
      </CardBody>
    </Card>
  );
}

/** The next posting times, each marked free or taken by a post already planned near it. */
function ComingUp({ workspace, slots }) {
  const now = new Date(useNow(60_000));
  const timeZone = workspace.timezone || 'UTC';
  const from = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000 - POSTING_SLOT_GAP_MS);
  const to = new Date(from.getTime() + (POSTING_SLOT_LOOKAHEAD_DAYS + 2) * DAY_MS);
  const calendar = usePublishCalendar(workspace.id, { from, to, enabled: slots.length > 0 });
  const entries = (calendar.data?.entries ?? []).filter(
    (entry) => !['FAILED', 'CANCELLED'].includes(entry.state),
  );
  const next = upcomingSlots(slots, timeZone, now).slice(0, COMING_UP);
  return (
    <Card>
      <CardHeader
        icon={Clock}
        title="Coming up"
        description="Your next posting times and whether a post is planned."
      />
      <CardBody>
        {next.length === 0 ? (
          <p className="text-sm text-muted">Add posting times to see what is coming up.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5" aria-label="Coming up">
            {next.map((slot) => {
              const at = slot.instant.getTime();
              const planned = entries.filter(
                (entry) => Math.abs(new Date(entry.at).getTime() - at) < POSTING_SLOT_GAP_MS,
              ).length;
              return (
                <li key={at} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-100">
                    <CalendarDays className="h-4 w-4 text-slate-400" aria-hidden="true" />
                    {slotLabel(slot)}
                  </span>
                  {calendar.data ? (
                    planned ? (
                      <Badge tone="success" dot>
                        {planned === 1 ? '1 post planned' : `${planned} posts planned`}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Free</Badge>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {calendar.isError && next.length > 0 && (
          <p className="mt-3 text-xs text-amber-700 dark:text-amber-300" role="status">
            Planned posts could not be checked right now, so the times show without them.
          </p>
        )}
        <p className="mt-3 text-xs text-muted">Times in {timeZone.replaceAll('_', ' ')}.</p>
      </CardBody>
    </Card>
  );
}

/**
 * Posting schedule page: the workspace's usual weekly posting times. "Next free posting time"
 * fills them in when someone schedules a post; nothing is published because of them.
 */
export default function PostingSchedulePage() {
  const { workspace } = useWorkspace();
  const slots = workspace.postingSlots ?? [];
  return (
    <>
      <PageHeader
        title="Posting schedule"
        description="Your usual posting times each week. When you schedule a post, “Next free posting time” picks the first one that is still free."
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <PostingScheduleSettings />
        <div className="space-y-6">
          <WeekOverview slots={slots} />
          <ComingUp workspace={workspace} slots={slots} />
          <WeeklyThemesCard />
          <LatePostSetting />
        </div>
      </div>
    </>
  );
}
