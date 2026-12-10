import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { outbox } from '../src/lib/mailer.js';
import { DraftComment, Membership } from '../src/models/index.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import { createDraft, createTestQueue, giveTokens } from './publishFixtures.js';

/**
 * Comments on drafts, and the emails that copy review and comment notifications. Email is not
 * delivered in tests (no SMTP): messages land in the mailer's in-memory outbox.
 */

let team;
let ws;
let pages;

const wsUrl = (suffix = '') => `/api/v1/workspaces/${ws}${suffix}`;
const commentsUrl = (id, suffix = '') => wsUrl(`/content-packages/${id}/comments${suffix}`);
const comment = (token, id, body) => as(token).post(commentsUrl(id)).send({ body });
const bell = async (token) => (await as(token).get(wsUrl('/notifications'))).body;
const mailTo = (email) =>
  outbox.filter((m) => m.to === email && m.meta?.kind?.startsWith('notification_'));

beforeEach(async () => {
  outbox.length = 0;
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
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
});

describe('comments on a draft', () => {
  it('adds, lists in order and tells the people involved', async () => {
    const draft = await createDraft(team.editor.token, ws, {
      accounts: [pages[0]],
      caption: 'Diwali offer',
    });
    const first = await comment(team.owner.token, draft.id, '  Use the other photo  ');
    expect(first.status).toBe(201);
    expect(first.body.comment).toMatchObject({
      body: 'Use the other photo',
      author: { id: team.owner.user.id, name: 'Olivia Owner' },
      canDelete: true,
    });
    await comment(team.editor.token, draft.id, 'Done, changed it');

    const list = await as(team.admin.token).get(commentsUrl(draft.id));
    expect(list.body.items.map((c) => c.body)).toEqual(['Use the other photo', 'Done, changed it']);
    // The admin did not write them, but admins may delete any.
    expect(list.body.items.every((c) => c.canDelete)).toBe(true);
    const editorView = await as(team.editor.token).get(commentsUrl(draft.id));
    expect(editorView.body.items.map((c) => c.canDelete)).toEqual([false, true]);

    // The writer heard about the owner's comment; the owner (an earlier commenter) heard back.
    expect((await bell(team.editor.token)).items[0]).toMatchObject({
      type: 'COMMENT_ADDED',
      actorName: 'Olivia Owner',
      message: 'Use the other photo',
      preview: 'Diwali offer',
    });
    expect((await bell(team.owner.token)).items[0]).toMatchObject({
      type: 'COMMENT_ADDED',
      actorName: 'Eddie Editor',
    });
    // The admin took no part, so heard nothing.
    expect((await bell(team.admin.token)).items).toEqual([]);
  });

  it('follows the draft: hidden drafts have no comments to read or write', async () => {
    const hidden = await createDraft(team.owner.token, ws, { accounts: [pages[1]] });
    expect((await as(team.editor.token).get(commentsUrl(hidden.id))).status).toBe(404);
    expect((await comment(team.editor.token, hidden.id, 'hi')).status).toBe(404);
    // Viewers read but do not write.
    const open = await createDraft(team.owner.token, ws, { accounts: [] });
    expect((await as(team.viewer.token).get(commentsUrl(open.id))).status).toBe(200);
    expect((await comment(team.viewer.token, open.id, 'hi')).status).toBe(403);
  });

  it('checks the text', async () => {
    const draft = await createDraft(team.owner.token, ws, { accounts: [pages[0]] });
    expect((await comment(team.owner.token, draft.id, '   ')).status).toBe(422);
    expect((await comment(team.owner.token, draft.id, 'x'.repeat(2001))).status).toBe(422);
  });

  it('authors delete their own; owners and admins delete any; others cannot', async () => {
    const draft = await createDraft(team.editor.token, ws, { accounts: [pages[0]] });
    const ownerSays = (await comment(team.owner.token, draft.id, 'From the owner')).body.comment;
    const editorSays = (await comment(team.editor.token, draft.id, 'From the editor')).body.comment;
    expect(
      (await as(team.editor.token).delete(commentsUrl(draft.id, `/${ownerSays.id}`))).status,
    ).toBe(403);
    expect(
      (await as(team.editor.token).delete(commentsUrl(draft.id, `/${editorSays.id}`))).status,
    ).toBe(204);
    expect(
      (await as(team.admin.token).delete(commentsUrl(draft.id, `/${ownerSays.id}`))).status,
    ).toBe(204);
    expect(
      (await as(team.admin.token).delete(commentsUrl(draft.id, `/${ownerSays.id}`))).status,
    ).toBe(404);
  });

  it('are removed with their draft', async () => {
    const draft = await createDraft(team.owner.token, ws, { accounts: [pages[0]] });
    await comment(team.owner.token, draft.id, 'One');
    await as(team.owner.token).delete(wsUrl(`/content-packages/${draft.id}`));
    expect(await DraftComment.countDocuments({ draft: draft.id })).toBe(0);
  });
});

