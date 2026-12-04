import { describe, expect, it } from 'vitest';
import {
  BULK_MAX_ROWS,
  bulkTemplate,
  parseCsv,
  readBulkFile,
  readDate,
  readTime,
} from './bulkCsv.js';

const NOW = new Date('2026-12-04T06:00:00.000Z'); // 11:30 in India

describe('CSV reading', () => {
  it('handles quotes, commas and line breaks inside quotes, CRLF and the Excel BOM', () => {
    const text = `${String.fromCharCode(0xfeff)}date,time,caption\r\n2026-12-10,10:00,"Hello, ""friends""\nsee you"\r\n\r\n`;
    expect(parseCsv(text)).toEqual([
      ['date', 'time', 'caption'],
      ['2026-12-10', '10:00', 'Hello, "friends"\nsee you'],
    ]);
  });

  it('accepts semicolons as the separator', () => {
    expect(parseCsv('date;time;caption\n2026-12-10;10:00;Hi')).toEqual([
      ['date', 'time', 'caption'],
      ['2026-12-10', '10:00', 'Hi'],
    ]);
  });

  it('reads dates written year first or day first, and refuses impossible ones', () => {
    expect(readDate('2026-12-24')).toBe('2026-12-24');
    expect(readDate('24/12/2026')).toBe('2026-12-24');
    expect(readDate('4-1-2027')).toBe('2027-01-04');
    expect(readDate('24.12.2026')).toBe('2026-12-24');
    expect(readDate('31/02/2026')).toBeNull();
    expect(readDate('12/24/26')).toBeNull();
    expect(readDate('tomorrow')).toBeNull();
  });

  it('reads 24-hour and AM/PM times', () => {
    expect(readTime('9:05')).toBe('09:05');
    expect(readTime('18:30')).toBe('18:30');
    expect(readTime('6:30 pm')).toBe('18:30');
    expect(readTime('12:00 AM')).toBe('00:00');
    expect(readTime('12:15 PM')).toBe('12:15');
    expect(readTime('10:00:00')).toBe('10:00');
    expect(readTime('24:00')).toBeNull();
    expect(readTime('13:00 PM')).toBeNull();
    expect(readTime('noon')).toBeNull();
  });
});

describe('reading a bulk file', () => {
  it('turns rows into posts in the workspace time zone, and explains each problem', () => {
    const text = [
      'Caption,Date,Time,notes',
      'Winter sale,24/12/2026,6:30 PM,ignored',
      ',2026-12-10,10:00,',
      'Too early,2026-12-04,11:00,',
      'Bad date,2026-13-01,10:00,',
      'Bad time,2026-12-10,25:00,',
    ].join('\n');
    const { rows, problem } = readBulkFile(text, 'Asia/Kolkata', NOW);
    expect(problem).toBeNull();
    expect(rows[0]).toMatchObject({
      line: 2,
      caption: 'Winter sale',
      date: '2026-12-24',
      time: '18:30',
      scheduledAt: '2026-12-24T13:00:00.000Z',
      error: null,
    });
    expect(rows.slice(1).map((row) => [row.line, row.error])).toEqual([
      [3, 'The caption is empty.'],
      [4, 'That time has already passed. Choose a time in the future.'],
      [5, '“2026-13-01” is not a date. Use 2026-12-24 or 24/12/2026.'],
      [6, '“25:00” is not a time. Use 18:30 or 6:30 PM.'],
    ]);
  });

  it('refuses a file without the needed columns, without posts or with too many', () => {
    expect(readBulkFile('', 'UTC', NOW).problem).toBe('The file is empty.');
    expect(readBulkFile('date,caption\n2026-12-10,Hi', 'UTC', NOW).problem).toMatch(
      /Missing: time\.$/,
    );
    expect(readBulkFile('date,time,caption\n', 'UTC', NOW).problem).toBe(
      'The file has no posts below the first row.',
    );
    const many = ['date,time,caption'];
    for (let i = 0; i <= BULK_MAX_ROWS; i += 1) many.push('2026-12-10,10:00,Hi');
    expect(readBulkFile(many.join('\n'), 'UTC', NOW).problem).toBe(
      `The file has ${BULK_MAX_ROWS + 1} posts. Upload at most ${BULK_MAX_ROWS} at a time.`,
    );
  });

  it('offers an example file that reads without problems', () => {
    const { rows, problem } = readBulkFile(bulkTemplate(NOW), 'UTC', NOW);
    expect(problem).toBeNull();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.error === null)).toBe(true);
    expect(rows[2].caption).toBe('Thank you for 1,000 followers!');
  });
});
