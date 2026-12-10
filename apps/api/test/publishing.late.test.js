import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { outbox } from '../src/lib/mailer.js';
import { Notification, PublishDestination } from '../src/models/index.js';
import { notify } from '../src/modules/notifications/notifications.service.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import {
  createDraft,
  createTestQueue,
  giveTokens,
  publish,
  publishUrl,
} from './publishFixtures.js';

/**
 * Late-post protection: a scheduled post that would go out too long after its planned time
 * (the server was asleep) is held back with TOO_LATE, and its author is told. SIMULATED
 * publishing only: nothing reaches Meta.
 */
const HOUR = 3_600_000;
let team;
let ws;
let pages;
let queue;

beforeEach(async () => {
  outbox.length = 0;
  team = await seedTeam();
  ws = team.workspace.id;
  pages = (await seedSocialAccounts(ws, team.owner.user.id, { pages: 1, instagram: 0 })).accounts;
  await giveTokens(pages);
  queue = createTestQueue();
  setPublishQueueForTests(queue);
  setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
});

/** A post scheduled one hour from now; returns the job id and the planned time. */
async function scheduled() {
  const draft = await createDraft(team.owner.token, ws, {
    accounts: pages,
    caption: 'Good morning!',
  });
  const at = new Date(Date.now() + HOUR);
  const res = await publish(team.owner.token, ws, {
    contentPackageId: draft.id,
    scheduledAt: at.toISOString(),
  });
  expect(res.status).toBe(201);
  return { jobId: res.body.publishJob.id, at };
}

const destinationOf = (jobId) => PublishDestination.findOne({ job: jobId });
const setLimit = (value) =>
  as(team.owner.token).patch(`/api/v1/workspaces/${ws}`).send({ latePostLimitMinutes: value });

describe('late-post protection', () => {
  it('holds back a post that would be 3 hours late, and tells its author', async () => {
    const { jobId, at } = await scheduled();
    expect(await queue.deliver({ now: new Date(at.getTime() + 3 * HOUR) })).toEqual(['failed']);
    const destination = await destinationOf(jobId);
    expect(destination.state).toBe('FAILED');
    expect(destination.externalPostId).toBeUndefined();
    expect(destination.error).toMatchObject({ code: 'TOO_LATE', retryable: false });
    expect(destination.error.message).toMatch(/^Held back: it would have gone out 3 hours after/);

    const [note] = await Notification.find({ user: team.owner.user.id, type: 'POST_FAILED' });
    expect(note.message).toMatch(/Held back/);
    // A simulated post is told in the app only.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(outbox.filter((m) => m.meta?.kind === 'notification_post_failed')).toHaveLength(0);

    // "Retry" posts it now: the planned time becomes the moment of the retry.
    const retry = await as(team.owner.token)
      .post(publishUrl(ws, `/${jobId}/destinations/${destination._id}/retry`))
      .send({});
    expect(retry.status).toBe(200);
    expect(await queue.deliver({ now: new Date() })).toEqual(['published']);
    expect((await destinationOf(jobId)).state).toBe('PUBLISHED');
  });

  it('still posts a little late (within the limit), and follows the workspace setting', async () => {
    const first = await scheduled();
    expect(await queue.deliver({ now: new Date(first.at.getTime() + HOUR) })).toEqual([
      'published',
    ]);

    expect((await setLimit(30)).status).toBe(200);
    const second = await scheduled();
    expect(await queue.deliver({ now: new Date(second.at.getTime() + 45 * 60_000) })).toEqual([
      'failed',
    ]);
    expect((await destinationOf(second.jobId)).error.message).toMatch(/45 minutes after/);

    // "Always post it, however late."
    const off = await setLimit(null);
    expect(off.body.workspace.latePostLimitMinutes).toBeNull();
    const third = await scheduled();
    expect(await queue.deliver({ now: new Date(third.at.getTime() + 20 * HOUR) })).toEqual([
      'published',
    ]);
  });

  it('accepts only the offered limits, from owners and admins', async () => {
    expect((await setLimit(45)).status).toBe(422);
    expect((await setLimit('2h')).status).toBe(422);
    expect((await setLimit(360)).body.workspace.latePostLimitMinutes).toBe(360);
    const editor = await as(team.editor.token)
      .patch(`/api/v1/workspaces/${ws}`)
      .send({ latePostLimitMinutes: 60 });
    expect(editor.status).toBe(403);
    const fresh = await as(team.owner.token).get(`/api/v1/workspaces`);
    const mine = fresh.body.items.find((w) => w.id === ws);
    expect(mine.latePostLimitMinutes).toBe(360);
  });
});

describe('failed-post emails', () => {
  it('emails real failed posts unless turned off, never simulated ones', async () => {
    const send = (fields) =>
      notify({
        workspace: ws,
        recipients: [team.owner.user.id],
        type: 'POST_FAILED',
        job: '6'.repeat(24),
        preview: 'Good morning!',
        failed: 1,
        published: 0,
        ...fields,
      });
    const mails = () => outbox.filter((m) => m.meta?.kind === 'notification_post_failed');

    await send({
      simulated: false,
      tooLate: true,
      message: 'Held back: it would have gone out 3 hours after its planned time.',
    });
    await vi.waitFor(() => expect(mails()).toHaveLength(1));
    expect(mails()[0].subject).toBe(
      'A scheduled post was held back because it was late · Acme Social',
    );
    expect(mails()[0].text).toContain('Held back: it would have gone out 3 hours');
    expect(mails()[0].text).toContain(`/publishing?tab=failed&post=${'6'.repeat(24)}`);

    await send({ simulated: true });
    const off = await as(team.owner.token)
      .patch('/api/v1/users/me/email-preferences')
      .send({ failures: false });
    expect(off.body.user.emailNotifications).toEqual({
      reviews: true,
      comments: true,
      failures: false,
    });
    await send({ simulated: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mails()).toHaveLength(1);
  });
});
