/**
 * Date helpers for the posts calendar. Days are plain "YYYY-MM-DD" strings in the workspace's
 * time zone; the arithmetic on them is done in UTC, where every day has 24 hours.
 */
import { instantToZoned, zonedToInstant } from './schedule.js';

const DAY_MS = 86_400_000;
export const WEEKDAYS = Object.freeze(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);

const pad = (n) => String(n).padStart(2, '0');
const asUtc = (day) => new Date(`${day}T00:00:00Z`);
const dayOf = (date) =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

export const addDays = (day, n) => dayOf(new Date(asUtc(day).getTime() + n * DAY_MS));

/** "2026-12" for a day or an instant in `timeZone`. */
export const monthOf = (day) => day.slice(0, 7);

/** Today's "YYYY-MM-DD" in `timeZone`. */
export const todayIn = (timeZone, now = new Date()) => instantToZoned(now, timeZone).date;

/** The month after (`step` 1) or before (`step` -1) "YYYY-MM". */
export function shiftMonth(month, step) {
  const [year, m] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, m - 1 + step, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
}

/** Whether `value` is a usable "YYYY-MM" (from the address bar). */
export const isMonth = (value) =>
  typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/**
 * The days a month view shows: whole weeks, Monday first, from the week of the 1st to the
 * week of the last day (35 or 42 days, sometimes 28).
 */
export function monthGrid(month) {
  const first = `${month}-01`;
  const lead = (asUtc(first).getUTCDay() + 6) % 7;
  const start = addDays(first, -lead);
  const next = `${shiftMonth(month, 1)}-01`;
  const days = [];
  for (let day = start; day < next || days.length % 7 !== 0; day = addDays(day, 1)) {
    days.push(day);
  }
  return days;
}

/** Midnight at the start of `day` in `timeZone`, as an instant. */
export function startOfDay(day, timeZone) {
  const result = zonedToInstant({ date: day, time: '00:00', timeZone });
  if (result.instant) return result.instant;
  // Midnight skipped by a clock change: the day starts an hour later.
  return zonedToInstant({ date: day, time: '01:00', timeZone }).instant ?? asUtc(day);
}

/** `{ from, to }` instants covering every day of the grid. */
export function gridRange(days, timeZone) {
  return {
    from: startOfDay(days[0], timeZone),
    to: startOfDay(addDays(days.at(-1), 1), timeZone),
  };
}

/** Calendar entries grouped by their day in `timeZone`: Map("YYYY-MM-DD" → entries). */
export function entriesByDay(entries, timeZone) {
  const days = new Map();
  for (const entry of entries) {
    const day = instantToZoned(entry.at, timeZone).date;
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(entry);
  }
  return days;
}

/** "December 2026" */
export function monthTitle(month) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(asUtc(`${month}-01`));
}

/** "Wednesday, 2 December" */
export function dayTitle(day) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(asUtc(day));
}

/** "09:30" in `timeZone`. */
export const timeIn = (instant, timeZone) => instantToZoned(instant, timeZone).time;

export const postCountText = (n) => (n === 1 ? '1 post' : `${n} posts`);
