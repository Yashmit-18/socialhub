import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Film,
  Image as ImageIcon,
} from 'lucide-react';
import { DESTINATION_STATES } from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/Badge.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { ErrorState, Skeleton } from '../../components/ui/Feedback.jsx';
import { cn } from '../../lib/utils.js';
import {
  WEEKDAYS,
  dayTitle,
  entriesByDay,
  gridRange,
  monthGrid,
  monthOf,
  monthTitle,
  postCountText,
  shiftMonth,
  timeIn,
  todayIn,
} from './calendar.js';
import { destinationStateLabel, destinationStateTone, mediaCountText } from './labels.js';
import { errorMessages } from './labels.js';
import {
  defaultTimeZone,
  formatInZone,
  instantToZoned,
  scheduleProblem,
  zonedToInstant,
} from './schedule.js';
import { publishingKeys, usePublishCalendar, useRescheduleJob } from './usePublishing.js';

/** Colour of the small bar a post gets inside a day cell. */
const BAR = {
  success: 'bg-emerald-500',
  violet: 'bg-violet-400',
  danger: 'bg-rose-500',
  neutral: 'bg-slate-300 dark:bg-slate-600',
  brand: 'bg-brand-500',
  warning: 'bg-amber-400',
  sky: 'bg-sky-500',
};
const MAX_IN_CELL = 3;

/** A post that can still be moved by dragging it to another day: scheduled, not yet sent. */
const movable = (entry) =>
  entry.state === DESTINATION_STATES.SCHEDULED && entry.timeKind === 'scheduled';

/**
 * One day of the grid. The whole cell is one button (picking the day). With `onMove`, a
 * scheduled post can be dragged from its cell and dropped on another day; keyboard users
 * change the time from the post's details instead ("Change time").
 */
function DayCell({ day, month, today, entries, selected, onSelect, timeZone, onMove }) {
  const inMonth = monthOf(day) === month;
  const count = entries.length;
  const [over, setOver] = useState(false);
  const acceptsDrop = Boolean(onMove) && day >= today;
  return (
    <div
      className="relative min-h-16 sm:min-h-24"
      onDragOver={
        acceptsDrop
          ? (event) => {
              if (!event.dataTransfer.types.includes('application/x-socialhub-job')) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              setOver(true);
            }
          : undefined
      }
      onDragLeave={() => setOver(false)}
      onDrop={
        acceptsDrop
          ? (event) => {
              event.preventDefault();
              setOver(false);
              const raw = event.dataTransfer.getData('application/x-socialhub-job');
              if (raw) onMove(JSON.parse(raw), day);
            }
          : undefined
      }
    >
      <button
        type="button"
        onClick={() => onSelect(day)}
        aria-pressed={selected}
        aria-label={`${dayTitle(day)}${count ? `, ${postCountText(count)}` : ', no posts'}`}
        className={cn(
          'absolute inset-0 border-t border-l border-slate-100 transition-colors dark:border-white/5',
          'hover:bg-slate-50 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-white/5',
          !inMonth && 'bg-slate-50/60 dark:bg-white/[0.02]',
          selected && 'bg-brand-50 dark:bg-brand-500/10',
          over && 'bg-brand-100 ring-2 ring-brand-400 ring-inset dark:bg-brand-500/20',
        )}
      />
      <span
        className={cn(
          'pointer-events-none relative flex flex-col items-stretch gap-1 p-1.5 text-left',
          !inMonth && 'text-slate-400 dark:text-slate-500',
        )}
      >
        <span
          className={cn(
            'flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium',
            day === today && 'bg-brand-600 text-white',
          )}
        >
          {Number(day.slice(8))}
        </span>
        <span className="flex flex-col gap-0.5" aria-hidden="true">
          {entries.slice(0, MAX_IN_CELL).map((entry) => {
            const draggable = Boolean(onMove) && movable(entry);
            return (
              <span
                key={entry.id}
                draggable={draggable}
                title={draggable ? 'Drag to another day to move this post' : undefined}
                onDragStart={
                  draggable
                    ? (event) => {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData(
                          'application/x-socialhub-job',
                          JSON.stringify({ jobId: entry.jobId, at: entry.at }),
                        );
                      }
                    : undefined
                }
                onClick={draggable ? () => onSelect(day) : undefined}
                className={cn(
                  'flex min-w-0 items-center gap-1 rounded',
                  draggable &&
                    'pointer-events-auto cursor-grab hover:bg-white/80 active:cursor-grabbing dark:hover:bg-white/10',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 shrink-0 rounded-full sm:h-3 sm:w-1',
                    BAR[destinationStateTone(entry.state, entry.simulated)],
                  )}
                />
                <span className="hidden truncate text-[11px] leading-4 text-slate-600 sm:inline dark:text-slate-300">
                  {timeIn(entry.at, timeZone)} {entry.accountName}
                </span>
              </span>
            );
          })}
          {count > MAX_IN_CELL && (
            <span className="text-[11px] leading-4 text-slate-500">+{count - MAX_IN_CELL}</span>
          )}
        </span>
      </span>
    </div>
  );
}

