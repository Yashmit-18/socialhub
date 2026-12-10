import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Membership } from '../src/models/index.js';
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

/** POST /publish-jobs/similar: the repeated-post check (SIMULATED publishing only). */
let team;
let ws;
let pages;
let queue;
const CAPTION = 'Our new sourdough is back this weekend, baked fresh every morning. Come early!';
const similar = (token, body) => as(token).post(publishUrl(ws, '/similar')).send(body);

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  pages = (await seedSocialAccounts(ws, team.owner.user.id, { pages: 2, instagram: 0 })).accounts;
  await giveTokens(pages);
  queue = createTestQueue();
  setPublishQueueForTests(queue);
  setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
});

async function posted(caption, accounts) {
  const draft = await createDraft(team.owner.token, ws, { accounts, caption });
  await publish(team.owner.token, ws, { contentPackageId: draft.id });
  await queue.deliver();
}

describe('repeated-post check', () => {
  it('finds recent posts with the same or almost the same caption on the same Pages', async () => {
    await posted(CAPTION, [pages[0]]);
    await posted('Meet Priya, our baker, who starts at 4 every morning.', [pages[0]]);
    const res = await similar(team.owner.token, {
      captions: [
        'Our new sourdough is back this weekend, baked fresh every morning. Come early before it sells out!',
        'A totally different post about cakes and coffee for the weekend.',
      ],
      socialAccountIds: [String(pages[0]._id)],
    });
    expect(res.status).toBe(200);
    const [repeat, fresh] = res.body.results;
    expect(repeat.matches).toHaveLength(1);
    expect(repeat.matches[0]).toMatchObject({
      accountName: pages[0].name,
      preview: CAPTION,
    });
    expect(repeat.matches[0].similarity).toBeGreaterThanOrEqual(0.7);
    expect(fresh.matches).toEqual([]);

    // Another Page did not get it: no warning there.
    const other = await similar(team.owner.token, {
      captions: [CAPTION],
      socialAccountIds: [String(pages[1]._id)],
    });
    expect(other.body.results[0].matches).toEqual([]);
  });

  it('only compares posts the member may see, and checks the request', async () => {
    await posted(CAPTION, [pages[1]]);
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [pages[0]._id] } } },
    );
    const res = await similar(team.editor.token, { captions: [CAPTION] });
    expect(res.body.results[0].matches).toEqual([]);
    expect(
      (await similar(team.owner.token, { captions: [CAPTION] })).body.results[0].matches,
    ).toHaveLength(1);
    expect((await similar(team.owner.token, { captions: [] })).status).toBe(422);
    expect((await similar(team.viewer.token, { captions: [CAPTION] })).status).toBe(200);
  });
});