describe('notification emails', () => {
  it('emails reviewers a review request, and the writer the decision', async () => {
    await as(team.owner.token).patch(wsUrl()).send({ approvalRequired: true });
    const draft = await createDraft(team.editor.token, ws, {
      accounts: [pages[0]],
      caption: 'Diwali <b>offer</b>',
    });
    await as(team.editor.token)
      .post(wsUrl(`/content-packages/${draft.id}/review`))
      .send({ note: 'Check the price' });
    await vi.waitFor(() => expect(mailTo(team.owner.email)).toHaveLength(1));
    await vi.waitFor(() => expect(mailTo(team.admin.email)).toHaveLength(1));
    const [mail] = mailTo(team.owner.email);
    expect(mail.subject).toBe('Eddie Editor sent a post for your review · Acme Social');
    expect(mail.text).toContain('Check the price');
    expect(mail.text).toContain(`/w/${team.workspace.slug}/compose?draft=${draft.id}`);
    expect(mail.text).toContain('/account');
    // Text from people is escaped in the HTML.
    expect(mail.html).toContain('Diwali &lt;b&gt;offer&lt;/b&gt;');
    expect(mailTo(team.editor.email)).toHaveLength(0);
    expect(mailTo(team.viewer.email)).toHaveLength(0);

    await as(team.owner.token)
      .post(wsUrl(`/content-packages/${draft.id}/review/decision`))
      .send({ decision: 'REQUEST_CHANGES', comment: 'Price is 499', version: draft.version });
    await vi.waitFor(() => expect(mailTo(team.editor.email)).toHaveLength(1));
    expect(mailTo(team.editor.email)[0].subject).toBe(
      'Olivia Owner asked for changes to your post · Acme Social',
    );
    expect(mailTo(team.editor.email)[0].text).toContain('Price is 499');
  });

  it('emails comments, and each person can turn either kind off', async () => {
    const off = await as(team.editor.token)
      .patch('/api/v1/users/me/email-preferences')
      .send({ comments: false });
    expect(off.status).toBe(200);
    expect(off.body.user.emailNotifications).toEqual({
      reviews: true,
      comments: false,
      failures: true,
    });
    const me = await as(team.editor.token).get('/api/v1/auth/me');
    expect(me.body.user.emailNotifications).toEqual({
      reviews: true,
      comments: false,
      failures: true,
    });

    const draft = await createDraft(team.editor.token, ws, { accounts: [pages[0]] });
    await comment(team.owner.token, draft.id, 'Looks good');
    await comment(team.editor.token, draft.id, 'Thanks');
    await vi.waitFor(() => expect(mailTo(team.owner.email)).toHaveLength(1));
    expect(mailTo(team.owner.email)[0].subject).toBe(
      'Eddie Editor commented on a post · Acme Social',
    );
    // The editor turned comment emails off: the bell still shows it, no email.
    expect((await bell(team.editor.token)).items[0].type).toBe('COMMENT_ADDED');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mailTo(team.editor.email)).toHaveLength(0);
  });

  it('checks the preferences body', async () => {
    const res = (body) =>
      as(team.owner.token).patch('/api/v1/users/me/email-preferences').send(body);
    expect((await res({})).status).toBe(422);
    expect((await res({ reviews: 'no' })).status).toBe(422);
    expect((await res({ marketing: true })).status).toBe(422);
  });
});
