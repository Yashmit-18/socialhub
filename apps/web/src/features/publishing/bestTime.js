/**
 * "My best time" for scheduling: the next moment matching the workspace's best weekday and
 * time of day (GET /analytics/best-times). Only offered when that answer suggests something.
 */
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api.js';
import { SCHEDULE_MIN_LEAD_MS, instantToZoned, zonedToInstant } from './schedule.js';

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** How far back the suggestion looks: three months of posts. */
export const BEST_TIME_LOOKBACK_DAYS = 90;

const pad = (n) => String(n).padStart(2, '0');
const isoDay = (date) => date.toISOString().slice(0, 10);
/** Monday = 0 … Sunday = 6 for a "YYYY-MM-DD". */
const weekdayOf = (day) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
const addDays = (day, n) => isoDay(new Date(new Date(`${day}T00:00:00Z`).getTime() + n * DAY_MS));

/**
 * The next `{ date, time, timeZone }` on the best weekday (if any) at the start of the best
 * time slot (if any; else 10:00), at least SCHEDULE_MIN_LEAD_MS from `now`. Null when the
 * answer suggests neither a weekday nor a time.
 */
export function nextBestSchedule(best, timeZone, now = new Date()) {
  const weekday = best?.weekday?.weekday ?? null;
  const hour = best?.slot?.startHour ?? null;
  if (weekday === null && hour === null) return null;
  const time = `${pad(hour ?? 10)}:00`;
  const today = instantToZoned(now, timeZone).date;
  for (let n = 0; n <= 14; n += 1) {
    const date = addDays(today, n);
    if (weekday !== null && weekdayOf(date) !== weekday) continue;
    const { instant } = zonedToInstant({ date, time, timeZone });
    if (instant && instant.getTime() - now.getTime() >= SCHEDULE_MIN_LEAD_MS) {
      return { date, time, timeZone };
    }
  }
  return null;
}

/** "Thursday 18:00", "Thursday" or "18:00" for the suggestion's button. */
export function bestTimeLabel(best) {
  const parts = [];
  if (best?.weekday) parts.push(WEEKDAYS[best.weekday.weekday]);
  if (best?.slot) parts.push(`${pad(best.slot.startHour)}:00`);
  return parts.join(' ');
}

/**
 * `{ schedule, label, lift }` for the "My best time" button, or null while loading, when
 * there are not enough posts, or when nothing stands out. Never throws: a failure just means
 * no suggestion.
 */
export function useBestTimeSuggestion(
  workspaceId,
  timeZone,
  { now = new Date(), enabled = true } = {},
) {
  const end = new Date();
  const query = {
    startDate: isoDay(new Date(end.getTime() - (BEST_TIME_LOOKBACK_DAYS - 1) * DAY_MS)),
    endDate: isoDay(end),
  };
  const result = useQuery({
    queryKey: ['workspace', workspaceId, 'analytics', 'best-times', query],
    queryFn: () => api.get(`/workspaces/${workspaceId}/analytics/best-times`, { query }),
    staleTime: 10 * 60_000,
    retry: false,
    enabled: enabled && Boolean(workspaceId),
  });
  const data = result.data;
  if (!data?.enough || !data.best) return null;
  const schedule = nextBestSchedule(data.best, timeZone, now);
  if (!schedule) return null;
  return {
    schedule,
    label: bestTimeLabel(data.best),
    lift: data.best.slot?.liftPercent ?? data.best.weekday?.liftPercent ?? null,
  };
}
