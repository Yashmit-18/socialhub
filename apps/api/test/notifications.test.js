import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ContentPackage,
  Membership,
  Notification,
  PublishDestination,
} from '../src/models/index.js';
import { processDestination } from '../src/modules/publishing/publishing.processor.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import { createDraft, createTestQueue, giveTokens, publish } from './publishFixtures.js';

/**
 * The bell: reviewers hear about drafts sent for review, authors hear the decision, and a
 * post's creator hears when accounts failed. Nobody sees a notification about a draft or post
 * they may not open. SIMULATED publishing with the test-only queue; nothing contacts Meta.
 */

let team;
let ws;
let pages;

const wsUrl = (suffix = '') => `/api/v1/workspaces/${ws}${suffix}`;
const bell = async (token, query = {}) =>
  (await as(token).get(wsUrl('/notifications')).query(query)).body;
const sendForReview = (token, id, note = '') =>
  as(token)
    .post(wsUrl(`/content-packages/${id}/review`))
    .send({ note });
const decide = (token, id, body) =>
  as(token)
    .post(wsUrl(`/content-packages/${id}/review/decision`))
    .send(body);

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  const seeded = await seedSocialAccounts(ws, team.owner.user.id, { pages: 2, instagram: 0 });
  pages = seeded.accounts;
  await giveTokens(pages);
  await Membership.updateOne(
    { _id: team.editor.membershipId },
    { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [pages[0]._id] } } },
  );
  setPublishQueueForTests(createTestQueue());
  setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
  await as(team.owner.token).patch(wsUrl()).send({ approvalRequired: true });
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
});

describe('review notifications', () => {
  it('tells owners and admins, not the author, editors or viewers', async () => {
    const draft = await createDraft(team.editor.token, ws, {
      accounts: [pages[0]],
      caption: 'Diwali offer\n\nall week',
    });
    await sendForReview(team.editor.token, draft.id, 'Check the price');

    for (const reviewer of [team.owner, team.admin]) {
      const { items, unreadCount } = await bell(reviewer.token);
      expect(unreadCount).toBe(1);
      expect(items[0]).toMatchObject({
        type: 'REVIEW_REQUESTED',
        actorName: 'Eddie Editor',
        draftId: draft.id,
        preview: 'Diwali offer all week',
        message: 'Check the price',
        read: false,
      });
    }
    expect((await bell(team.editor.token)).items).toEqual([]);
    expect((await bell(team.viewer.token)).items).toEqual([]);
  });

  it('tells the author the decision, with the comment', async () => {
    const draft = await createDraft(team.editor.token, ws, { accounts: [pages[0]] });
    await sendForReview(team.editor.token, draft.id);
    await decide(team.owner.token, draft.id, {
      decision: 'REQUEST_CHANGES',
      comment: 'Price should be 499',
      version: draft.version,
    });
    let mine = await bell(team.editor.token);
    expect(mine.items[0]).toMatchObject({
      type: 'REVIEW_CHANGES_REQUESTED',
      actorName: 'Olivia Owner',
      message: 'Price should be 499',
    });

    await sendForReview(team.editor.token, draft.id);
    await decide(team.owner.token, draft.id, { decision: 'APPROVE', version: draft.version });
    mine = await bell(team.editor.token);
    expect(mine.items.map((n) => n.type)).toEqual(['REVIEW_APPROVED', 'REVIEW_CHANGES_REQUESTED']);
    expect(mine.unreadCount).toBe(2);
  });

  it('a reviewer who publishes the draft tells the author it was approved by publishing', async () => {
    const draft = await createDraft(team.editor.token, ws, { accounts: [pages[0]] });
    await sendForReview(team.editor.token, draft.id);
    expect((await publish(team.owner.token, ws, { contentPackageId: draft.id })).status).toBe(201);
    const [latest] = (await bell(team.editor.token)).items;
    expect(latest).toMatchObject({ type: 'REVIEW_APPROVED', viaPublish: true });
  });

  it('hides notifications about drafts the person can no longer see, or that were deleted', async () => {
    await as(team.owner.token).patch(wsUrl()).send({ approvalRequired: false });
    // The admin sends one; the editor (who can publish now) uses only page 0.
    const visible = await createDraft(team.admin.token, ws, { accounts: [pages[0]] });
    const hidden = await createDraft(team.admin.token, ws, { accounts: [pages[1]] });
    await sendForReview(team.admin.token, visible.id);
    await sendForReview(team.admin.token, hidden.id);
    // The editor was never told about the draft on page 1.
    const mine = await bell(team.editor.token);
    expect(mine.items.map((n) => n.draftId)).toEqual([visible.id]);

    // Access taken away later: the old notification disappears too.
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [] } } },
    );
    expect(await bell(team.editor.token)).toEqual({ items: [], unreadCount: 0 });

    // Deleted draft: gone from the owner's bell.
    await ContentPackage.deleteOne({ _id: visible.id });
    expect((await bell(team.owner.token)).items.map((n) => n.draftId)).toEqual([hidden.id]);
  });
});

