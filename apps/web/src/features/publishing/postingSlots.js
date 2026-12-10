/**
 * The workspace's weekly posting schedule (the Posting schedule page) and "Next free posting
 * time" when scheduling a post. Slots are `{ weekday, time }` in the workspace time zone,
 * Monday = 0. A slot is taken when one of the chosen accounts already has a post within half an
 * hour of it (scheduled, going out or published; failed and cancelled posts do not count).
 * This only fills in the schedule fields: nothing is ever published because of a slot.
 */
import { DESTINATION_STATES } from '@socialhub/shared';
import { usePublishCalendar } from './usePublishing.js';
import { SCHEDULE_MIN_LEAD_MS, formatInZone, instantToZoned, zonedToInstant } from './schedule.js';

const DAY_MS = 86_400_000;
/** How far ahead "Next free posting time" looks. */
export const POSTING_SLOT_LOOKAHEAD_DAYS = 14;
/** Another post this close to a slot takes it. */
export const POSTING_SLOT_GAP_MS = 30 * 60_000;
export const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const NOT_TAKING_A_SLOT = new Set([DESTINATION_STATES.FAILED, DESTINATION_STATES.CANCELLED]);

const isoDay = (date) => date.toISOString().slice(0, 10);
const addDays = (day, n) => isoDay(new Date(new Date(`${day}T00:00:00Z`).getTime() + n * DAY_MS));
/** Monday = 0 … Sunday = 6 for a "YYYY-MM-DD". */
export const weekdayOf = (day) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/**
 * Every slot moment from `now` (plus the scheduling lead time) over the next `days` days, in
 * time order, as `{ date, time, timeZone, instant }`.
 */
export function upcomingSlots(
  slots,
  timeZone,
  now = new Date(),
  days = POSTING_SLOT_LOOKAHEAD_DAYS,
) {
  if (!slots?.length) return [];
  const today = instantToZoned(now, timeZone).date;
  const out = [];
  for (let n = 0; n <= days; n += 1) {
    const date = addDays(today, n);
    const weekday = weekdayOf(date);
    for (const slot of slots) {
      if (slot.weekday !== weekday) continue;
      const { instant } = zonedToInstant({ date, time: slot.time, timeZone });
      if (instant && instant.getTime() - now.getTime() >= SCHEDULE_MIN_LEAD_MS) {
        out.push({ date, time: slot.time, timeZone, instant });
      }
    }
  }
  return out.sort((a, b) => a.instant - b.instant);
}

/**
 * The first upcoming slot that none of `accountIds` already uses (null when every slot of the
 * look-ahead is taken, or there are no slots). Without account ids, any post takes a slot.
 */
export function nextFreeSlot(
  slots,
  timeZone,
  entries = [],
  { now = new Date(), accountIds = [] } = {},
) {
  const accounts = new Set(accountIds);
  const taken = entries
    .filter((entry) => !NOT_TAKING_A_SLOT.has(entry.state))
    .filter((entry) => accounts.size === 0 || accounts.has(entry.socialAccountId))
    .map((entry) => new Date(entry.at).getTime());
  for (const slot of upcomingSlots(slots, timeZone, now)) {
    const at = slot.instant.getTime();
    if (!taken.some((time) => Math.abs(time - at) < POSTING_SLOT_GAP_MS)) {
      return { date: slot.date, time: slot.time, timeZone: slot.timeZone };
    }
  }
  return null;
}

/**
 * Up to `count` upcoming slots that none of `accountIds` already uses, in time order, as
 * `{ date, time, timeZone, instant }`. A slot picked here also takes the slots within half an
 * hour of it, so two planned posts never land next to each other.
 */
export function freeSlots(
  slots,
  timeZone,
  entries = [],
  { now = new Date(), accountIds = [], count = Infinity, days = POSTING_SLOT_LOOKAHEAD_DAYS } = {},
) {
  const accounts = new Set(accountIds);
  const taken = entries
    .filter((entry) => !NOT_TAKING_A_SLOT.has(entry.state))
    .filter((entry) => accounts.size === 0 || accounts.has(entry.socialAccountId))
    .map((entry) => new Date(entry.at).getTime());
  const out = [];
  for (const slot of upcomingSlots(slots, timeZone, now, days)) {
    if (out.length >= count) break;
    const at = slot.instant.getTime();
    if (taken.some((time) => Math.abs(time - at) < POSTING_SLOT_GAP_MS)) continue;
    taken.push(at);
    out.push(slot);
  }
  return out;
}

/** "Tuesday 9 December, 10:00" for a slot: the day and time as the AI is told them. */
export function slotLongLabel(slot) {
  const { instant } = zonedToInstant(slot);
  if (!instant) return `${slot.date} ${slot.time}`;
  const day = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: slot.timeZone,
  }).format(instant);
  return `${day}, ${slot.time}`;
}

/**
 * The free posting times of the next `days` days for `accountIds`:
 * `{ slots, loading, hasSchedule }`. `slots` is empty while the calendar loads.
 */
export function useFreePostingSlots(
  workspace,
  { accountIds = [], days = 7, now = new Date(), enabled = true } = {},
) {
  const schedule = workspace?.postingSlots ?? [];
  const timeZone = workspace?.timezone || 'UTC';
  const from = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000 - POSTING_SLOT_GAP_MS);
  const to = new Date(from.getTime() + (days + 2) * DAY_MS);
  const calendar = usePublishCalendar(workspace?.id, {
    from,
    to,
    enabled: enabled && schedule.length > 0,
  });
  if (!schedule.length) return { slots: [], loading: false, hasSchedule: false };
  if (!calendar.data) return { slots: [], loading: calendar.isPending, hasSchedule: true };
  return {
    slots: freeSlots(schedule, timeZone, calendar.data.entries ?? [], { now, accountIds, days }),
    loading: false,
    hasSchedule: true,
  };
}

/** "Tue 9 Dec, 10:00" for a `{ date, time, timeZone }`. */
export function slotLabel(schedule) {
  const { instant } = zonedToInstant(schedule);
  if (!instant) return `${schedule.date} ${schedule.time}`;
  const day = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: schedule.timeZone,
  }).format(instant);
  return `${day}, ${schedule.time}`;
}

/** Long form for screen readers and the hint below the button. */
export function slotDescription(schedule) {
  const { instant } = zonedToInstant(schedule);
  return instant ? formatInZone(instant, schedule.timeZone) : '';
}

/**
 * `{ schedule, label, count }` for the "Next free posting time" button, or `null` when the
 * workspace has no posting schedule, while the calendar loads, or when every slot is taken.
 * `count` is how many posting times a week the workspace has.
 */
export function useNextPostingSlot(
  workspace,
  { accountIds = [], now = new Date(), enabled = true } = {},
) {
  const slots = workspace?.postingSlots ?? [];
  const timeZone = workspace?.timezone || 'UTC';
  // Whole hours, so the calendar is not asked again on every tick of the clock.
  const from = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000 - POSTING_SLOT_GAP_MS);
  const to = new Date(from.getTime() + (POSTING_SLOT_LOOKAHEAD_DAYS + 2) * DAY_MS);
  const calendar = usePublishCalendar(workspace?.id, {
    from,
    to,
    enabled: enabled && slots.length > 0,
  });
  if (!slots.length || !calendar.data) return null;
  const schedule = nextFreeSlot(slots, timeZone, calendar.data.entries ?? [], { now, accountIds });
  if (!schedule) return null;
  return { schedule, label: slotLabel(schedule), count: slots.length };
}
