/**
 * Helpers for acting on several posts at once (Posts page) and for repeating a post. Times
 * keep their time of day in the workspace's time zone, so "a week later" stays 09:00 even
 * when the clocks change in between.
 */
import { addDays } from './calendar.js';
import { errorMessages } from './labels.js';
import { instantToZoned, scheduleProblem, zonedToInstant } from './schedule.js';

/** Biggest move the bulk "Move by days" accepts (either way). */
export const BULK_SHIFT_MAX_DAYS = 90;

/** `instant` moved by `days` whole days, same time of day: `{ instant }` or `{ error }`. */
export function shiftByDays(instant, days, timeZone, now = new Date()) {
  const { date, time } = instantToZoned(instant, timeZone);
  const moved = zonedToInstant({ date: addDays(date, days), time, timeZone });
  if (moved.error) return moved;
  const problem = scheduleProblem(moved.instant, now);
  return problem ? { error: problem } : moved;
}

/** Steps a post can repeat at. `months` steps keep the day of the month when it exists. */
export const REPEAT_EVERY = Object.freeze([
  { value: 'day', label: 'Every day', days: 1 },
  { value: 'week', label: 'Every week', days: 7 },
  { value: 'twoWeeks', label: 'Every 2 weeks', days: 14 },
  { value: 'month', label: 'Every month', months: 1 },
]);
/** How many extra times a post can repeat after its own time. */
export const REPEAT_MAX_MORE = 11;

function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const pad = (v) => String(v).padStart(2, '0');
  // 31 January + 1 month → 28/29 February (the last day of that month).
  return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(Math.min(d, lastDay))}`;
}

/**
 * The extra times a post repeats after `base` (its own scheduled time, not included), same time
 * of day: `{ instants }` or `{ error }`. Every one must be a valid scheduled time.
 */
export function repeatTimes(base, { every, more }, timeZone, now = new Date()) {
  const step = REPEAT_EVERY.find((option) => option.value === every);
  if (!step) return { error: 'Choose how often the post repeats.' };
  if (!Number.isInteger(more) || more < 1 || more > REPEAT_MAX_MORE) {
    return { error: `Choose from 1 to ${REPEAT_MAX_MORE} more times.` };
  }
  const { date, time } = instantToZoned(base, timeZone);
  const instants = [];
  for (let i = 1; i <= more; i += 1) {
    const day = step.months ? addMonths(date, i * step.months) : addDays(date, i * step.days);
    const converted = zonedToInstant({ date: day, time, timeZone });
    if (converted.error) return converted;
    const problem = scheduleProblem(converted.instant, now);
    if (problem) return { error: `Repeat ${i} cannot be scheduled. ${problem}` };
    instants.push(converted.instant);
  }
  return { instants };
}

/**
 * Runs `action(item)` for each item, one after the other (never in parallel, so the server
 * and the person's rate limits are spared). Resolves to `{ done, failed }`, where each failure
 * is `{ item, message }`. `onProgress(count)` is called after each item.
 */
export async function runOneByOne(items, action, { onProgress } = {}) {
  const done = [];
  const failed = [];
  for (const item of items) {
    try {
      done.push({ item, result: await action(item) });
    } catch (error) {
      failed.push({ item, message: errorMessages(error).join(' ') || 'Something went wrong.' });
    }
    onProgress?.(done.length + failed.length);
  }
  return { done, failed };
}

/** "3 posts", "1 post". */
export const postsText = (n) => (n === 1 ? '1 post' : `${n} posts`);
