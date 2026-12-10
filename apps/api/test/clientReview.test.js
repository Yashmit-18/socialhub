import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { outbox } from '../src/lib/mailer.js';
import {
  ClientFeedback,
  ClientReviewLink,
  Membership,
  Notification,
  User,
} from '../src/models/index.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { api, as, seedSocialAccounts, seedTeam } from './helpers.js';
import {
  createDraft,
  createTestQueue,
  giveTokens,
  publish,
  publishUrl,
} from './publishFixtures.js';

/** Client review links: made by members, opened by clients without an account. SIMULATED only. */
const DAY = 86_400_000;
let team;
let ws;
let pages;

const links = (suffix = '') => `/api/v1/workspaces/${ws}/client-review-links${suffix}`;
const tokenOf = (url) => url.split('/review/')[1];
const open = (token) => api().get(`/api/v1/client-review/${token}`);
const answer = (token, body) => api().post(`/api/v1/client-review/${token}/feedback`).send(body);

beforeEach(async () => {
  outbox.length = 0;
  team = await seedTeam();
  ws = team.workspace.id;
  pages = (await seedSocialAccounts(ws, team.owner.user.id, { pages: 2, instagram: 0 })).accounts;
  await giveTokens(pages);
  setPublishQueueForTests(createTestQueue());
  setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
});

async function schedule(caption, accounts, inDays = 2) {
  const draft = await createDraft(team.owner.token, ws, {
    accounts,
    caption,
    hashtags: ['bakery'],
  });
  const res = await publish(team.owner.token, ws, {
    contentPackageId: draft.id,
    scheduledAt: new Date(Date.now() + inDays * DAY).toISOString(),
  });
  return res.body.publishJob.id;
}

describe('client review links', () => {
  it('shows the next days’ posts to the client and takes their answers', async () => {
    const soon = await schedule('Cinnamon rolls are back on Saturday!', [pages[0]]);
    await schedule('Far away post', [pages[0]], 20);
    const made = await as(team.owner.token)
      .post(links())
      .send({ label: 'Priya (client)', days: 7 });
    expect(made.status).toBe(201);
    expect(made.body.link).toMatchObject({ label: 'Priya (client)', posts: 1, active: true });
    const token = tokenOf(made.body.url);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Only a hash of the token is stored.
    expect(await ClientReviewLink.exists({ tokenHash: token })).toBeNull();

    const view = await open(token);
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({
      workspace: { name: 'Acme Social' },
      label: 'Priya (client)',
      sharedBy: 'Olivia Owner',
    });
    expect(view.body.posts).toHaveLength(1);
    expect(view.body.posts[0]).toMatchObject({
      id: soon,
      state: 'SCHEDULED',
      caption: 'Cinnamon rolls are back on Saturday!\n\n#bakery',
      accounts: [{ name: pages[0].name, platform: 'FACEBOOK_PAGE' }],
      feedback: null,
    });
    // Nothing internal is shown to the client.
    expect(JSON.stringify(view.body)).not.toMatch(/createdBy|workspaceId|token|email/);

    const changes = await answer(token, {
      jobId: soon,
      decision: 'CHANGES_REQUESTED',
      comment: 'Please say 10 am instead',
      name: 'Priya',
    });
    expect(changes.status).toBe(201);
    expect((await open(token)).body.posts[0].feedback).toMatchObject({
      decision: 'CHANGES_REQUESTED',
      comment: 'Please say 10 am instead',
      name: 'Priya',
    });
    const [note] = await Notification.find({ user: team.owner.user.id, type: 'CLIENT_FEEDBACK' });
    expect(note).toMatchObject({
      actorName: 'Priya (client)',
      decision: 'CHANGES_REQUESTED',
      message: 'Please say 10 am instead',
    });
    await vi.waitFor(() =>
      expect(outbox.filter((m) => m.meta?.kind === 'notification_client_feedback')).toHaveLength(1),
    );
    expect(outbox.find((m) => m.meta?.kind === 'notification_client_feedback').subject).toBe(
      'Priya (client) asked for changes to a post · Acme Social',
    );

    // Someone who may not see the post does not see its feedback either.
    expect(
      (await as(team.editor.token).get(publishUrl(ws, `/${soon}/client-feedback`))).status,
    ).toBe(404);
    const feedback = await as(team.owner.token).get(publishUrl(ws, `/${soon}/client-feedback`));
    expect(feedback.body.items[0]).toMatchObject({ decision: 'CHANGES_REQUESTED', name: 'Priya' });
    expect((await as(team.owner.token).get(links())).body.items[0]).toMatchObject({
      feedback: 1,
      views: 1,
    });
  });

  it('checks answers, and stops working when switched off, expired or the maker leaves', async () => {
    const job = await schedule('A post', [pages[0]]);
    const made = await as(team.owner.token).post(links()).send({ label: 'Client', days: 7 });
    const token = tokenOf(made.body.url);
    expect(
      (await answer(token, { jobId: job, decision: 'CHANGES_REQUESTED', name: 'P' })).status,
    ).toBe(422);
    expect((await answer(token, { jobId: job, decision: 'APPROVED', name: '' })).status).toBe(422);
    expect(
      (await answer(token, { jobId: '0'.repeat(24), decision: 'APPROVED', name: 'P' })).status,
    ).toBe(404);
    expect((await open('x'.repeat(43))).status).toBe(404);
    expect((await open('bad token!')).status).toBe(422);

    await User.updateOne({ _id: team.owner.user.id }, { $set: { status: 'SUSPENDED' } });
    expect((await open(token)).status).toBe(404);
    await User.updateOne({ _id: team.owner.user.id }, { $set: { status: 'ACTIVE' } });
    expect((await open(token)).status).toBe(200);

    await ClientReviewLink.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await open(token)).status).toBe(404);
    await ClientReviewLink.updateOne({}, { $set: { expiresAt: new Date(Date.now() + DAY) } });

    const id = made.body.link.id;
    expect((await as(team.owner.token).delete(links(`/${id}`))).body.link.active).toBe(false);
    expect((await open(token)).status).toBe(404);
    expect((await as(team.owner.token).delete(links(`/${id}`))).status).toBe(404);
    expect(await ClientFeedback.countDocuments()).toBe(0);
  });

  it('shows only posts the maker may see, needs publishing rights, and refuses empty links', async () => {
    expect(
      (await as(team.owner.token).post(links()).send({ label: 'Client', days: 7 })).status,
    ).toBe(422);
    await schedule('Secret Page post', [pages[1]]);
    await schedule('Shared Page post', [pages[0]]);
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [pages[0]._id] } } },
    );
    const made = await as(team.editor.token).post(links()).send({ label: 'Client', days: 7 });
    expect(made.body.link.posts).toBe(1);
    const view = await open(tokenOf(made.body.url));
    expect(view.body.posts.map((p) => p.caption.split('\n')[0])).toEqual(['Shared Page post']);
    expect((await as(team.viewer.token).post(links()).send({ label: 'C', days: 7 })).status).toBe(
      403,
    );
    expect((await as(team.viewer.token).get(links())).status).toBe(403);
    expect((await as(team.owner.token).post(links()).send({ label: 'C', days: 5 })).status).toBe(
      422,
    );
  });
});
