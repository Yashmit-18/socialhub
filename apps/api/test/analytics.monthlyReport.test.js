import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/models/index.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import { analyticsModels, analyticsUrl, grant, makeJob } from './analyticsFixtures.js';

/**
 * GET /analytics/monthly-report: one calendar month in the workspace's time zone, from
 * SocialHub's own publishing records (docs/ANALYTICS.md, "Monthly report").
 */

let team;
let ws;
let pageA;
let pageB;

const report = (token, query) => as(token).get(analyticsUrl(ws, `/monthly-report${query}`));

/** One post on `account` (real unless `simulated`). */
const post = (account, completedAt, extra = {}, { simulated = false, caption } = {}) =>
  makeJob(ws, {
    createdAt: completedAt ?? extra.scheduledAt,
    simulated,
    ...(caption ? { caption } : {}),
    destinations: [{ account, state: 'PUBLISHED', completedAt, ...extra }],
  });

beforeAll(async () => {
  await Promise.all(analyticsModels.map((Model) => Model.init()));
});

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  // India: 00:30 on 1 October there is still 30 September in UTC.
  await Workspace.updateOne({ _id: ws }, { $set: { timezone: 'Asia/Kolkata' } });
  const seeded = await seedSocialAccounts(ws, team.owner.user.id, { pages: 2, instagram: 0 });
  [pageA, pageB] = seeded.accounts;
});

