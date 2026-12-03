import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ActivityLog,
  MediaAsset,
  Membership,
  PublishJob,
  SocialAccount,
} from '../src/models/index.js';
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

/** POST /publish-jobs/:jobId/copy: "Post again" (SIMULATED mode, nothing leaves). */

let team;
let ws;
let queue;
let pages;

const copy = (token, jobId, workspaceId = ws) =>
  as(token)
    .post(publishUrl(workspaceId, `/${jobId}/copy`))
    .send({});

async function publishedJob(options = {}) {
  const draft = await createDraft(team.owner.token, ws, {
    accounts: pages,
    caption: 'Weekend sale',
    hashtags: ['sale'],
    firstComment: 'Shop now',
    keywords: ['discount'],
    ...options,
  });
  const res = await publish(team.owner.token, ws, { contentPackageId: draft.id });
  expect(res.status).toBe(201);
  await queue.deliver();
  return res.body.publishJob;
}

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

describe('post again', () => {
  it('makes a new draft with the same content and accounts, and publishes nothing', async () => {
    const job = await publishedJob({ media: 'image' });
    const jobsBefore = await PublishJob.countDocuments();

    const res = await copy(team.owner.token, job.id);
    expect(res.status).toBe(201);
    const { contentPackage, omitted } = res.body;
    expect(omitted).toEqual({ media: 0, accounts: 0 });
    expect(contentPackage).toMatchObject({
      status: 'DRAFT',
      version: 1,
      caption: 'Weekend sale',
      hashtags: ['sale'],
      firstComment: 'Shop now',
      keywords: ['discount'],
    });
    expect(contentPackage.id).not.toBe(job.contentPackageId);
    expect(contentPackage.targetAccountIds.sort()).toEqual(pages.map((p) => String(p._id)).sort());
    expect(contentPackage.media).toHaveLength(1);
    expect(contentPackage.createdBy.id).toBe(team.owner.user.id);

    expect(await PublishJob.countDocuments()).toBe(jobsBefore);
    expect(
      await ActivityLog.countDocuments({
        action: 'content_package.created',
        'target.id': contentPackage.id,
      }),
    ).toBe(1);
  });

  it('leaves out files that were deleted and accounts that are gone, and says so', async () => {
    const job = await publishedJob({ media: 'image' });
    await MediaAsset.deleteMany({ workspace: ws });
    await SocialAccount.deleteOne({ _id: pages[1]._id });

    const res = await copy(team.owner.token, job.id);
    expect(res.status).toBe(201);
    expect(res.body.omitted).toEqual({ media: 1, accounts: 1 });
    expect(res.body.contentPackage.media).toEqual([]);
    expect(res.body.contentPackage.targetAccountIds).toEqual([String(pages[0]._id)]);
    expect(res.body.contentPackage.caption).toBe('Weekend sale');
  });

  it('lets an editor copy, but not a viewer', async () => {
    const job = await publishedJob();
    await Membership.updateOne(
      { workspace: ws, user: team.editor.user.id },
      { $set: { accountAccess: { mode: 'ALL', socialAccounts: [] } } },
    );
    expect((await copy(team.editor.token, job.id)).status).toBe(201);
    expect((await copy(team.viewer.token, job.id)).status).toBe(403);
  });

  it('only copies to accounts the member may use, and hides posts they cannot see', async () => {
    const job = await publishedJob();
    // The editor may only use the first Page: the post (to both Pages) is hidden from them.
    await Membership.updateOne(
      { workspace: ws, user: team.editor.user.id },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [pages[0]._id] } } },
    );
    expect((await copy(team.editor.token, job.id)).status).toBe(404);

    const single = await publishedJob({ accounts: [pages[0]] });
    const res = await copy(team.editor.token, single.id);
    expect(res.status).toBe(201);
    expect(res.body.contentPackage.targetAccountIds).toEqual([String(pages[0]._id)]);
  });

  it('answers 404 for unknown jobs and jobs of another workspace', async () => {
    const job = await publishedJob();
    expect((await copy(team.owner.token, '0'.repeat(24))).status).toBe(404);
    const other = await seedTeam();
    expect((await copy(other.owner.token, job.id, other.workspace.id)).status).toBe(404);
    // Not a member of the workspace: it does not exist for them.
    expect((await copy(other.owner.token, job.id)).status).toBe(404);
  });
});
