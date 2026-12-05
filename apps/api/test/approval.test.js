import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActivityLog, Membership, PublishJob } from '../src/models/index.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { addMember, as, seedSocialAccounts, seedTeam } from './helpers.js';
import { createDraft, createTestQueue, giveTokens, publish } from './publishFixtures.js';

/**
 * Approval: a workspace can require that editors' drafts are reviewed. Editors then send drafts
 * for review instead of publishing; owners and admins approve them, ask for changes, or publish
 * them. SIMULATED publishing with the test-only queue; nothing contacts Meta or Redis.
 */

let team;
let ws;
let pages;

const wsUrl = (suffix = '') => `/api/v1/workspaces/${ws}${suffix}`;
const draftUrl = (id, suffix = '') => wsUrl(`/content-packages/${id}${suffix}`);
const setApproval = (approvalRequired, token = team.owner.token) =>
  as(token).patch(wsUrl()).send({ approvalRequired });
const requestReview = (token, id, note = '') =>
  as(token).post(draftUrl(id, '/review')).send({ note });
const decide = (token, id, body) => as(token).post(draftUrl(id, '/review/decision')).send(body);
const getDraft = async (token, id) => (await as(token).get(draftUrl(id))).body.contentPackage;

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  const seeded = await seedSocialAccounts(ws, team.owner.user.id, { pages: 1, instagram: 0 });
  pages = seeded.accounts;
  await giveTokens(pages);
  // Editors use the accounts they are given.
  await Membership.updateOne(
    { _id: team.editor.membershipId },
    { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: pages.map((p) => p._id) } } },
  );
  setPublishQueueForTests(createTestQueue());
  setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
});

describe('the approval setting', () => {
  it('is off by default: editors publish as before', async () => {
    const draft = await createDraft(team.editor.token, ws, { accounts: pages });
    const res = await publish(team.editor.token, ws, { contentPackageId: draft.id });
    expect(res.status).toBe(201);
  });

  it('when on, editors can no longer publish, and their permissions say so', async () => {
    expect((await setApproval(true)).body.workspace.approvalRequired).toBe(true);

    const me = await as(team.editor.token).get(wsUrl());
    expect(me.body.workspace.approvalRequired).toBe(true);
    expect(me.body.membership.permissions).not.toContain('content:publish');
    expect(me.body.membership.permissions).toContain('content:create');

    const draft = await createDraft(team.editor.token, ws, { accounts: pages });
    const res = await publish(team.editor.token, ws, { contentPackageId: draft.id });
    expect(res.status).toBe(403);
    expect(await PublishJob.countDocuments()).toBe(0);

    // Owners keep publishing.
    const owner = await publish(team.owner.token, ws, { contentPackageId: draft.id });
    expect(owner.status).toBe(201);
    const ownerView = await as(team.owner.token).get(wsUrl());
    expect(ownerView.body.membership.permissions).toContain('content:publish');
  });

  it('only owners and admins change it', async () => {
    expect((await setApproval(true, team.editor.token)).status).toBe(403);
    expect((await setApproval(true, team.admin.token)).status).toBe(200);
    expect((await setApproval(false, team.admin.token)).body.workspace.approvalRequired).toBe(
      false,
    );
  });
});