describe('monthly report', () => {
  it('counts a month of posts in the workspace time zone, per Page, day and weekday', async () => {
    // Thursday 1 October 2026, 00:30 in India: in October.
    await post(
      pageA,
      '2026-09-30T19:00:00Z',
      { scheduledAt: '2026-09-30T19:00:00Z', externalUrl: 'https://www.facebook.com/1_1' },
      { caption: 'Diwali offer: 20% off everything' },
    );
    // Monday 5 October, published 40 minutes after its time: late.
    await post(pageA, '2026-10-05T05:10:00Z', { scheduledAt: '2026-10-05T04:30:00Z' });
    // Published straight away (no planned time), then deleted on Facebook.
    await post(pageB, '2026-10-05T09:00:00Z', {
      externalUrl: 'https://www.facebook.com/2_1',
      postDeletedAt: '2026-10-06T09:00:00Z',
    });
    // A practice post, counted apart.
    await post(pageB, '2026-10-12T09:00:00Z', {}, { simulated: true });
    await makeJob(ws, {
      createdAt: '2026-10-20T09:00:00Z',
      simulated: false,
      status: 'FAILED',
      destinations: [
        {
          account: pageB,
          state: 'FAILED',
          completedAt: '2026-10-20T09:00:00Z',
          error: { code: 'TOKEN_EXPIRED', message: 'secret detail', at: new Date() },
        },
      ],
    });
    // A practice post that failed: listed, marked, not counted.
    await makeJob(ws, {
      createdAt: '2026-10-21T09:00:00Z',
      simulated: true,
      status: 'FAILED',
      destinations: [
        {
          account: pageA,
          state: 'FAILED',
          completedAt: '2026-10-21T09:00:00Z',
          error: { code: 'PLATFORM_REJECTED', message: 'simulated', at: new Date() },
        },
      ],
    });
    // 1 November 00:30 in India: not in October.
    await post(pageA, '2026-10-31T19:00:00Z');
    // September (previous month), real.
    await post(pageA, '2026-09-10T09:00:00Z');

    const res = await report(team.owner.token, '?month=2026-10');
    expect(res.status).toBe(200);
    const body = res.body;
    expect(body).toMatchObject({
      month: '2026-10',
      timeZone: 'Asia/Kolkata',
      complete: true,
      totals: { published: 3, simulated: 1, failed: 1, scheduled: 2, onTime: 1, late: 1, pages: 2 },
      onTimeMinutes: 15,
      previous: { month: '2026-09', published: 1 },
      next: null,
      plannedThisMonth: null,
      postsShown: 4,
    });
    expect(body.accounts).toEqual([
      expect.objectContaining({ id: String(pageA._id), published: 2, failed: 0, simulated: 0 }),
      expect.objectContaining({ id: String(pageB._id), published: 1, failed: 1, simulated: 1 }),
    ]);
    expect(body.byDay).toHaveLength(31);
    expect(body.byDay[0]).toBe(1);
    expect(body.byDay[4]).toBe(2);
    expect(body.byDay[11]).toBe(0); // the practice post is not in the chart
    expect(body.byWeekday).toEqual([2, 0, 0, 1, 0, 0, 0]); // Monday first
    expect(body.posts.map((p) => p.publishedAt)).toEqual([
      '2026-09-30T19:00:00.000Z',
      '2026-10-05T05:10:00.000Z',
      '2026-10-05T09:00:00.000Z',
      '2026-10-12T09:00:00.000Z',
    ]);
    expect(body.posts[0]).toMatchObject({
      account: { id: String(pageA._id), name: pageA.name, platform: 'FACEBOOK_PAGE' },
      captionPreview: 'Diwali offer: 20% off everything',
      url: 'https://www.facebook.com/1_1',
      simulated: false,
      deleted: false,
    });
    // A deleted post and a practice post have no link.
    expect(body.posts[2]).toMatchObject({ url: null, deleted: true });
    expect(body.posts[3]).toMatchObject({ url: null, simulated: true });
    expect(body.failures).toEqual([
      expect.objectContaining({ errorCode: 'TOKEN_EXPIRED', simulated: false }),
      expect.objectContaining({ errorCode: 'PLATFORM_REJECTED', simulated: true }),
    ]);
    // Only the code is sent, never the provider's message.
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });

  it('shows a member only the Pages they may use', async () => {
    await post(pageA, '2026-10-05T09:00:00Z');
    await post(pageB, '2026-10-06T09:00:00Z');
    await grant(team.editor, [pageA]);
    const res = await report(team.editor.token, '?month=2026-10');
    expect(res.status).toBe(200);
    expect(res.body.accounts.map((a) => a.id)).toEqual([String(pageA._id)]);
    expect(res.body.posts).toHaveLength(1);
    expect(res.body.totals.published).toBe(1);

    const one = await report(team.owner.token, `?month=2026-10&accountId=${pageB._id}`);
    expect(one.body.accounts.map((a) => a.id)).toEqual([String(pageB._id)]);
    const hidden = await report(team.editor.token, `?month=2026-10&accountId=${pageB._id}`);
    expect(hidden.status).toBe(404);
  });

  it('for this month: what is still planned, and next month', async () => {
    await Workspace.updateOne({ _id: ws }, { $set: { timezone: 'UTC' } });
    const now = new Date();
    const month = now.toISOString().slice(0, 7);
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 3, 10));
    const endOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const soon = new Date(Math.min(now.getTime() + 60_000, endOfMonth.getTime() - 1000));
    await makeJob(ws, {
      createdAt: now.toISOString(),
      status: 'SCHEDULED',
      simulated: false,
      destinations: [
        { account: pageA, state: 'SCHEDULED', scheduledAt: nextMonth.toISOString() },
        { account: pageB, state: 'SCHEDULED', scheduledAt: nextMonth.toISOString() },
      ],
    });
    await makeJob(ws, {
      createdAt: now.toISOString(),
      status: 'SCHEDULED',
      simulated: false,
      destinations: [{ account: pageA, state: 'SCHEDULED', scheduledAt: soon.toISOString() }],
    });
    const res = await report(team.owner.token, `?month=${month}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      complete: false,
      next: { planned: 2 },
      plannedThisMonth: soon > now ? 1 : 0,
    });

    const future = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
      .toISOString()
      .slice(0, 7);
    expect((await report(team.owner.token, `?month=${future}`)).status).toBe(422);
    expect((await report(team.owner.token, '?month=2026-13')).status).toBe(422);
    expect((await report(team.owner.token, '')).status).toBe(422);
  });
});
