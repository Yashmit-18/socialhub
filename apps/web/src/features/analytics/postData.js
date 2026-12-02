/**
 * Shaping of a post's saved readings for the history chart and its table. Pure functions: a
 * day without a reading stays a gap (null), never a 0 and never a carried-over value.
 */
import { isNumber } from './format.js';

const DAY = 86_400_000;
// Longer than any range the API serves; only a guard against a broken date.
const MAX_DAYS = 400;

/**
 * One point per calendar day from the first to the last reading: `{ day, value }`, with null
 * for the days in between on which nothing was read.
 */
export function historyPoints(series, metric) {
  const readings = (series ?? []).filter((reading) => reading?.day);
  if (readings.length === 0) return [];
  const byDay = new Map(readings.map((reading) => [reading.day, reading]));
  const first = Date.parse(`${readings[0].day}T00:00:00Z`);
  const last = Date.parse(`${readings.at(-1).day}T00:00:00Z`);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return [];
  const points = [];
  for (let t = first, n = 0; t <= last && n < MAX_DAYS; t += DAY, n += 1) {
    const day = new Date(t).toISOString().slice(0, 10);
    const value = byDay.get(day)?.metrics?.[metric];
    points.push({ day, value: isNumber(value) ? value : null });
  }
  return points;
}

/**
 * The readings that have this metric, oldest first, each with its change since the reading
 * before it (null for the first one).
 */
export function historyRows(series, metric) {
  const rows = [];
  let previous = null;
  for (const reading of series ?? []) {
    const value = reading?.metrics?.[metric];
    if (!isNumber(value)) continue;
    rows.push({
      day: reading.day,
      fetchedAt: reading.fetchedAt ?? null,
      value,
      change: previous === null ? null : value - previous,
    });
    previous = value;
  }
  return rows;
}

/** The metrics (of `keys`) that at least one reading has a number for. */
export function reportedMetrics(series, keys) {
  return keys.filter((key) => (series ?? []).some((reading) => isNumber(reading?.metrics?.[key])));
}
