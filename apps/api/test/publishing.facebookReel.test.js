import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMetaTransportForTests } from '../src/integrations/meta/http.js';
import { setMetaSettingsForTests } from '../src/integrations/meta/settings.js';
import { PublishDestination, PublishJob, Workspace } from '../src/models/index.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { getStorage, setStorageForTests } from '../src/storage/index.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import { mp4Bytes } from './mediaFixtures.js';
import {
  createDraft,
  createTestQueue,
  giveTokens,
  publish as publishRequest,
  publishUrl,
} from './publishFixtures.js';

/**
 * "Post as a Reel" for Facebook Pages: the draft's `facebookReel`, the Reel file rules, and the
 * REAL Facebook adapter's Reel upload driven against a SIMULATED Meta (a fetch stand-in below
 * that also records request headers, where the Reel upload host takes its token and file).
 *
 * They prove how the requests are built and how answers are handled, following Meta's Reels
 * Publishing API guide. They do NOT prove that Meta accepts them: no real Reel was published.
 */

const TOKEN = 'page-token-SECRET-0123456789abcdef';
const PAGE = '/fb-user-1-page-0';
/** giveTokens stores one token per account: the base token and the account id. */
const PAGE_TOKEN = `${TOKEN}-fb-user-1-page-0`;
let team;
let ws;
let queue;
let pages;
let instagram;
let meta;

const publish = (token, body) => publishRequest(token, ws, { confirmRealPost: true, ...body });
const draftsUrl = (suffix = '') => `/api/v1/workspaces/${ws}/content-packages${suffix}`;
const stored = (jobId) => PublishDestination.find({ job: jobId }).sort({ accountName: 1 });
const video = (options) => ({
  bytes: mp4Bytes(options),
  fileName: 'clip.mp4',
  mimeType: 'video/mp4',
  kind: 'VIDEO',
});

/** Simulated Meta: records calls (headers included) and answers from `routes`. */
function createFakeMeta() {
  const fake = {
    calls: [],
    routes: {},
    transport: async (url, init) => {
      const target = new URL(url);
      const call = {
        method: init.method,
        host: target.host,
        path: target.pathname.replace(/^\/v\d+\.\d+/, ''),
        query: Object.fromEntries(target.searchParams),
        form: Object.fromEntries(new URLSearchParams(init.body ?? '')),
        headers: { ...init.headers },
      };
      fake.calls.push(call);
      const route = fake.routes[`${call.method} ${call.path}`];
      const answer = route ? route(call) : { error: { message: 'not simulated', code: 1 } };
      if (answer instanceof Error) throw answer;
      const { httpStatus = route ? 200 : 500, ...body } = answer;
      return new Response(JSON.stringify(body), { status: httpStatus });
    },
  };
  return fake;
}

/** Facebook's answers for a Reel that goes through: start, upload, finish, then processed. */
function reelGoesThrough() {
  meta.routes[`POST ${PAGE}/video_reels`] = (call) =>
    call.form.upload_phase === 'start'
      ? { video_id: '777', upload_url: 'https://rupload.facebook.com/video-upload/v23.0/777' }
      : { success: true };
  meta.routes['POST /video-upload/v23.0/777'] = () => ({ success: true });
  meta.routes['GET /777'] = () => ({
    status: {
      video_status: 'ready',
      processing_phase: { status: 'complete' },
      publishing_phase: { status: 'complete', publish_status: 'published' },
    },
    permalink_url: '/reel/777/',
  });
}

