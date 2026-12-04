import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { MediaAsset } from '../src/models/index.js';
import { setStorageForTests } from '../src/storage/index.js';
import { createDatabaseStorage } from '../src/storage/databaseStorage.js';
import { seedTeam } from './helpers.js';
import { jpegBytes, mediaUrl, mp4Bytes } from './mediaFixtures.js';

/**
 * STORAGE_DRIVER=database: media kept in MongoDB (GridFS), through the real API. The same
 * guarantees as the local driver: signed one-time upload links, files only through signed
 * expiring links, the verified copy separate from the upload, and a size cap.
 */
const BASE = 'http://socialhub.test/api/v1';
let storage;
let app;
let team;
let ws;

const as = (token) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  post: (url) => request(app).post(url).set('Authorization', `Bearer ${token}`),
});
const pathOf = (url) =>
  new URL(url, 'http://socialhub.test').pathname + new URL(url, 'http://socialhub.test').search;

async function slot(bytes, { mimeType = 'image/jpeg', kind = 'IMAGE', fileName = 'a.jpg' } = {}) {
  return as(team.editor.token)
    .post(mediaUrl(ws, '/uploads'))
    .send({ fileName, mimeType, kind, sizeBytes: bytes.length });
}
const put = (upload, bytes) => {
  let req = request(app).put(new URL(upload.url, 'http://socialhub.test').pathname);
  for (const [name, value] of Object.entries(upload.headers)) req = req.set(name, value);
  return req.send(bytes);
};

beforeEach(async () => {
  storage = createDatabaseStorage({
    baseUrl: BASE,
    secret: Buffer.from('test-secret-for-database-storage'),
    maxFileBytes: 2_000_000,
  });
  setStorageForTests(storage);
  app = createApp();
  team = await seedTeam();
  ws = team.workspace.id;
});
afterEach(() => setStorageForTests(undefined));

describe('media in the database', () => {
  it('uploads, verifies and serves a file only through its signed link', async () => {
    const bytes = jpegBytes(800, 600);
    const s = await slot(bytes);
    expect(s.status).toBe(201);
    expect(s.body.upload.url).toMatch(/^\/api\/v1\/storage\/uploads\//);
    expect((await put(s.body.upload, bytes)).status).toBe(200);
    // One link writes one file, once.
    expect((await put(s.body.upload, bytes)).status).toBe(409);

    const done = await as(team.editor.token).post(mediaUrl(ws, `/${s.body.media.id}/complete`));
    expect(done.status).toBe(200);
    expect(done.body.media).toMatchObject({ status: 'READY', width: 800, height: 600 });

    // The bytes are in MongoDB, under the verified key.
    const asset = await MediaAsset.findById(s.body.media.id);
    expect(asset.storageDriver).toBe('database');
    const stored = await mongoose.connection.db
      .collection('media.files')
      .findOne({ filename: asset.storageKey });
    expect(stored.length).toBe(bytes.length);

    const file = await request(app).get(pathOf(done.body.media.url));
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(file.body, bytes)).toBe(0);

    // Without a valid signature the file does not exist.
    const unsigned = new URL(done.body.media.url, 'http://socialhub.test').pathname;
    expect((await request(app).get(unsigned)).status).toBe(404);
    expect(
      (
        await request(app).get(
          pathOf(done.body.media.url).replace(/signature=[^&]+/, 'signature=x'),
        )
      ).status,
    ).toBe(404);
    // Links for Meta are absolute, on the public API address.
    expect(storage.publicUrl(asset.storageKey)).toMatch(
      /^http:\/\/socialhub\.test\/api\/v1\/storage\/objects\//,
    );
  });

  it('serves byte ranges, so videos can be played from any point', async () => {
    const bytes = mp4Bytes();
    const s = await slot(bytes, { mimeType: 'video/mp4', kind: 'VIDEO', fileName: 'v.mp4' });
    await put(s.body.upload, bytes);
    const done = await as(team.editor.token).post(mediaUrl(ws, `/${s.body.media.id}/complete`));
    expect(done.body.media.status).toBe('READY');
    const res = await request(app).get(pathOf(done.body.media.url)).set('Range', 'bytes=4-11');
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes 4-11/${bytes.length}`);
    expect(Buffer.compare(res.body, bytes.subarray(4, 12))).toBe(0);
  });

  it('refuses files above the size this server keeps, before any upload', async () => {
    const res = await as(team.editor.token)
      .post(mediaUrl(ws, '/uploads'))
      .send({ fileName: 'big.mp4', mimeType: 'video/mp4', kind: 'VIDEO', sizeBytes: 2_000_001 });
    expect(res.status).toBe(413);
    expect(res.body.error.message).toBe(
      'This server keeps files up to 2 MB. Choose a smaller file or shorten the video.',
    );
  });

  it('keeps nothing from an interrupted or wrong upload, and removes files', async () => {
    const bytes = jpegBytes();
    const s = await slot(bytes);
    // Fewer bytes than announced: refused, and no partial file is left behind.
    const short = await put(s.body.upload, bytes.subarray(0, 10));
    expect(short.status).toBe(400);
    expect(await mongoose.connection.db.collection('media.files').countDocuments()).toBe(0);

    await storage.write('workspaces/x/media/y/ai.png', Buffer.from('hello'), 'image/png');
    expect(await storage.stat('workspaces/x/media/y/ai.png')).toEqual({ sizeBytes: 5 });
    expect((await storage.read('workspaces/x/media/y/ai.png', 1, 3)).toString()).toBe('ell');
    expect(await storage.copy('workspaces/x/media/y/ai.png', 'workspaces/x/media/y/b.png')).toBe(
      true,
    );
    expect(await storage.copy('workspaces/x/missing.png', 'workspaces/x/z.png')).toBe(false);
    await storage.remove('workspaces/x/media/y/ai.png');
    expect(await storage.stat('workspaces/x/media/y/ai.png')).toBeNull();
    expect(await storage.stat('workspaces/x/media/y/b.png')).toEqual({ sizeBytes: 5 });
  });
});
