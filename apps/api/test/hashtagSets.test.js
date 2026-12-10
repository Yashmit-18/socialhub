import { beforeEach, describe, expect, it } from 'vitest';
import { HashtagSet } from '../src/models/index.js';
import { as, seedTeam } from './helpers.js';

/** Hashtag sets: named groups of hashtags, shared by the workspace's composers. */
let team;
let ws;
const url = (suffix = '') => `/api/v1/workspaces/${ws}/hashtag-sets${suffix}`;
const list = async (token) => (await as(token).get(url())).body.items;

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
});

describe('hashtag sets', () => {
  it('saves, lists most used first, renames and deletes', async () => {
    const pune = await as(team.editor.token)
      .post(url())
      .send({ name: ' Pune bakery ', hashtags: ['pune', 'bakery', 'freshbread'] });
    expect(pune.status).toBe(201);
    expect(pune.body.set).toMatchObject({
      name: 'Pune bakery',
      hashtags: ['pune', 'bakery', 'freshbread'],
      useCount: 0,
      canEdit: true,
      createdBy: { name: 'Eddie Editor' },
    });
    const offers = await as(team.owner.token)
      .post(url())
      .send({ name: 'Offers', hashtags: ['sale'] });
    await as(team.editor.token)
      .post(url(`/${offers.body.set.id}/use`))
      .send();
    expect((await list(team.editor.token)).map((s) => s.name)).toEqual(['Offers', 'Pune bakery']);

    const renamed = await as(team.editor.token)
      .patch(url(`/${pune.body.set.id}`))
      .send({ name: 'Pune', hashtags: ['pune'] });
    expect(renamed.body.set).toMatchObject({ name: 'Pune', hashtags: ['pune'] });
    expect((await as(team.editor.token).delete(url(`/${pune.body.set.id}`))).status).toBe(204);
    expect(await HashtagSet.countDocuments()).toBe(1);
  });

  it('checks names, hashtags and who may change a set', async () => {
    const made = await as(team.owner.token)
      .post(url())
      .send({ name: 'Offers', hashtags: ['sale'] });
    expect(
      (
        await as(team.editor.token)
          .post(url())
          .send({ name: 'offers', hashtags: ['x'] })
      ).status,
    ).toBe(409);
    expect(
      (await as(team.editor.token).post(url()).send({ name: 'Empty', hashtags: [] })).status,
    ).toBe(422);
    expect(
      (
        await as(team.editor.token)
          .post(url())
          .send({ name: 'Bad', hashtags: ['#no spaces'] })
      ).status,
    ).toBe(422);
    expect(
      (
        await as(team.editor.token)
          .post(url())
          .send({ name: 'Twice', hashtags: ['a', 'A'] })
      ).status,
    ).toBe(422);
    // Only the person who saved it, or an admin, may change it.
    expect((await as(team.editor.token).delete(url(`/${made.body.set.id}`))).status).toBe(403);
    expect((await list(team.editor.token))[0].canEdit).toBe(false);
    expect(
      (
        await as(team.admin.token)
          .patch(url(`/${made.body.set.id}`))
          .send({ name: 'Deals' })
      ).status,
    ).toBe(200);
    expect((await as(team.viewer.token).get(url())).status).toBe(403);
  });
});