/** The local driver, presented as public HTTPS storage (what S3 with a public URL provides). */
function usePublicStorage() {
  const local = getStorage();
  setStorageForTests({
    ...local,
    name: local.name,
    publicUrls: true,
    publicUrl: (key) => `https://cdn.example.test/${key}`,
  });
}

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  const seeded = await seedSocialAccounts(ws, team.owner.user.id, { pages: 2, instagram: 1 });
  pages = seeded.accounts.filter((a) => a.platform === 'FACEBOOK_PAGE');
  instagram = seeded.accounts.filter((a) => a.platform === 'INSTAGRAM_ACCOUNT');
  await giveTokens(seeded.accounts, TOKEN);
  queue = createTestQueue();
  setPublishQueueForTests(queue);
  setPublishingSettingsForTests({
    mode: 'LIVE',
    maxAttempts: 3,
    retryBaseMs: 30_000,
    retryMaxMs: 900_000,
  });
  setMetaSettingsForTests({ graphVersion: 'v23.0' });
  await Workspace.updateOne({ _id: ws }, { $set: { publishingMode: 'LIVE' } });
  meta = createFakeMeta();
  setMetaTransportForTests(meta.transport);
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
  setMetaTransportForTests(undefined);
  setMetaSettingsForTests(undefined);
  setStorageForTests(undefined);
});

describe('the draft choice', () => {
  it('is off by default, saved, read back and changed', async () => {
    const plain = await createDraft(team.owner.token, ws, { accounts: [pages[0]] });
    expect(plain.facebookReel).toBe(false);

    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    expect(draft.facebookReel).toBe(true);
    const read = await as(team.owner.token).get(draftsUrl(`/${draft.id}`));
    expect(read.body.contentPackage.facebookReel).toBe(true);

    const changed = await as(team.owner.token)
      .patch(draftsUrl(`/${draft.id}`))
      .send({ version: draft.version, facebookReel: false });
    expect(changed.status).toBe(200);
    expect(changed.body.contentPackage.facebookReel).toBe(false);
  });

  it('refuses a value that is not true or false', async () => {
    const res = await as(team.owner.token)
      .post(draftsUrl())
      .send({ caption: 'Hi', facebookReel: 'yes', targetAccountIds: [String(pages[0]._id)] });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.error)).toMatch(/facebookReel must be true or false/);
  });

  it('"Post again" keeps it', async () => {
    reelGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.body.publishJob.content.facebookReel).toBe(true);
    await queue.deliver();
    const copy = await as(team.owner.token)
      .post(publishUrl(ws, `/${res.body.publishJob.id}/copy`))
      .send({});
    expect(copy.body.contentPackage.facebookReel).toBe(true);
  });
});

describe('what can be a Reel', () => {
  it('refuses a Reel with pictures, or without a video, and never calls Meta', async () => {
    usePublicStorage();
    for (const media of [['video', 'image'], ['image'], []]) {
      const draft = await createDraft(team.owner.token, ws, {
        accounts: [pages[0]],
        media,
        facebookReel: true,
      });
      const res = await publish(team.owner.token, { contentPackageId: draft.id });
      expect(res.status).toBe(422);
      expect(res.body.error.details.fields.content).toMatch(
        /(one video and nothing else|one video, or images, but not both)/,
      );
    }
    expect(await PublishJob.countDocuments()).toBe(0);
    expect(meta.calls).toHaveLength(0);
  });

  it('refuses a wide, small, too short or too long video for a real Reel', async () => {
    usePublicStorage();
    const cases = [
      [{ width: 1920, height: 1080 }, /must be tall, 9:16.*choose Tall 9:16/],
      [{ width: 360, height: 640 }, /at least 540×960/],
      [{ durationSec: 2 }, /shorter than 3 seconds/],
      [{ durationSec: 95 }, /longer than 90 seconds/],
    ];
    for (const [options, message] of cases) {
      const draft = await createDraft(team.owner.token, ws, {
        accounts: [pages[0]],
        media: video(options),
        facebookReel: true,
      });
      const res = await publish(team.owner.token, { contentPackageId: draft.id });
      expect(res.status).toBe(422);
      expect(res.body.error.details.fields.content).toMatch(message);
    }
    expect(meta.calls).toHaveLength(0);
  });

  it('the same wide video is fine as an ordinary Page video', async () => {
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: video({ width: 1920, height: 1080 }),
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.status).toBe(201);
  });
});

