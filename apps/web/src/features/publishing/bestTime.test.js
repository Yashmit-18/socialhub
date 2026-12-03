import { describe, expect, it } from 'vitest';
import { bestTimeLabel, nextBestSchedule } from './bestTime.js';

// Wednesday 2 December 2026, 12:00 UTC.
const NOW = new Date('2026-12-02T12:00:00Z');
const best = (weekday, startHour) => ({
  weekday: weekday === null ? null : { weekday, average: 10, liftPercent: 20 },
  slot:
    startHour === null ? null : { slot: startHour / 3, startHour, average: 10, liftPercent: 30 },
});

describe('the next best time', () => {
  it('is the next matching weekday at the start of the best time slot', () => {
    // Thursday (3) 18:00 → tomorrow.
    expect(nextBestSchedule(best(3, 18), 'UTC', NOW)).toEqual({
      date: '2026-12-03',
      time: '18:00',
      timeZone: 'UTC',
    });
    // Wednesday 18:00 is still ahead today.
    expect(nextBestSchedule(best(2, 18), 'UTC', NOW).date).toBe('2026-12-02');
    // Wednesday 09:00 has passed: next week.
    expect(nextBestSchedule(best(2, 9), 'UTC', NOW).date).toBe('2026-12-09');
  });

  it('uses only the time, or only the day, when that is all that stands out', () => {
    expect(nextBestSchedule(best(null, 9), 'UTC', NOW)).toMatchObject({
      date: '2026-12-03',
      time: '09:00',
    });
    expect(nextBestSchedule(best(5, null), 'UTC', NOW)).toMatchObject({
      date: '2026-12-05',
      time: '10:00',
    });
    expect(nextBestSchedule(best(null, null), 'UTC', NOW)).toBeNull();
    expect(nextBestSchedule(null, 'UTC', NOW)).toBeNull();
  });

  it('counts days and hours in the workspace time zone', () => {
    // 12:00 UTC is 17:30 in India: 18:00 today is still ahead there.
    expect(nextBestSchedule(best(2, 18), 'Asia/Kolkata', NOW)).toEqual({
      date: '2026-12-02',
      time: '18:00',
      timeZone: 'Asia/Kolkata',
    });
  });

  it('names the suggestion', () => {
    expect(bestTimeLabel(best(3, 18))).toBe('Thursday 18:00');
    expect(bestTimeLabel(best(null, 9))).toBe('09:00');
  });
});