describe('decisions and access', () => {
  it('does not tell a writer who lost access to the draft', async () => {
    const draft = await createDraft(team.editor.token, ws, { accounts: [pages[0]] });
    await sendForReview(team.editor.token, draft.id);
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [] } } },
    );
    await decide(team.owner.token, draft.id, { decision: 'APPROVE', version: draft.version });
    expect(await Notification.countDocuments({ user: team.editor.user.id })).toBe(0);
  });
});

describe('failed posts', () => {
  it('tells the post creator how many accounts failed', async () => {
    const failing = await seedSocialAccounts(ws, team.owner.user.id, {
      pages: 1,
      instagram: 0,
      externalUserId: 'sim-fail-x',
    });
    await giveTokens(failing.accounts);
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0], failing.accounts[0]],
      caption: 'Weekend brunch',
    });
    const res = await publish(team.owner.token, ws, { contentPackageId: draft.id });
    expect(res.status).toBe(201);
    for (const d of await PublishDestination.find({ job: res.body.publishJob.id })) {
      await processDestination(d._id);
    }
    const { items } = await bell(team.owner.token);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: 'POST_FAILED',
      jobId: res.body.publishJob.id,
      preview: 'Weekend brunch',
      failed: 1,
      published: 1,
      simulated: true,
    });
    // Nobody else hears about it, and a fully published post sends nothing.
    expect((await bell(team.admin.token)).items).toEqual([]);
  });

  it('says nothing when every account got the post', async () => {
    const draft = await createDraft(team.owner.token, ws, { accounts: pages });
    const res = await publish(team.owner.token, ws, { contentPackageId: draft.id });
    for (const d of await PublishDestination.find({ job: res.body.publishJob.id })) {
      await processDestination(d._id);
    }
    expect((await bell(team.owner.token)).items).toEqual([]);
  });
});

describe('reading notifications', () => {
  it('marks some or all as read, only one’s own', async () => {
    for (const caption of ['One', 'Two', 'Three']) {
      const draft = await createDraft(team.editor.token, ws, { accounts: [pages[0]], caption });
      await sendForReview(team.editor.token, draft.id);
    }
    const { items } = await bell(team.owner.token);
    expect(items.map((n) => n.preview)).toEqual(['Three', 'Two', 'One']);

    // Someone else's ids change nothing.
    const other = await as(team.admin.token)
      .post(wsUrl('/notifications/read'))
      .send({ ids: [items[0].id] });
    expect(other.body).toEqual({ updated: 0 });

    await as(team.owner.token)
      .post(wsUrl('/notifications/read'))
      .send({ ids: [items[0].id] });
    let after = await bell(team.owner.token);
    expect(after.unreadCount).toBe(2);
    expect(after.items[0].read).toBe(true);

    await as(team.owner.token).post(wsUrl('/notifications/read')).send({ all: true });
    after = await bell(team.owner.token);
    expect(after.unreadCount).toBe(0);
    expect((await bell(team.admin.token)).unreadCount).toBe(3);
  });

  it('validates its input and pages by limit', async () => {
    expect((await as(team.owner.token).post(wsUrl('/notifications/read')).send({})).status).toBe(
      422,
    );
    expect(
      (await as(team.owner.token).get(wsUrl('/notifications')).query({ limit: 500 })).status,
    ).toBe(422);
    for (const caption of ['A', 'B', 'C']) {
      const draft = await createDraft(team.editor.token, ws, { accounts: [pages[0]], caption });
      await sendForReview(team.editor.token, draft.id);
    }
    const two = await bell(team.owner.token, { limit: 2 });
    expect(two.items).toHaveLength(2);
    expect(two.unreadCount).toBe(3);
    expect(await Notification.countDocuments({ workspace: ws })).toBe(6);
  });

  it('is for members only', async () => {
    const res = await as(team.owner.token).get(
      '/api/v1/workspaces/0123456789abcdef01234567/notifications',
    );
    expect([403, 404]).toContain(res.status);
  });
});
