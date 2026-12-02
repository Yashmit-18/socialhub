import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Membership, PublishDestination } from '../src/models/index.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { as, createWorkspace, registerUser, seedSocialAccounts, seedTeam } from './helpers.js';
import {
  createDraft,
  createTestQueue,
  giveTokens,
  publish,
  publishUrl,
} from './publishFixtures.js';

/** GET /publish-jobs/calendar: the month view of posts (SIMULATED mode, nothing leaves). */

const DAY = 86_400_000;
let team;
let ws;
let queue;
let pages;

const calendar = (token, from, to, workspaceId = ws) =>
  as(token).get(
    publishUrl(
      workspaceId,
      `/calendar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
    ),
  );

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  const seeded = await seedSocialAccounts(ws, team.owner.user.id, { pages: 2, instagram: 0 });
  pages = seeded.accounts.filter((a) => a.platform === 'FACEBOOK_PAGE');
  await giveTokens(pages);
  queue = createTestQueue();
  setPublishQueueForTests(queue);
  setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
});

describe('the publishing calendar', () => {
  it('places published posts at their publish time and scheduled ones at their time', async () => {
    const now = Date.now();
    const sent = await createDraft(team.owner.token, ws, {
      accounts: pages,
      caption: 'Sale starts today',
    });
    expect((await publish(team.owner.token, ws, { contentPackageId: sent.id })).status).toBe(201);
    await queue.deliver();

    const later = new Date(now + 3 * DAY);
    later.setUTCSeconds(0, 0);
    const planned = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      caption: 'Weekend offer',
    });
    const scheduled = await publish(team.owner.token, ws, {
      contentPackageId: planned.id,
      scheduledAt: later.toISOString(),
    });
    expect(scheduled.status).toBe(201);

    const res = await calendar(team.owner.token, new Date(now - DAY), new Date(now + 10 * DAY));
    expect(res.status).toBe(200);
    expect(res.body.truncated).toBe(false);
    const { entries } = res.body;
    expect(entries).toHaveLength(3);
    const published = entries.filter((e) => e.state === 'PUBLISHED');
    expect(published.map((e) => e.accountName).sort()).toEqual(['Page 0', 'Page 1']);
    expect(published[0]).toMatchObject({
      timeKind: 'done',
      simulated: true,
      externalUrl: null,
      captionPreview: 'Sale starts today',
      mediaCount: 0,
      hasVideo: false,
    });
    const upcoming = entries.find((e) => e.state === 'SCHEDULED');
    expect(upcoming).toMatchObject({
      timeKind: 'scheduled',
      accountName: 'Page 0',
      captionPreview: 'Weekend offer',
      jobId: scheduled.body.publishJob.id,
    });
    expect(new Date(upcoming.at).getTime()).toBe(later.getTime());
    // Sorted by time: the published ones first.
    expect(entries.at(-1).id).toBe(upcoming.id);

    // A range that ends before the scheduled post leaves it out.
    const early = await calendar(team.owner.token, new Date(now - DAY), new Date(now + DAY));
    expect(early.body.entries.map((e) => e.state)).toEqual(['PUBLISHED', 'PUBLISHED']);
  });

  it('never shows a token or anything beyond the short preview', async () => {
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      caption: 'x'.repeat(400),
    });
    await publish(team.owner.token, ws, { contentPackageId: draft.id });
    const now = Date.now();
    const res = await calendar(team.owner.token, new Date(now - DAY), new Date(now + DAY));
    expect(res.body.entries[0].captionPreview).toHaveLength(120);
    expect(JSON.stringify(res.body)).not.toMatch(/SECRET|token/i);
  });

  it('refuses a missing, reversed or too-long range', async () => {
    const now = new Date();
    const url = (suffix) => as(team.owner.token).get(publishUrl(ws, `/calendar${suffix}`));
    expect((await url('')).status).toBe(422);
    expect((await url('?from=nonsense&to=2026-01-01')).status).toBe(422);
    expect((await calendar(team.owner.token, now, new Date(now - DAY))).status).toBe(422);
    expect((await calendar(team.owner.token, now, new Date(now.getTime() + 46 * DAY))).status).toBe(
      422,
    );
    expect((await calendar(team.owner.token, now, new Date(now.getTime() + 45 * DAY))).status).toBe(
      200,
    );
  });

  it('leaves out posts a member may not see, and other workspaces', async () => {
    const both = await createDraft(team.owner.token, ws, { accounts: pages, caption: 'Both' });
    await publish(team.owner.token, ws, { contentPackageId: both.id });
    const own = await createDraft(team.owner.token, ws, { accounts: [pages[0]], caption: 'Own' });
    await publish(team.owner.token, ws, { contentPackageId: own.id });
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [pages[0]._id] } } },
    );
    const now = Date.now();
    const range = [new Date(now - DAY), new Date(now + DAY)];
    expect((await calendar(team.owner.token, ...range)).body.entries).toHaveLength(3);
    const seen = (await calendar(team.editor.token, ...range)).body;
    expect(seen.entries.map((e) => e.captionPreview)).toEqual(['Own']);
    expect(JSON.stringify(seen)).not.toContain('Both');

    const stranger = await registerUser({ name: 'Stranger' });
    const other = await createWorkspace(stranger.token, { name: 'Other' });
    expect((await calendar(stranger.token, ...range, other.workspace.id)).body.entries).toEqual([]);
    expect((await calendar(stranger.token, ...range)).status).toBe(404);
  });

  it('shows a deleted Facebook post without its link', async () => {
    const draft = await createDraft(team.owner.token, ws, { accounts: [pages[0]] });
    await publish(team.owner.token, ws, { contentPackageId: draft.id });
    await queue.deliver();
    await PublishDestination.updateMany({}, { $set: { postDeletedAt: new Date() } });
    const now = Date.now();
    const [entry] = (await calendar(team.owner.token, new Date(now - DAY), new Date(now + DAY)))
      .body.entries;
    // Simulated posts never count as deleted real posts.
    expect(entry).toMatchObject({ postDeleted: false, externalUrl: null });
  });
});
