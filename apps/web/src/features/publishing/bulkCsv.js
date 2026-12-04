/**
 * Bulk upload: many scheduled posts from one spreadsheet (CSV). Each row is one post with a
 * date, a time (workspace time zone) and the text. Everything is checked here first, so the
 * person sees every problem before anything is created; the API checks each post again.
 */
import { COMPOSER_LIMITS } from '@socialhub/shared';
import { scheduleProblem, zonedToInstant } from './schedule.js';

/** At most this many posts per file (two requests each, well inside the API's rate limit). */
export const BULK_MAX_ROWS = 50;

const pad = (n) => String(n).padStart(2, '0');

/**
 * RFC 4180 CSV: commas, double-quoted fields with "" for a quote, line breaks inside quotes,
 * CRLF or LF, and the byte-order mark Excel adds. Semicolons are accepted as the separator
 * when the header line uses them (Excel in many European locales).
 */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const separator =
    firstLine.split(';').length > firstLine.split(',').length && !firstLine.includes('"')
      ? ';'
      : ',';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === separator) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Blank lines (also the one a final line break leaves) are not rows.
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

/**
 * "2026-12-24", "24/12/2026", "24-12-2026" or "24.12.2026" (day first, as written in India
 * and most of the world) → "2026-12-24". Null when it is not a real date.
 */
export function readDate(value) {
  const text = String(value ?? '').trim();
  let year;
  let month;
  let day;
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) [, year, month, day] = match;
  else {
    match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (!match) return null;
    [, day, month, year] = match;
  }
  const iso = `${year}-${pad(Number(month))}-${pad(Number(day))}`;
  const check = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

/** "9:30", "09:30", "18:05" or "6:30 PM" → "HH:mm". Null when it is not a time of day. */
export function readTime(value) {
  const text = String(value ?? '')
    .trim()
    .toUpperCase();
  const match = text.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const half = match[3];
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === 'PM' ? 12 : 0);
  } else if (hour > 23) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

const HEADERS = {
  date: ['date', 'day'],
  time: ['time'],
  caption: ['caption', 'text', 'post', 'message'],
};

/**
 * Reads the file's text into posts: `{ rows, problem }`. Each row is
 * `{ line, date, time, caption, scheduledAt, error }`, where `line` is the spreadsheet's row
 * number and `error` says what is wrong with it (null when it can be scheduled). `problem` is
 * set when the file as a whole cannot be used.
 */
export function readBulkFile(text, timeZone, now = new Date()) {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], problem: 'The file is empty.' };
  const header = table[0].map((cell) => cell.trim().toLowerCase());
  const column = Object.fromEntries(
    Object.entries(HEADERS).map(([key, names]) => [
      key,
      header.findIndex((cell) => names.includes(cell)),
    ]),
  );
  const missing = Object.keys(HEADERS).filter((key) => column[key] === -1);
  if (missing.length) {
    return {
      rows: [],
      problem: `The first row must name the columns date, time and caption. Missing: ${missing.join(', ')}.`,
    };
  }
  const body = table.slice(1);
  if (body.length === 0) return { rows: [], problem: 'The file has no posts below the first row.' };
  if (body.length > BULK_MAX_ROWS) {
    return {
      rows: [],
      problem: `The file has ${body.length} posts. Upload at most ${BULK_MAX_ROWS} at a time.`,
    };
  }

  const rows = body.map((cells, index) => {
    const cell = (key) => (cells[column[key]] ?? '').trim();
    const caption = cell('caption');
    const date = readDate(cell('date'));
    const time = readTime(cell('time'));
    let error;
    let scheduledAt = null;
    if (!caption) error = 'The caption is empty.';
    else if (caption.length > COMPOSER_LIMITS.CAPTION_MAX) {
      error = `The caption is longer than ${COMPOSER_LIMITS.CAPTION_MAX.toLocaleString()} characters.`;
    } else if (!date) error = `“${cell('date')}” is not a date. Use 2026-12-24 or 24/12/2026.`;
    else if (!time) error = `“${cell('time')}” is not a time. Use 18:30 or 6:30 PM.`;
    else {
      const resolved = zonedToInstant({ date, time, timeZone });
      if (resolved.error || !resolved.instant)
        error = resolved.error ?? 'This time does not exist.';
      else {
        error = scheduleProblem(resolved.instant, now);
        scheduledAt = error ? null : resolved.instant.toISOString();
      }
    }
    return { line: index + 2, date, time, caption, scheduledAt, error };
  });
  return { rows, problem: null };
}

/** The example file offered for download. */
export function bulkTemplate(now = new Date()) {
  const day = (n) => new Date(now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  return [
    'date,time,caption',
    `${day(2)},10:00,"Good morning! Our new menu is out today."`,
    `${day(3)},18:30,"Weekend offer: 20% off everything. Visit us, or call to order."`,
    `${day(5)},12:00,"Thank you for 1,000 followers!"`,
    '',
  ].join('\r\n');
}