function DayPosts({ day, entries, timeZone, onOpen, planHref }) {
  return (
    <section aria-label={`Posts on ${dayTitle(day)}`} className="mt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{dayTitle(day)}</h3>
        {planHref && (
          <ButtonLink to={planHref} variant="secondary" size="sm">
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Plan a post for this day
          </ButtonLink>
        )}
      </div>
      {entries.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing published or scheduled on this day.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
          {entries.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                onClick={() => onOpen(entry)}
                className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5"
              >
                <span className="w-12 shrink-0 pt-0.5 text-sm text-slate-500 tabular-nums">
                  {timeIn(entry.at, timeZone)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-white">
                      {entry.accountName}
                    </span>
                    <Badge tone={destinationStateTone(entry.state, entry.simulated)} dot>
                      {destinationStateLabel(entry.state, entry.simulated)}
                    </Badge>
                    {entry.postDeleted && <Badge>Deleted from Facebook</Badge>}
                  </span>
                  <span className="mt-1 line-clamp-2 block text-sm text-slate-600 dark:text-slate-300">
                    {entry.captionPreview || 'No caption'}
                  </span>
                  {entry.mediaCount > 0 && (
                    <span className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500">
                      {entry.hasVideo ? (
                        <Film className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {mediaCountText(entry.mediaCount, entry.hasVideo)}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * A month of posts: every post to every account placed on its day (in the workspace's time
 * zone). Picking a day lists its posts below; picking a post opens its details. With
 * `canReschedule`, a scheduled post can be dragged to another day (same time of day).
 */
export function CalendarView({
  workspaceId,
  workspaceTimeZone,
  month,
  onMonthChange,
  onOpen,
  composeHref = null,
  canReschedule = false,
}) {
  const timeZone = defaultTimeZone(workspaceTimeZone);
  const queryClient = useQueryClient();
  const reschedule = useRescheduleJob(workspaceId);
  const today = todayIn(timeZone);
  const shown = month ?? monthOf(today);
  const days = monthGrid(shown);
  const range = gridRange(days, timeZone);
  const calendar = usePublishCalendar(workspaceId, range);
  const byDay = entriesByDay(calendar.data?.entries ?? [], timeZone);
  const [picked, setPicked] = useState(null);
  const selected =
    picked && days.includes(picked) ? picked : monthOf(today) === shown ? today : null;
  const entries = calendar.data?.entries ?? [];

  /** Undo of a move: the post goes back to its old time. */
  const moveBack = (jobId, scheduledAt) =>
    reschedule.mutate(
      { jobId, scheduledAt },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: publishingKeys.all(workspaceId) });
          toast.success('The post is back at its old time');
        },
        onError: (error) =>
          toast.error(`The post could not be moved back. ${errorMessages(error).join(' ')}`),
      },
    );
  /** A dragged post dropped on `day`: same time of day, with an Undo in the message. */
  const onMove = ({ jobId, at }, day) => {
    const { date, time } = instantToZoned(at, timeZone);
    if (date === day) return;
    const { instant } = zonedToInstant({ date: day, time, timeZone });
    const problem = instant ? scheduleProblem(instant) : 'This time does not exist on that day.';
    if (problem) {
      toast.error(`The post was not moved. ${problem}`);
      return;
    }
    const others = new Set(entries.filter((e) => e.jobId === jobId).map((e) => e.socialAccountId))
      .size;
    reschedule.mutate(
      { jobId, scheduledAt: instant.toISOString() },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: publishingKeys.all(workspaceId) });
          toast.success(`Moved to ${formatInZone(instant, timeZone)}`, {
            description:
              others > 1 ? `All ${others} accounts of this post move together.` : undefined,
            action: {
              label: 'Undo',
              onClick: () => moveBack(jobId, at),
            },
          });
        },
        onError: (error) =>
          toast.error(`The post was not moved. ${errorMessages(error).join(' ')}`),
      },
    );
  };

  const monthTotal = [...byDay.entries()]
    .filter(([day]) => monthOf(day) === shown)
    .reduce((sum, [, list]) => sum + list.length, 0);

  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {monthTitle(shown)}
          </h2>
          <p className="text-xs text-slate-500">
            {calendar.data ? `${postCountText(monthTotal)} this month · ` : ''}Times in {timeZone}
          </p>
          {canReschedule && (
            <p className="hidden text-xs text-slate-500 sm:block">
              Drag a scheduled post to another day to move it.
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="icon"
            aria-label="Previous month"
            onClick={() => onMonthChange(shiftMonth(shown, -1))}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={shown === monthOf(today)}
            onClick={() => {
              setPicked(null);
              onMonthChange(null);
            }}
          >
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
            Today
          </Button>
          <Button
            variant="secondary"
            size="icon"
            aria-label="Next month"
            onClick={() => onMonthChange(shiftMonth(shown, 1))}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {calendar.error && !calendar.data ? (
        <ErrorState error={calendar.error} onRetry={calendar.refetch} />
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border-r border-b border-slate-100 dark:border-white/5">
            <div className="grid grid-cols-7" aria-hidden="true">
              {WEEKDAYS.map((name) => (
                <span
                  key={name}
                  className="border-t border-l border-slate-100 px-1.5 py-1 text-[11px] font-medium text-slate-500 uppercase dark:border-white/5"
                >
                  {name}
                </span>
              ))}
            </div>
            {calendar.isPending ? (
              <div role="status" className="grid grid-cols-7">
                <span className="sr-only">Loading the calendar…</span>
                {days.map((day) => (
                  <span
                    key={day}
                    aria-hidden="true"
                    className="min-h-16 border-t border-l border-slate-100 p-1.5 sm:min-h-24 dark:border-white/5"
                  >
                    <Skeleton className="h-4 w-4" />
                  </span>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-7">
                {days.map((day) => (
                  <DayCell
                    key={day}
                    day={day}
                    month={shown}
                    today={today}
                    entries={byDay.get(day) ?? []}
                    selected={day === selected}
                    onSelect={setPicked}
                    timeZone={timeZone}
                    onMove={canReschedule && !reschedule.isPending ? onMove : null}
                  />
                ))}
              </div>
            )}
          </div>
          {calendar.data?.truncated && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
              This month has more posts than the calendar can show at once. The list view has all of
              them.
            </p>
          )}
          {selected && calendar.data && (
            <DayPosts
              day={selected}
              entries={byDay.get(selected) ?? []}
              timeZone={timeZone}
              onOpen={onOpen}
              // Today or later only: a post cannot be scheduled in the past.
              planHref={composeHref && selected >= today ? `${composeHref}?date=${selected}` : null}
            />
          )}
        </>
      )}
    </Card>
  );
}
