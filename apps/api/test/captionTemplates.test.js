import { beforeEach, describe, expect, it } from 'vitest';
import { ActivityLog, CaptionTemplate } from '../src/models/index.js';
import { addMember, as, createWorkspace, registerUser, seedTeam } from './helpers.js';

/** Saved captions: /caption-templates (real API and MongoDB; nothing is posted). */

const url = (workspaceId, suffix = '') =>
  `/api/v1/workspaces/${workspaceId}/caption-templates${suffix}`;

let team;
let ws;

const create = (token, body, workspaceId = ws) => as(token).post(url(workspaceId)).send(body);
const SALE = { name: 'Weekend sale', caption: 'Big weekend sale! Visit us today.' };

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
});

describe('saved captions', () => {
  it('saves a caption with hashtags and lists it for everyone who composes', async () => {
    const res = await create(team.editor.token, { ...SALE, hashtags: ['sale', 'weekend'] });
    expect(res.status).toBe(201);
    expect(res.body.template).toMatchObject({
      id: expect.any(String),
      name: 'Weekend sale',
      caption: SALE.caption,
      hashtags: ['sale', 'weekend'],
      createdBy: { id: team.editor.user.id, name: 'Eddie Editor' },
      useCount: 0,
      canEdit: true,
    });
    expect(await CaptionTemplate.countDocuments({ workspace: ws })).toBe(1);
    expect(await ActivityLog.findOne({ action: 'caption_template.created' })).toBeTruthy();

    const list = await as(team.admin.token).get(url(ws));
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    // An admin may change anyone's saved caption.
    expect(list.body.items[0]).toMatchObject({ name: 'Weekend sale', canEdit: true });
  });

  it('keeps viewers out: saved captions are part of composing', async () => {
    await create(team.owner.token, SALE);
    expect((await as(team.viewer.token).get(url(ws))).status).toBe(403);
    expect((await create(team.viewer.token, { ...SALE, name: 'Other' })).status).toBe(403);
  });

  it.each([
    [{ name: '', caption: 'x' }, 'name'],
    [{ name: 'x'.repeat(61), caption: 'x' }, 'name'],
    [{ name: 'Ok', caption: '   ' }, 'caption'],
    [{ name: 'Ok', caption: 'x'.repeat(5001) }, 'caption'],
    [{ name: 'Ok', caption: 'x', hashtags: ['no spaces'] }, 'hashtags.0'],
    [{ name: 'Ok', caption: 'x', extra: true }, null],
  ])('refuses %j', async (body, field) => {
    const res = await create(team.owner.token, body);
    expect(res.status).toBe(422);
    if (field) expect(res.body.error.details.fields[field]).toBeTruthy();
  });

  it('refuses a second caption with the same name, whatever the case', async () => {
    await create(team.owner.token, SALE);
    const res = await create(team.editor.token, { ...SALE, name: 'WEEKEND SALE' });
    expect(res.status).toBe(409);
    expect(res.body.error.details.fields.name).toMatch(/already exists/);
  });

  it('lets only its author or an admin change or delete it', async () => {
    const { template } = (await create(team.editor.token, SALE)).body;
    const other = await addMember(ws, team.owner.token, 'EDITOR', { name: 'Second Editor' });

    const seen = (await as(other.token).get(url(ws))).body.items[0];
    expect(seen.canEdit).toBe(false);
    const denied = await as(other.token)
      .patch(url(ws, `/${template.id}`))
      .send({ caption: 'Changed' });
    expect(denied.status).toBe(403);
    expect((await as(other.token).delete(url(ws, `/${template.id}`))).status).toBe(403);

    const changed = await as(team.editor.token)
      .patch(url(ws, `/${template.id}`))
      .send({ caption: 'New text', hashtags: ['new'] });
    expect(changed.status).toBe(200);
    expect(changed.body.template).toMatchObject({ caption: 'New text', hashtags: ['new'] });
    expect(
      (
        await as(team.editor.token)
          .patch(url(ws, `/${template.id}`))
          .send({})
      ).status,
    ).toBe(422);

    expect((await as(team.admin.token).delete(url(ws, `/${template.id}`))).status).toBe(204);
    expect(await CaptionTemplate.countDocuments()).toBe(0);
    expect(await ActivityLog.findOne({ action: 'caption_template.deleted' })).toBeTruthy();
  });

  it('counts uses and lists the most used first', async () => {
    const first = (await create(team.owner.token, { name: 'A', caption: 'First' })).body.template;
    const second = (await create(team.owner.token, { name: 'B', caption: 'Second' })).body.template;
    const used = await as(team.editor.token).post(url(ws, `/${second.id}/use`));
    expect(used.status).toBe(200);
    expect(used.body.useCount).toBe(1);
    const names = (await as(team.owner.token).get(url(ws))).body.items.map((t) => t.name);
    expect(names).toEqual(['B', 'A']);
    expect((await as(team.owner.token).post(url(ws, `/${'f'.repeat(24)}/use`))).status).toBe(404);
    expect(first.useCount).toBe(0);
  });

  it('keeps workspaces apart', async () => {
    const { template } = (await create(team.owner.token, SALE)).body;
    const stranger = await registerUser({ name: 'Stranger' });
    const other = (await createWorkspace(stranger.token, { name: 'Other' })).workspace.id;
    expect((await as(stranger.token).get(url(other))).body.items).toEqual([]);
    expect((await as(stranger.token).get(url(ws))).status).toBe(404);
    expect(
      (
        await as(stranger.token)
          .patch(url(other, `/${template.id}`))
          .send({ caption: 'x' })
      ).status,
    ).toBe(404);
    expect((await as(stranger.token).delete(url(other, `/${template.id}`))).status).toBe(404);
    expect((await as(stranger.token).post(url(other, `/${template.id}/use`))).status).toBe(404);
    expect(await CaptionTemplate.countDocuments()).toBe(1);
  });
});
