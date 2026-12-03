import { describe, expect, it } from 'vitest';
import { nextFreeSlot, slotLabel, upcomingSlots } from './postingSlots.js';

// Thursday 3 December 2026, 09:00 UTC (14:30 in India).
const NOW = new Date('2026-12-03T09:00:00.000Z');
const TUE_THU_SAT = [
  { weekday: 1, time: '10:00' },
  { weekday: 3, time: '10:00' },
  { weekday: 5, time: '10:00' },
];
const entry = (at, overrides = {}) => ({
  at,
  socialAccountId: 'a1',
  state: 'SCHEDULED',
  ...overrides,
});

describe('posting schedule times', () => {
  it('lists the coming slot moments in time order, in the workspace time zone', () => {
    const slots = upcomingSlots(TUE_THU_SAT, 'UTC', NOW, 7);
    expect(slots.map((s) => `${s.date} ${s.time}`)).toEqual([
      '2026-12-03 10:00',
      '2026-12-05 10:00',
      '2026-12-08 10:00',
      '2026-12-10 10:00',
    ]);
    // 10:00 in India on Thursday has already passed (it is 14:30 there).
    const india = upcomingSlots(TUE_THU_SAT, 'Asia/Kolkata', NOW, 7);
    expect(india[0]).toMatchObject({ date: '2026-12-05', time: '10:00' });
    expect(india[0].instant.toISOString()).toBe('2026-12-05T04:30:00.000Z');
  });

  it('skips a slot that is too close to now to schedule', () => {
    const almost = new Date('2026-12-03T09:59:00.000Z');
    expect(upcomingSlots(TUE_THU_SAT, 'UTC', almost, 2)[0].date).toBe('2026-12-05');
  });

  it('gives nothing without a schedule', () => {
    expect(upcomingSlots([], 'UTC', NOW)).toEqual([]);
    expect(nextFreeSlot([], 'UTC', [], { now: NOW })).toBeNull();
  });
});

describe('the next free posting time', () => {
  it('is the first slot when nothing is planned', () => {
    expect(nextFreeSlot(TUE_THU_SAT, 'UTC', [], { now: NOW })).toEqual({
      date: '2026-12-03',
      time: '10:00',
      timeZone: 'UTC',
    });
  });

  it('skips slots an account already posts near, but not failed or cancelled posts', () => {
    const entries = [
      entry('2026-12-03T10:15:00.000Z'),
      entry('2026-12-05T10:00:00.000Z', { state: 'FAILED' }),
    ];
    expect(nextFreeSlot(TUE_THU_SAT, 'UTC', entries, { now: NOW, accountIds: ['a1'] })).toEqual({
      date: '2026-12-05',
      time: '10:00',
      timeZone: 'UTC',
    });
  });

  it('only counts posts to the chosen accounts', () => {
    const entries = [entry('2026-12-03T10:00:00.000Z', { socialAccountId: 'other' })];
    expect(nextFreeSlot(TUE_THU_SAT, 'UTC', entries, { now: NOW, accountIds: ['a1'] }).date).toBe(
      '2026-12-03',
    );
    // Without accounts, any post takes the slot.
    expect(nextFreeSlot(TUE_THU_SAT, 'UTC', entries, { now: NOW }).date).toBe('2026-12-05');
  });

  it('leaves a post 30 minutes or more away alone', () => {
    const entries = [entry('2026-12-03T10:30:00.000Z')];
    expect(nextFreeSlot(TUE_THU_SAT, 'UTC', entries, { now: NOW }).date).toBe('2026-12-03');
  });

  it('is null when every slot of the next two weeks is taken', () => {
    const entries = upcomingSlots(TUE_THU_SAT, 'UTC', NOW).map((s) =>
      entry(s.instant.toISOString()),
    );
    expect(nextFreeSlot(TUE_THU_SAT, 'UTC', entries, { now: NOW })).toBeNull();
  });

  it('reads as a short day and time', () => {
    expect(slotLabel({ date: '2026-12-05', time: '10:00', timeZone: 'Asia/Kolkata' })).toBe(
      'Sat 5 Dec, 10:00',
    );
  });
});
