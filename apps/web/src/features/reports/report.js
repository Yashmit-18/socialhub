/**
 * Words and numbers for the monthly report (MonthlyReportPage.jsx). Every figure comes from
 * GET /analytics/monthly-report; nothing here invents one.
 */
import { PUBLISH_ERROR_CODES as E } from '@socialhub/shared';

/** Why a post failed, in words a client understands (the code itself stays in Posts). */
const FAILURE_REASONS = {
  [E.ACCOUNT_REMOVED]: 'The Page was removed from SocialHub',
  [E.ACCOUNT_NEEDS_RECONNECT]: 'The Facebook login needed reconnecting',
  [E.ACCOUNT_NOT_READY]: 'The Page was missing a permission',
  [E.CONTENT_NOT_PUBLISHABLE]: 'The post did not meet Facebook’s rules',
  [E.MEDIA_UNAVAILABLE]: 'A picture or video could not be reached',
  [E.MEDIA_NOT_PUBLIC]: 'A picture or video could not be reached',
  [E.LIVE_PUBLISHING_DISABLED]: 'Posting to Facebook was switched off',
  [E.PERMISSION_DENIED]: 'Facebook refused the permission',
  [E.RATE_LIMITED]: 'Facebook asked to slow down',
  [E.PLATFORM_UNAVAILABLE]: 'Facebook could not be reached',
  [E.PLATFORM_REJECTED]: 'Facebook refused the post',
  [E.OUTCOME_UNKNOWN]: 'No answer from Facebook',
  [E.INTERRUPTED]: 'Posting was interrupted',
  [E.AUTHOR_NOT_AUTHORIZED]: 'Its author could no longer post',
  [E.TOO_LATE]: 'Held back: it would have gone out too late',
};

export const failureReason = (code) => FAILURE_REASONS[code] ?? 'Something went wrong';

/** `YYYY-MM` of `date` in `timeZone` (the browser's when not given). */
export function monthOf(date = new Date(), timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}`;
}

/** `YYYY-MM` moved by `n` months. */
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const isMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value ?? '');

/** "October 2026" (`short`: "October"). */
export function monthLabel(month, { short = false } = {}) {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    ...(short ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** The days of `month` as `YYYY-MM-DD`, for the chart. */
export function daysOf(month, count) {
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

/** "3 more than September", "2 fewer than September", "Same as September". */
export function comparedText(now, before, beforeMonth) {
  const name = monthLabel(beforeMonth, { short: true });
  if (now === before) return `Same as ${name}`;
  const diff = Math.abs(now - before);
  return `${diff} ${now > before ? 'more' : 'fewer'} than ${name}`;
}

/** Share of scheduled posts that went out on time, as a whole percent, or null without any. */
export function onTimePercent({ onTime, scheduled }) {
  return scheduled > 0 ? Math.round((onTime / scheduled) * 100) : null;
}

export const WEEKDAYS = Object.freeze([
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]);

/** "12 Oct, 10:30" in the workspace time zone. */
export function reportDateTime(value, timeZone) {
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(value));
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