describe('publishing a Reel (simulated Meta)', () => {
  it('starts an upload, hands Facebook the file address, then publishes with the text', async () => {
    reelGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.status).toBe(201);
    expect(await queue.deliver()).toEqual(['published']);

    const [start, upload, finish, check] = meta.calls;
    expect(start).toMatchObject({
      method: 'POST',
      host: 'graph.facebook.com',
      path: `${PAGE}/video_reels`,
      form: { upload_phase: 'start' },
      query: { access_token: PAGE_TOKEN },
    });
    expect(upload).toMatchObject({
      method: 'POST',
      host: 'rupload.facebook.com',
      path: '/video-upload/v23.0/777',
      headers: { Authorization: `OAuth ${PAGE_TOKEN}` },
    });
    expect(upload.headers.file_url).toMatch(/^https:\/\/cdn\.example\.test\/.*\.mp4$/);
    // The token goes in the header there, never in the address.
    expect(upload.query).toEqual({});
    expect(finish).toMatchObject({
      path: `${PAGE}/video_reels`,
      form: {
        upload_phase: 'finish',
        video_id: '777',
        video_state: 'PUBLISHED',
        description: 'Hello from the test',
      },
    });
    expect(check).toMatchObject({ method: 'GET', path: '/777' });
    expect(check.query.fields).toBe('status,permalink_url');
    // Never the ordinary video upload.
    expect(meta.calls.some((c) => c.path.endsWith('/videos'))).toBe(false);

    const [destination] = await stored(res.body.publishJob.id);
    expect(destination).toMatchObject({
      state: 'PUBLISHED',
      externalPostId: '777',
      externalUrl: 'https://www.facebook.com/reel/777/',
    });
    expect(destination.providerState).toBeUndefined();
  });

  it('a Reel for one Page and Instagram: Instagram publishes its own reel as before', async () => {
    reelGoesThrough();
    meta.routes['GET /fb-user-1-ig-0/content_publishing_limit'] = () => ({
      data: [{ quota_usage: 2, config: { quota_total: 50, quota_duration: 86400 } }],
    });
    meta.routes['POST /fb-user-1-ig-0/media'] = () => ({ id: 'container-1' });
    meta.routes['GET /container-1'] = () => ({ status_code: 'FINISHED' });
    meta.routes['POST /fb-user-1-ig-0/media_publish'] = () => ({ id: 'ig-1' });
    meta.routes['GET /ig-1'] = () => ({ id: 'ig-1', permalink: 'https://x/p/1' });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0], instagram[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.status).toBe(201);
    await queue.deliver();
    const reelCalls = meta.calls.filter((c) => c.path.endsWith('/video_reels'));
    expect(reelCalls.every((c) => c.path.startsWith(PAGE))).toBe(true);
    const container = meta.calls.find((c) => c.path === '/fb-user-1-ig-0/media');
    expect(container.form.media_type).toBe('REELS');
  });

  it('sends no audience location with a Reel, and says so', async () => {
    reelGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
      audience: { countries: ['IN'] },
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['published']);
    expect(meta.calls.some((c) => 'feed_targeting' in c.form || 'targeting' in c.form)).toBe(false);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.warnings).toContain('REEL_AUDIENCE_NOT_SENT');
    expect(destination.warnings).not.toContain('AUDIENCE_NOT_SENT');
  });

  it('keeps checking the same Reel on the next attempt instead of publishing it again', async () => {
    reelGoesThrough();
    let ready = false;
    meta.routes['GET /777'] = () => ({
      status: ready
        ? { video_status: 'ready', publishing_phase: { status: 'complete' } }
        : { video_status: 'processing', processing_phase: { status: 'in_progress' } },
    });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['retry']);
    let [destination] = await stored(res.body.publishJob.id);
    expect(destination.providerState).toEqual({ videoId: '777', reel: true });
    expect(destination.error.message).toMatch(/still processing the Reel \(id 777\)/);

    ready = true;
    expect(await queue.deliver({ now: destination.nextAttemptAt })).toEqual(['published']);
    [destination] = await stored(res.body.publishJob.id);
    expect(destination).toMatchObject({ state: 'PUBLISHED', externalPostId: '777' });
    expect(meta.calls.filter((c) => c.path.endsWith('/video_reels'))).toHaveLength(2);
    expect(meta.calls.filter((c) => c.host === 'rupload.facebook.com')).toHaveLength(1);
  });

  it('tries again later when Facebook does not start the upload (nothing was published)', async () => {
    meta.routes[`POST ${PAGE}/video_reels`] = () => ({ success: true });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['retry']);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.error).toMatchObject({ code: 'PLATFORM_UNAVAILABLE', retryable: true });
    expect(meta.calls).toHaveLength(1);
  });

  it('fails without a post when Facebook refuses the file, and never sends "finish"', async () => {
    reelGoesThrough();
    meta.routes['POST /video-upload/v23.0/777'] = () => ({
      httpStatus: 400,
      error: { message: 'Invalid video file', code: 100 },
    });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['failed']);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.error.code).toBe('PLATFORM_REJECTED');
    expect(meta.calls.some((c) => c.form.upload_phase === 'finish')).toBe(false);
  });

  it('treats an unclear upload answer as not taken, and never sends "finish"', async () => {
    reelGoesThrough();
    meta.routes['POST /video-upload/v23.0/777'] = () => ({ debug: 'x' });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['failed']);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.error.code).toBe('PLATFORM_REJECTED');
    expect(destination.error.message).toMatch(/did not take the video for the Reel/);
    expect(meta.calls.some((c) => c.form.upload_phase === 'finish')).toBe(false);
  });

  it('never retries by itself once "finish" was sent without a clear answer', async () => {
    usePublicStorage();
    // An unknown server error, then no answer at all (the connection dropped).
    const unclear = [
      { httpStatus: 500, error: { message: 'An unknown error occurred', code: 1 } },
      new TypeError('fetch failed'),
    ];
    for (const answer of unclear) {
      reelGoesThrough();
      meta.calls.length = 0;
      meta.routes[`POST ${PAGE}/video_reels`] = (call) =>
        call.form.upload_phase === 'start' ? { video_id: '777' } : answer;
      const draft = await createDraft(team.owner.token, ws, {
        accounts: [pages[0]],
        media: 'video',
        facebookReel: true,
      });
      const res = await publish(team.owner.token, { contentPackageId: draft.id });
      expect(await queue.deliver()).toEqual(['failed']);
      const [destination] = await stored(res.body.publishJob.id);
      expect(destination.error).toMatchObject({ code: 'OUTCOME_UNKNOWN', retryable: false });
      expect(destination.externalPostId).toBeUndefined();
      expect(meta.calls.filter((c) => c.form.upload_phase === 'finish')).toHaveLength(1);
    }
  });

  it('marks the outcome unknown when "finish" answers without success', async () => {
    reelGoesThrough();
    meta.routes[`POST ${PAGE}/video_reels`] = (call) =>
      call.form.upload_phase === 'start' ? { video_id: '777' } : { id: '777' };
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['failed']);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.error).toMatchObject({ code: 'OUTCOME_UNKNOWN', retryable: false });
    expect(destination.error.message).toMatch(/Reel \(id 777\)/);
  });

  it('fails without a post when Facebook cannot process the Reel', async () => {
    reelGoesThrough();
    meta.routes['GET /777'] = () => ({ status: { video_status: 'error' } });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      facebookReel: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['failed']);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.error.code).toBe('PLATFORM_REJECTED');
    expect(destination.error.message).toMatch(/could not process this Reel/);
    expect(destination.providerState).toBeUndefined();
  });

  it('without the choice, a tall video is still an ordinary Page video', async () => {
    meta.routes[`POST ${PAGE}/videos`] = () => ({ id: '101' });
    meta.routes['GET /101'] = () => ({ status: { video_status: 'ready' } });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, { accounts: [pages[0]], media: 'video' });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.body.publishJob.content.facebookReel).toBe(false);
    expect(await queue.deliver()).toEqual(['published']);
    expect(meta.calls.some((c) => c.path.endsWith('/video_reels'))).toBe(false);
  });
});