describe('reviewing a draft', () => {
  beforeEach(async () => {
    await setApproval(true);
  });

  it('goes from review to changes to approval, with notes, people and activity', async () => {
    const draft = await createDraft(team.editor.token, ws, {
      accounts: pages,
      caption: 'Diwali offer',
    });

    const sent = await requestReview(team.editor.token, draft.id, 'Please check the price');
    expect(sent.status).toBe(200);
    expect(sent.body.contentPackage.review).toMatchObject({
      state: 'PENDING',
      note: 'Please check the price',
      requestedBy: { name: 'Eddie Editor' },
    });
    expect((await requestReview(team.editor.token, draft.id)).status).toBe(409);

    // The queue: owners list the drafts waiting for them.
    const queue = await as(team.owner.token).get(wsUrl('/content-packages')).query({
      review: 'PENDING',
    });
    expect(queue.body.items.map((item) => item.id)).toEqual([draft.id]);

    // Asking for changes needs a comment.
    const version = (await getDraft(team.owner.token, draft.id)).version;
    expect(
      (await decide(team.owner.token, draft.id, { decision: 'REQUEST_CHANGES', version })).status,
    ).toBe(422);
    const back = await decide(team.owner.token, draft.id, {
      decision: 'REQUEST_CHANGES',
      comment: 'The price should be 499',
      version,
    });
    expect(back.body.contentPackage.review).toMatchObject({
      state: 'CHANGES_REQUESTED',
      comment: 'The price should be 499',
      reviewedBy: { name: expect.any(String) },
    });

    // The editor fixes it (still in review) and sends it again.
    const current = await getDraft(team.editor.token, draft.id);
    const edited = await as(team.editor.token).patch(draftUrl(draft.id)).send({
      version: current.version,
      caption: 'Diwali offer: 499',
      targetAccountIds: current.targetAccountIds,
      media: [],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.contentPackage.review.state).toBe('CHANGES_REQUESTED');
    await requestReview(team.editor.token, draft.id);

    // An approval names the version read: an older one approves nothing.
    expect(
      (await decide(team.owner.token, draft.id, { decision: 'APPROVE', version: current.version }))
        .status,
    ).toBe(409);
    const ok = await decide(team.owner.token, draft.id, {
      decision: 'APPROVE',
      version: edited.body.contentPackage.version,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.contentPackage.review.state).toBe('APPROVED');

    const actions = (await ActivityLog.find({ action: /^content_review\./ }).sort({ _id: 1 })).map(
      (entry) => entry.action,
    );
    expect(actions).toEqual([
      'content_review.requested',
      'content_review.changes_requested',
      'content_review.requested',
      'content_review.approved',
    ]);
  });

  it('editors cannot decide on reviews, viewers cannot send drafts for review', async () => {
    const draft = await createDraft(team.editor.token, ws, { accounts: pages });
    await requestReview(team.editor.token, draft.id);
    const { version } = await getDraft(team.editor.token, draft.id);
    expect(
      (await decide(team.editor.token, draft.id, { decision: 'APPROVE', version })).status,
    ).toBe(403);
    expect((await requestReview(team.viewer.token, draft.id)).status).toBe(403);
  });

  it('a reviewer who publishes the draft approves it by doing so', async () => {
    const draft = await createDraft(team.editor.token, ws, { accounts: pages });
    await requestReview(team.editor.token, draft.id);
    const res = await publish(team.owner.token, ws, { contentPackageId: draft.id });
    expect(res.status).toBe(201);
    const review = (await getDraft(team.owner.token, draft.id)).review;
    expect(review.state).toBe('APPROVED');
    expect(review.reviewedBy.id).toBe(team.owner.user.id);
  });

  it('editing an approved draft ends its review; the author can also withdraw it', async () => {
    const draft = await createDraft(team.editor.token, ws, { accounts: pages });
    await requestReview(team.editor.token, draft.id);
    await decide(team.owner.token, draft.id, { decision: 'APPROVE', version: draft.version });
    const edited = await as(team.editor.token)
      .patch(draftUrl(draft.id))
      .send({
        version: draft.version,
        caption: 'Changed after approval',
        targetAccountIds: [String(pages[0]._id ?? pages[0].id)],
        media: [],
      });
    expect(edited.body.contentPackage.review).toBeNull();

    await requestReview(team.editor.token, draft.id);
    const withdrawn = await as(team.editor.token).delete(draftUrl(draft.id, '/review'));
    expect(withdrawn.body.contentPackage.review).toBeNull();
    expect((await as(team.editor.token).delete(draftUrl(draft.id, '/review'))).status).toBe(409);
  });

  it('only the sender or a reviewer takes a draft out of review; approvals are not withdrawn', async () => {
    const other = await addMember(ws, team.owner.token, 'EDITOR', {
      name: 'Other Editor',
    });
    await Membership.updateOne(
      { _id: other.membershipId },
      { $set: { accountAccess: { mode: 'ALL', socialAccounts: [] } } },
    );
    const draft = await createDraft(team.editor.token, ws, { accounts: pages });
    await requestReview(team.editor.token, draft.id);
    expect((await as(other.token).delete(draftUrl(draft.id, '/review'))).status).toBe(403);

    await decide(team.owner.token, draft.id, { decision: 'APPROVE', version: draft.version });
    const res = await as(team.editor.token).delete(draftUrl(draft.id, '/review'));
    expect(res.status).toBe(409);
    expect((await getDraft(team.owner.token, draft.id)).review.state).toBe('APPROVED');
    // A reviewer may still clear it.
    expect((await as(team.owner.token).delete(draftUrl(draft.id, '/review'))).status).toBe(200);
  });
});
