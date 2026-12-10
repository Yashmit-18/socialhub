import { beforeEach, describe, expect, it } from 'vitest';
import { ContentPackage, MediaAsset, Membership } from '../src/models/index.js';
import { UNREFERENCED_MEDIA_TTL_MS, cleanupMedia } from '../src/modules/media/media.service.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import { mp4Bytes, pngBytes, uploadMedia } from './mediaFixtures.js';

/** The media library: GET /media and PUT /media/:id/saved, and the clean-up keeping kept files. */
let team;
let ws;
const url = (suffix = '') => `/api/v1/workspaces/${ws}/media${suffix}`;
const library = async (token, query = '') => (await as(token).get(url(`?${query}`))).body;
const keep = (token, id, saved = true) =>
  as(token)
    .put(url(`/${id}/saved`))
    .send({ saved });
const later = (ms) => new Date(Date.now() + ms);

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
});

describe('media library', () => {
  it('lists ready files newest first, with filters, usage and storage use', async () => {
    const photo = await uploadMedia(team.owner.token, ws, { fileName: 'cake.jpg' });
    const png = await uploadMedia(team.owner.token, ws, {
      bytes: pngBytes(),
      fileName: 'logo.png',
      mimeType: 'image/png',
    });
    const video = await uploadMedia(team.owner.token, ws, {
      bytes: mp4Bytes(),
      fileName: 'shop.mp4',
      mimeType: 'video/mp4',
      kind: 'VIDEO',
    });
    await MediaAsset.updateOne(
      { _id: png.id },
      { $set: { aiGenerated: { provider: 'CLOUDFLARE' } } },
    );
    await ContentPackage.create({
      workspace: ws,
      media: [{ media: photo.id }],
      createdBy: team.owner.user.id,
      updatedBy: team.owner.user.id,
    });

    const all = await library(team.owner.token);
    expect(all.items.map((i) => i.fileName)).toEqual(['shop.mp4', 'logo.png', 'cake.jpg']);
    expect(all.storage.files).toBe(3);
    expect(all.storage.bytes).toBeGreaterThan(0);
    expect(all.nextCursor).toBeNull();
    const cake = all.items.find((i) => i.id === photo.id);
    expect(cake).toMatchObject({
      saved: false,
      usedInDrafts: 1,
      inUse: true,
      canDelete: false,
      removedAfter: null,
    });
    expect(cake.url).toBeTruthy();
    const logo = all.items.find((i) => i.id === png.id);
    expect(logo).toMatchObject({
      inUse: false,
      canDelete: true,
      aiGenerated: { provider: 'CLOUDFLARE' },
    });
    expect(new Date(logo.removedAfter).getTime()).toBeGreaterThan(Date.now());

    expect((await library(team.owner.token, 'kind=VIDEO')).items.map((i) => i.id)).toEqual([
      video.id,
    ]);
    expect((await library(team.owner.token, 'source=ai')).items.map((i) => i.id)).toEqual([png.id]);
    expect((await library(team.owner.token, 'source=upload')).items).toHaveLength(2);
    expect((await library(team.owner.token, 'q=CAKE')).items.map((i) => i.id)).toEqual([photo.id]);
    expect((await library(team.owner.token, 'q=.*')).items).toEqual([]);

    const first = await library(team.owner.token, 'limit=2');
    expect(first.items).toHaveLength(2);
    const second = await library(team.owner.token, `limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((i) => i.id)).toEqual([photo.id]);
  });

  it('keeps a file through the clean-up, and lets it go again', async () => {
    const kept = await uploadMedia(team.editor.token, ws);
    const loose = await uploadMedia(team.editor.token, ws);
    const res = await keep(team.editor.token, kept.id);
    expect(res.status).toBe(200);
    expect(res.body.media).toMatchObject({ id: kept.id, saved: true, removedAfter: null });
    expect((await library(team.editor.token, 'saved=true')).items.map((i) => i.id)).toEqual([
      kept.id,
    ]);
    expect((await library(team.editor.token, 'saved=false')).items.map((i) => i.id)).toEqual([
      loose.id,
    ]);

    const result = await cleanupMedia({ now: later(UNREFERENCED_MEDIA_TTL_MS + 60_000) });
    expect(result).toMatchObject({ unreferenced: 1, failed: 0 });
    expect(await MediaAsset.findById(kept.id)).not.toBeNull();
    expect(await MediaAsset.findById(loose.id)).toBeNull();

    expect((await keep(team.editor.token, kept.id, false)).body.media.saved).toBe(false);
    await cleanupMedia({ now: later(UNREFERENCED_MEDIA_TTL_MS + 60_000) });
    expect(await MediaAsset.findById(kept.id)).toBeNull();
  });

  it('follows file visibility, and checks who may keep and what', async () => {
    const { accounts } = await seedSocialAccounts(ws, team.owner.user.id, {
      pages: 2,
      instagram: 0,
    });
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [accounts[0]._id] } } },
    );
    const ownersOwn = await uploadMedia(team.owner.token, ws, { fileName: 'secret.jpg' });
    const onVisibleDraft = await uploadMedia(team.owner.token, ws, { fileName: 'shared.jpg' });
    const editorsOwn = await uploadMedia(team.editor.token, ws, { fileName: 'mine.jpg' });
    await ContentPackage.create({
      workspace: ws,
      media: [{ media: onVisibleDraft.id }],
      targetAccounts: [accounts[0]._id],
      createdBy: team.owner.user.id,
      updatedBy: team.owner.user.id,
    });
    const seen = (await library(team.editor.token)).items.map((i) => i.fileName).sort();
    expect(seen).toEqual(['mine.jpg', 'shared.jpg']);
    // A hidden file answers like an unknown one.
    expect((await keep(team.editor.token, ownersOwn.id)).status).toBe(404);
    expect((await keep(team.editor.token, editorsOwn.id)).status).toBe(200);
    // Viewers read the library but cannot keep files.
    expect((await as(team.viewer.token).get(url())).status).toBe(200);
    expect((await keep(team.viewer.token, editorsOwn.id)).status).toBe(403);
    expect(
      (
        await as(team.owner.token)
          .put(url(`/${editorsOwn.id}/saved`))
          .send({})
      ).status,
    ).toBe(422);
    expect((await as(team.owner.token).get(url('?limit=61'))).status).toBe(422);
  });
});
