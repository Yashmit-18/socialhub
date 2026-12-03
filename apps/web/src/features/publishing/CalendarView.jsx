import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Film,
  Image as ImageIcon,
} from 'lucide-react';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { useState } from 'react';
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
import { defaultTimeZone } from './schedule.js';
import { usePublishCalendar } from './usePublishing.js';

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

function DayCell({ day, month, today, entries, selected, onSelect, timeZone }) {
  const inMonth = monthOf(day) === month;
  const count = entries.length;
  return (
    <button
      type="button"
      onClick={() => onSelect(day)}
      aria-pressed={selected}
      aria-label={`${dayTitle(day)}${count ? `, ${postCountText(count)}` : ', no posts'}`}
      className={cn(
        'flex min-h-16 flex-col items-stretch gap-1 border-t border-l border-slate-100 p-1.5 text-left transition-colors sm:min-h-24 dark:border-white/5',
        'hover:bg-slate-50 focus-visible:relative focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-white/5',
        !inMonth && 'bg-slate-50/60 text-slate-400 dark:bg-white/[0.02] dark:text-slate-500',
        selected && 'bg-brand-50 dark:bg-brand-500/10',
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
        {entries.slice(0, MAX_IN_CELL).map((entry) => (
          <span key={entry.id} className="flex min-w-0 items-center gap-1">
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
        ))}
        {count > MAX_IN_CELL && (
          <span className="text-[11px] leading-4 text-slate-500">+{count - MAX_IN_CELL}</span>
        )}
      </span>
    </button>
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
 * zone). Picking a day lists its posts below; picking a post opens its details.
 */
export function CalendarView({
  workspaceId,
  workspaceTimeZone,
  month,
  onMonthChange,
  onOpen,
  composeHref = null,
}) {
  const timeZone = defaultTimeZone(workspaceTimeZone);
  const today = todayIn(timeZone);
  const shown = month ?? monthOf(today);
  const days = monthGrid(shown);
  const range = gridRange(days, timeZone);
  const calendar = usePublishCalendar(workspaceId, range);
  const byDay = entriesByDay(calendar.data?.entries ?? [], timeZone);
  const [picked, setPicked] = useState(null);
  const selected =
    picked && days.includes(picked) ? picked : monthOf(today) === shown ? today : null;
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
