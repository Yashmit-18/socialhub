import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ComposerDefaults } from '../src/models/index.js';
import { api, as, createWorkspace, registerUser, seedTeam } from './helpers.js';

/** "Remember my settings" for new posts: private to each person and each workspace. */
const url = (workspaceId) => `/api/v1/workspaces/${workspaceId}/composer-defaults`;

let team;
let ws;

const save = (token, body, workspaceId = ws) => as(token).put(url(workspaceId)).send(body);
const read = (token, workspaceId = ws) => as(token).get(url(workspaceId));

beforeAll(async () => {
  await ComposerDefaults.init();
});

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
});

describe('composer defaults', () => {
  it('starts with none, saves, reads back and replaces them', async () => {
    expect((await read(team.owner.token)).body).toEqual({ defaults: null, updatedAt: null });
    const saved = await save(team.owner.token, {
      hashtags: ['bb20', 'scoutop'],
      hashtagPlacement: 'FIRST_COMMENT',
      keywords: ['reels', 'big boss'],
    });
    expect(saved.status).toBe(200);
    expect(saved.body.defaults).toEqual({
      hashtags: ['bb20', 'scoutop'],
      hashtagPlacement: 'FIRST_COMMENT',
      keywords: ['reels', 'big boss'],
    });
    expect(typeof saved.body.updatedAt).toBe('string');
    expect((await read(team.owner.token)).body.defaults.hashtags).toEqual(['bb20', 'scoutop']);

    // Saving again replaces the whole set; missing fields take their empty value.
    const again = await save(team.owner.token, { hashtags: ['news'] });
    expect(again.body.defaults).toEqual({
      hashtags: ['news'],
      hashtagPlacement: 'CAPTION',
      keywords: [],
    });
    expect(await ComposerDefaults.countDocuments()).toBe(1);
  });

  it('removes them', async () => {
    await save(team.owner.token, { hashtags: ['news'] });
    const res = await as(team.owner.token).delete(url(ws));
    expect(res.status).toBe(204);
    expect((await read(team.owner.token)).body.defaults).toBeNull();
    // Removing when there are none is fine too.
    expect((await as(team.owner.token).delete(url(ws))).status).toBe(204);
  });

  it('keeps each person’s defaults private, and each workspace apart', async () => {
    await save(team.owner.token, { hashtags: ['owner_only'] });
    expect((await read(team.editor.token)).body.defaults).toBeNull();
    await save(team.editor.token, { hashtags: ['editor_only'] });
    expect((await read(team.owner.token)).body.defaults.hashtags).toEqual(['owner_only']);
    expect((await read(team.editor.token)).body.defaults.hashtags).toEqual(['editor_only']);

    const other = (await createWorkspace(team.owner.token, { name: 'Second' })).workspace.id;
    expect((await read(team.owner.token, other)).body.defaults).toBeNull();
    const stranger = await registerUser({ name: 'Stranger' });
    expect((await read(stranger.token)).status).toBe(404);
    expect((await save(stranger.token, { hashtags: ['x'] })).status).toBe(404);
  });

  it('lets only people who can create posts use them', async () => {
    expect((await read(team.viewer.token)).status).toBe(403);
    expect((await save(team.viewer.token, { hashtags: ['x'] })).status).toBe(403);
    expect((await api().get(url(ws))).status).toBe(401);
  });

  it('checks them with the same rules as a draft', async () => {
    const cases = [
      { hashtags: ['has space'] },
      { hashtags: ['dup', 'DUP'] },
      { hashtags: Array.from({ length: 61 }, (_, i) => `tag${i}`) },
      { keywords: ['a'.repeat(61)] },
      { hashtagPlacement: 'SOMEWHERE' },
      { hashtags: [], caption: 'not a default' },
    ];
    for (const body of cases) {
      expect((await save(team.owner.token, body)).status).toBe(422);
    }
    expect(await ComposerDefaults.countDocuments()).toBe(0);
  });

  it('are deleted with the workspace', async () => {
    await save(team.owner.token, { hashtags: ['gone'] });
    const res = await as(team.owner.token)
      .delete(`/api/v1/workspaces/${ws}`)
      .send({ confirmation: team.workspace.name, password: 'Sup3rSecret!' });
    expect(res.status).toBeLessThan(300);
    expect(await ComposerDefaults.countDocuments()).toBe(0);
  });
});
