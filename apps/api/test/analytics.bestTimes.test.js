import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/models/index.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import { analyticsModels, analyticsUrl, grant, makeJob, postInsight } from './analyticsFixtures.js';

/** GET /analytics/best-times: the workspace's own posts grouped by weekday and time of day. */

const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const at = (n, time) => `${day(n)}T${time}Z`;
const RANGE = `?startDate=${day(20)}&endDate=${day(0)}`;

let team;
let ws;
let pageA;
let pageB;

const bestTimes = (token, query = RANGE) => as(token).get(analyticsUrl(ws, `/best-times${query}`));

/** One real published post on `account`, `n` days ago at `time` UTC, with `metrics`. */
async function post(account, n, time, metrics) {
  const { destinations } = await makeJob(ws, {
    createdAt: at(n, time),
    simulated: false,
    destinations: [
      { account, state: 'PUBLISHED', completedAt: at(n, time), externalPostId: `1_${n}${time}` },
    ],
  });
  if (metrics) await postInsight(ws, destinations[0], metrics);
}

beforeAll(async () => {
  await Promise.all(analyticsModels.map((Model) => Model.init()));
});

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  await Workspace.updateOne({ _id: ws }, { $set: { timezone: 'UTC' } });
  const seeded = await seedSocialAccounts(ws, team.owner.user.id, { pages: 2, instagram: 0 });
  [pageA, pageB] = seeded.accounts;
});

describe('best time to post', () => {
  it('suggests nothing until enough posts have numbers', async () => {
    for (const n of [1, 2, 3]) await post(pageA, n, '18:30:00', { engagement: 50 });
    await post(pageA, 4, '09:00:00'); // published, but Meta shared nothing for it
    const res = await bestTimes(team.owner.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      metric: 'engagement',
      posts: { published: 4, withData: 3 },
      minPosts: 6,
      enough: false,
      best: null,
    });
    expect(res.body.slots).toHaveLength(8);
    expect(res.body.slots[6]).toMatchObject({ startHour: 18, posts: 3, average: 50 });
  });

  it('finds the time of day whose posts did best', async () => {
    for (const n of [1, 2, 3, 4]) await post(pageA, n, '18:30:00', { engagement: 100 });
    for (const n of [5, 6, 7, 8]) await post(pageB, n, '09:15:00', { engagement: 20 });
    const { body } = await bestTimes(team.owner.token);
    expect(body.enough).toBe(true);
    expect(body.posts).toEqual({ published: 8, withData: 8 });
    expect(body.best.slot).toMatchObject({ startHour: 18, average: 100 });
    // 100 against the average of all eight posts (60): two thirds better.
    expect(body.best.slot.liftPercent).toBe(67);
    expect(body.slots[3]).toMatchObject({ startHour: 9, posts: 4, average: 20 });
    expect(body.weekdays.reduce((sum, w) => sum + w.posts, 0)).toBe(8);
  });

  it('uses views when too few posts report engagement', async () => {
    for (const n of [1, 2, 3, 4, 5, 6]) await post(pageA, n, '12:00:00', { views: n * 10 });
    await post(pageA, 7, '12:00:00', { views: 5, engagement: 1 });
    const { body } = await bestTimes(team.owner.token);
    expect(body.metric).toBe('views');
    expect(body.posts.withData).toBe(7);
  });

  it('counts the time in the workspace time zone', async () => {
    await Workspace.updateOne({ _id: ws }, { $set: { timezone: 'Asia/Kolkata' } });
    // 20:00 UTC is 01:30 the next morning in India.
    await post(pageA, 2, '20:00:00', { engagement: 10 });
    const { body } = await bestTimes(team.owner.token);
    expect(body.slots[0]).toMatchObject({ startHour: 0, posts: 1 });
    expect(body.range.timeZone).toBe('Asia/Kolkata');
  });

  it('only counts accounts the member may use, and leaves out simulated posts', async () => {
    await post(pageA, 1, '10:00:00', { engagement: 5 });
    await post(pageB, 2, '10:00:00', { engagement: 7 });
    await makeJob(ws, {
      createdAt: at(3, '10:00:00'),
      simulated: true,
      destinations: [{ account: pageA, state: 'PUBLISHED', completedAt: at(3, '10:00:00') }],
    });
    await grant(team.editor, [pageA]);
    const { body } = await bestTimes(team.editor.token);
    expect(body.posts).toEqual({ published: 1, withData: 1 });
    expect((await bestTimes(team.owner.token)).body.posts.withData).toBe(2);
    expect((await bestTimes(team.owner.token, `${RANGE}&nonsense=1`)).status).toBe(422);
  });
});
