import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
 * Finding posts on the Posts page: words in the caption or hashtags (`q`) and one account
 * (`accountId`), alone or together, with status, order and paging. SIMULATED mode; nothing
 * contacts Meta or Redis.
 */

const HOUR = 3_600_000;
let team;
let ws;
let pages;

const list = (query, token = team.owner.token) => as(token).get(publishUrl(ws)).query(query);
const captions = (res) => res.body.items.map((job) => job.content.captionPreview).sort();

async function post(caption, accounts, extra = {}) {
  const draft = await createDraft(team.owner.token, ws, { accounts, caption, ...extra });
  const res = await publish(team.owner.token, ws, {
    contentPackageId: draft.id,
    scheduledAt: new Date(Date.now() + HOUR).toISOString(),
  });
  expect(res.status).toBe(201);
  return res.body.publishJob;
}

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  const seeded = await seedSocialAccounts(ws, team.owner.user.id, { pages: 2, instagram: 0 });
  pages = seeded.accounts;
  await giveTokens(pages);
  setPublishQueueForTests(createTestQueue());
  setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
});

describe('searching posts', () => {
  it('finds words in the caption, any case', async () => {
    await post('Summer SALE starts today', [pages[0]]);
    await post('New opening hours', [pages[0]]);
    const res = await list({ q: 'sale' });
    expect(res.status).toBe(200);
    expect(captions(res)).toEqual(['Summer SALE starts today']);
  });

  it('finds a hashtag', async () => {
    await post('Look at this', [pages[0]], { hashtags: ['diwali'] });
    await post('Another post', [pages[0]]);
    const res = await list({ q: 'diwali' });
    expect(captions(res)).toEqual(['Look at this']);
  });

  it('treats special characters as plain text', async () => {
    await post('Price: 50% off (today)', [pages[0]]);
    await post('Plain post', [pages[0]]);
    expect(captions(await list({ q: '50% off (' }))).toEqual(['Price: 50% off (today)']);
    expect((await list({ q: '.*' })).body.items).toEqual([]);
  });

  it('shows only the posts sent to one account', async () => {
    await post('Only first', [pages[0]]);
    await post('Only second', [pages[1]]);
    await post('Both pages', pages);
    const res = await list({ accountId: String(pages[1]._id ?? pages[1].id) });
    expect(captions(res)).toEqual(['Both pages', 'Only second']);
  });

  it('combines search, account, status and the scheduled order with paging', async () => {
    const firstId = String(pages[0]._id ?? pages[0].id);
    await post('promo one', [pages[0]]);
    await post('promo two', [pages[0]]);
    await post('promo three', [pages[1]]);
    await post('other', [pages[0]]);

    const query = { q: 'promo', accountId: firstId, status: 'SCHEDULED', order: 'scheduled' };
    const first = await list({ ...query, limit: 1 });
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await list({ ...query, limit: 1, cursor: first.body.nextCursor });
    expect(second.body.items).toHaveLength(1);
    expect(second.body.nextCursor).toBeNull();
    expect([...captions(first), ...captions(second)].sort()).toEqual(['promo one', 'promo two']);
  });

  it('ignores an empty search and refuses a bad account id or a very long search', async () => {
    await post('Anything', [pages[0]]);
    expect((await list({ q: '   ' })).body.items).toHaveLength(1);
    expect((await list({ accountId: 'nope' })).status).toBe(422);
    expect((await list({ q: 'x'.repeat(101) })).status).toBe(422);
  });

  it('never shows a post the member cannot see, even when searching for it', async () => {
    await post('secret launch', [pages[0]]);
    const { Membership } = await import('../src/models/index.js');
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      {
        $set: {
          accountAccess: { mode: 'SELECTED', socialAccounts: [pages[1]._id ?? pages[1].id] },
        },
      },
    );
    const res = await list(
      { q: 'secret', accountId: String(pages[0]._id ?? pages[0].id) },
      team.editor.token,
    );
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
  });
});
