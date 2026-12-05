import { describe, expect, it } from 'vitest';
import { repeatTimes, runOneByOne, shiftByDays } from './bulkActions.js';

const NOW = new Date('2026-03-01T12:00:00Z');
const iso = (d) => d.toISOString();

describe('shiftByDays', () => {
  it('keeps the time of day in the zone, across a clock change', () => {
    // Clocks go forward in New York on 8 March 2026: 09:00 stays 09:00 local.
    const before = '2026-03-05T14:00:00Z'; // 09:00 EST
    const { instant } = shiftByDays(before, 7, 'America/New_York', NOW);
    expect(iso(instant)).toBe('2026-03-12T13:00:00.000Z'); // 09:00 EDT
  });

  it('moves earlier with a negative number, and refuses a time in the past', () => {
    expect(iso(shiftByDays('2026-03-10T09:00:00Z', -2, 'UTC', NOW).instant)).toBe(
      '2026-03-08T09:00:00.000Z',
    );
    expect(shiftByDays('2026-03-02T09:00:00Z', -3, 'UTC', NOW).error).toMatch(/already passed/);
  });

  it('refuses a time beyond the schedule limit', () => {
    expect(shiftByDays('2026-05-20T09:00:00Z', 20, 'UTC', NOW).error).toMatch(/at most 90 days/);
  });
});

describe('repeatTimes', () => {
  it('lists the extra times, not the first one', () => {
    const { instants } = repeatTimes(
      '2026-03-02T09:00:00Z',
      { every: 'week', more: 3 },
      'UTC',
      NOW,
    );
    expect(instants.map(iso)).toEqual([
      '2026-03-09T09:00:00.000Z',
      '2026-03-16T09:00:00.000Z',
      '2026-03-23T09:00:00.000Z',
    ]);
  });

  it('every month keeps the day, or uses the last day of a shorter month', () => {
    const { instants } = repeatTimes(
      '2026-01-31T09:00:00Z',
      { every: 'month', more: 2 },
      'UTC',
      new Date('2026-01-15T12:00:00Z'),
    );
    expect(instants.map(iso)).toEqual(['2026-02-28T09:00:00.000Z', '2026-03-31T09:00:00.000Z']);
  });

  it('says which repeat is too far ahead, and checks the count', () => {
    expect(
      repeatTimes('2026-03-02T09:00:00Z', { every: 'month', more: 4 }, 'UTC', NOW).error,
    ).toMatch(/^Repeat 3 cannot be scheduled/);
    expect(repeatTimes('2026-03-02T09:00:00Z', { every: 'day', more: 0 }, 'UTC', NOW).error).toBe(
      'Choose from 1 to 11 more times.',
    );
    expect(repeatTimes('2026-03-02T09:00:00Z', { every: 'day', more: 12 }, 'UTC', NOW).error).toBe(
      'Choose from 1 to 11 more times.',
    );
    expect(repeatTimes('2026-03-02T09:00:00Z', { every: 'year', more: 1 }, 'UTC', NOW).error).toBe(
      'Choose how often the post repeats.',
    );
  });
});

describe('runOneByOne', () => {
  it('runs one after the other and collects failures with their message', async () => {
    const order = [];
    const progress = [];
    const result = await runOneByOne(
      [1, 2, 3],
      async (n) => {
        order.push(`start ${n}`);
        await new Promise((r) => setTimeout(r, 1));
        order.push(`end ${n}`);
        if (n === 2) throw Object.assign(new Error('Nope.'), { details: {} });
        return n * 10;
      },
      { onProgress: (count) => progress.push(count) },
    );
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3']);
    expect(result.done.map((d) => d.result)).toEqual([10, 30]);
    expect(result.failed).toEqual([{ item: 2, message: 'Nope.' }]);
    expect(progress).toEqual([1, 2, 3]);
  });
});
