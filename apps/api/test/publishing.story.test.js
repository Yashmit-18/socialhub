import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMetaTransportForTests } from '../src/integrations/meta/http.js';
import { setMetaSettingsForTests } from '../src/integrations/meta/settings.js';
import { PublishDestination, PublishJob, Workspace } from '../src/models/index.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { getStorage, setStorageForTests } from '../src/storage/index.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import { mp4Bytes, pngBytes } from './mediaFixtures.js';
import {
  createDraft,
  createTestQueue,
  giveTokens,
  publish as publishRequest,
  publishUrl,
} from './publishFixtures.js';

/**
 * "Post as a story" for Facebook Pages and Instagram: the draft's `story`, the story file rules,
 * and the REAL Facebook and Instagram adapters driven against a SIMULATED Meta (a fetch stand-in
 * below that also records request headers).
 *
 * They prove how the requests are built and how answers are handled, following Meta's Page
 * Stories API and Instagram content publishing guides. They do NOT prove that Meta accepts
 * them: no real story was published.
 */

const TOKEN = 'page-token-SECRET-0123456789abcdef';
const PAGE = '/fb-user-1-page-0';
const IG = '/fb-user-1-ig-0';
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
const png = { bytes: pngBytes(), fileName: 'photo.png', mimeType: 'image/png', kind: 'IMAGE' };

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

/** Facebook's answers for a photo story that goes through. */
function photoStoryGoesThrough() {
  meta.routes[`POST ${PAGE}/photos`] = () => ({ id: 'photo-9' });
  meta.routes[`POST ${PAGE}/photo_stories`] = () => ({ success: true, post_id: 'story-9' });
}

/** Facebook's answers for a video story that goes through: start, upload, finish, processed. */
function videoStoryGoesThrough() {
  meta.routes[`POST ${PAGE}/video_stories`] = (call) =>
    call.form.upload_phase === 'start'
      ? { video_id: '888', upload_url: 'https://rupload.facebook.com/video-upload/v23.0/888' }
      : { success: true, post_id: 'story-888' };
  meta.routes['POST /video-upload/v23.0/888'] = () => ({ success: true });
  meta.routes['GET /888'] = () => ({
    status: {
      video_status: 'ready',
      processing_phase: { status: 'complete' },
      publishing_phase: { status: 'complete', publish_status: 'published' },
    },
  });
}

/** Instagram's answers for a story container that goes through. */
function instagramStoryGoesThrough() {
  meta.routes[`GET ${IG}/content_publishing_limit`] = () => ({
    data: [{ quota_usage: 2, config: { quota_total: 100, quota_duration: 86400 } }],
  });
  meta.routes[`POST ${IG}/media`] = () => ({ id: 'container-7' });
  meta.routes['GET /container-7'] = () => ({ status_code: 'FINISHED' });
  meta.routes[`POST ${IG}/media_publish`] = () => ({ id: 'ig-story-7' });
  meta.routes['GET /ig-story-7'] = () => ({ id: 'ig-story-7' });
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
    expect(plain.story).toBe(false);

    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'image',
      story: true,
    });
    expect(draft.story).toBe(true);
    const read = await as(team.owner.token).get(draftsUrl(`/${draft.id}`));
    expect(read.body.contentPackage.story).toBe(true);

    const changed = await as(team.owner.token)
      .patch(draftsUrl(`/${draft.id}`))
      .send({ version: draft.version, story: false });
    expect(changed.status).toBe(200);
    expect(changed.body.contentPackage.story).toBe(false);
  });

  it('refuses a value that is not true or false', async () => {
    const res = await as(team.owner.token)
      .post(draftsUrl())
      .send({ caption: 'Hi', story: 'yes', targetAccountIds: [String(pages[0]._id)] });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.error)).toMatch(/story must be true or false/);
  });

  it('is copied into the job and kept by "Post again"', async () => {
    photoStoryGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'image',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.body.publishJob.content.story).toBe(true);
    await queue.deliver();
    const copy = await as(team.owner.token)
      .post(publishUrl(ws, `/${res.body.publishJob.id}/copy`))
      .send({});
    expect(copy.body.contentPackage.story).toBe(true);
  });
});

describe('what can be a story', () => {
  it('refuses a story without a file or with several, and never calls Meta', async () => {
    usePublicStorage();
    for (const media of [[], ['image', 'image'], ['image', 'video']]) {
      const draft = await createDraft(team.owner.token, ws, {
        accounts: [pages[0], instagram[0]],
        media,
        story: true,
      });
      const res = await publish(team.owner.token, { contentPackageId: draft.id });
      expect(res.status).toBe(422);
      expect(res.body.error.details.fields.content).toBe('A story needs one photo or one video.');
    }
    expect(await PublishJob.countDocuments()).toBe(0);
    expect(meta.calls).toHaveLength(0);
  });

  it('refuses a video Facebook stories cannot take', async () => {
    usePublicStorage();
    const cases = [
      [{ width: 1080, height: 1350 }, /must be tall, 9:16.*choose Tall 9:16/],
      [{ durationSec: 2 }, /shorter than 3 seconds/],
      [{ durationSec: 75 }, /longer than 60 seconds, the maximum for a story/],
    ];
    for (const [options, message] of cases) {
      const draft = await createDraft(team.owner.token, ws, {
        accounts: [pages[0]],
        media: video(options),
        story: true,
      });
      const res = await publish(team.owner.token, { contentPackageId: draft.id });
      expect(res.status).toBe(422);
      expect(res.body.error.details.fields.content).toMatch(message);
    }
    expect(meta.calls).toHaveLength(0);
  });

  it('refuses a PNG for an Instagram story, which Facebook takes', async () => {
    usePublicStorage();
    const both = await createDraft(team.owner.token, ws, {
      accounts: [pages[0], instagram[0]],
      media: png,
      story: true,
    });
    const refused = await publish(team.owner.token, { contentPackageId: both.id });
    expect(refused.status).toBe(422);
    expect(refused.body.error.details.fields.content).toMatch(/An Instagram story takes JPEG/);

    const facebookOnly = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: png,
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: facebookOnly.id });
    expect(res.status).toBe(201);
  });

  it('takes a long caption and many hashtags: a story sends no text', async () => {
    instagramStoryGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [instagram[0]],
      media: 'image',
      story: true,
      caption: `${'Lovely villa. '.repeat(200)} ${Array.from({ length: 40 }, (_, i) => `#tag${i}`).join(' ')}`,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.status).toBe(201);
  });
});

describe('publishing a Facebook Page story (simulated Meta)', () => {
  it('a photo: uploads it unpublished, then makes it a story, without the text', async () => {
    photoStoryGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'image',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.status).toBe(201);
    expect(await queue.deliver()).toEqual(['published']);

    const [upload, story] = meta.calls;
    expect(upload).toMatchObject({
      method: 'POST',
      path: `${PAGE}/photos`,
      form: { published: 'false' },
      query: { access_token: PAGE_TOKEN },
    });
    expect(upload.form.url).toMatch(/^https:\/\/cdn\.example\.test\/.*\.jpg$/);
    expect(upload.form).not.toHaveProperty('caption');
    expect(story).toMatchObject({
      method: 'POST',
      path: `${PAGE}/photo_stories`,
      form: { photo_id: 'photo-9' },
    });
    expect(meta.calls).toHaveLength(2);

    const [destination] = await stored(res.body.publishJob.id);
    expect(destination).toMatchObject({ state: 'PUBLISHED', externalPostId: 'story-9' });
    expect(destination.externalUrl).toBeUndefined();
    // The caption was not sent, and the person is told.
    expect(destination.warnings).toContain('STORY_TEXT_NOT_SENT');
  });

  it('a video: starts an upload, hands Facebook the file address, then finishes', async () => {
    videoStoryGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['published']);

    const [start, upload, finish, check] = meta.calls;
    expect(start).toMatchObject({
      path: `${PAGE}/video_stories`,
      form: { upload_phase: 'start' },
      query: { access_token: PAGE_TOKEN },
    });
    expect(upload).toMatchObject({
      method: 'POST',
      host: 'rupload.facebook.com',
      path: '/video-upload/v23.0/888',
      headers: { Authorization: `OAuth ${PAGE_TOKEN}` },
    });
    expect(upload.headers.file_url).toMatch(/^https:\/\/cdn\.example\.test\/.*\.mp4$/);
    expect(upload.query).toEqual({});
    // No text: Meta documents none for a story.
    expect(finish.form).toEqual({ upload_phase: 'finish', video_id: '888' });
    expect(check).toMatchObject({ method: 'GET', path: '/888' });

    const [destination] = await stored(res.body.publishJob.id);
    expect(destination).toMatchObject({ state: 'PUBLISHED', externalPostId: 'story-888' });
    expect(destination.externalUrl).toBeUndefined();
    expect(destination.providerState).toBeUndefined();
  });

  it('keeps checking the same video story on the next attempt instead of sending it again', async () => {
    videoStoryGoesThrough();
    let ready = false;
    meta.routes['GET /888'] = () => ({
      status: ready
        ? { video_status: 'ready', publishing_phase: { status: 'complete' } }
        : { video_status: 'processing', processing_phase: { status: 'in_progress' } },
    });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['retry']);
    let [destination] = await stored(res.body.publishJob.id);
    expect(destination.providerState).toEqual({ videoId: '888', story: true, postId: 'story-888' });
    expect(destination.error.message).toMatch(/still processing the story \(id 888\)/);

    ready = true;
    expect(await queue.deliver({ now: destination.nextAttemptAt })).toEqual(['published']);
    [destination] = await stored(res.body.publishJob.id);
    expect(destination).toMatchObject({ state: 'PUBLISHED', externalPostId: 'story-888' });
    expect(meta.calls.filter((c) => c.path.endsWith('/video_stories'))).toHaveLength(2);
  });

  it('never retries by itself once photo_stories was sent without a clear answer', async () => {
    usePublicStorage();
    const unclear = [
      { httpStatus: 500, error: { message: 'An unknown error occurred', code: 1 } },
      new TypeError('fetch failed'),
      { success: true },
    ];
    for (const answer of unclear) {
      photoStoryGoesThrough();
      meta.calls.length = 0;
      meta.routes[`POST ${PAGE}/photo_stories`] = () => answer;
      const draft = await createDraft(team.owner.token, ws, {
        accounts: [pages[0]],
        media: 'image',
        story: true,
      });
      const res = await publish(team.owner.token, { contentPackageId: draft.id });
      expect(await queue.deliver()).toEqual(['failed']);
      const [destination] = await stored(res.body.publishJob.id);
      expect(destination.error).toMatchObject({ code: 'OUTCOME_UNKNOWN', retryable: false });
      expect(destination.externalPostId).toBeUndefined();
      expect(meta.calls.filter((c) => c.path.endsWith('/photo_stories'))).toHaveLength(1);
    }
  });

  it('marks the outcome unknown when "finish" answers without success', async () => {
    videoStoryGoesThrough();
    meta.routes[`POST ${PAGE}/video_stories`] = (call) =>
      call.form.upload_phase === 'start' ? { video_id: '888' } : { id: '888' };
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['failed']);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.error).toMatchObject({ code: 'OUTCOME_UNKNOWN', retryable: false });
    expect(destination.error.message).toMatch(/story \(video id 888\)/);
  });

  it('fails without a story when Facebook refuses the file, and never sends "finish"', async () => {
    videoStoryGoesThrough();
    meta.routes['POST /video-upload/v23.0/888'] = () => ({
      httpStatus: 400,
      error: { message: 'Invalid video file', code: 100 },
    });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['failed']);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.error.code).toBe('PLATFORM_REJECTED');
    expect(meta.calls.some((c) => c.form.upload_phase === 'finish')).toBe(false);
  });

  it('sends no audience location or alt text with a story, and says so', async () => {
    photoStoryGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'image',
      story: true,
      audience: { countries: ['IN'] },
    });
    // The alt text is set on the draft's file (a save sends the whole draft).
    const saved = await as(team.owner.token)
      .patch(draftsUrl(`/${draft.id}`))
      .send({
        version: draft.version,
        caption: draft.caption,
        targetAccountIds: draft.targetAccountIds,
        audience: draft.audience,
        story: true,
        media: [{ mediaId: draft.media[0].mediaId, altText: 'A villa' }],
      });
    expect(saved.status).toBe(200);
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['published']);
    expect(
      meta.calls.some(
        (c) => 'feed_targeting' in c.form || 'targeting' in c.form || 'alt_text_custom' in c.form,
      ),
    ).toBe(false);
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination.warnings).toEqual(
      expect.arrayContaining([
        'STORY_TEXT_NOT_SENT',
        'STORY_AUDIENCE_NOT_SENT',
        'ALT_TEXT_NOT_SENT',
      ]),
    );
  });

  it('without the choice, the same photo is an ordinary Page post', async () => {
    meta.routes[`POST ${PAGE}/photos`] = () => ({ id: 'p1', post_id: 'page_post1' });
    meta.routes['GET /page_post1'] = () => ({ permalink_url: 'https://www.facebook.com/x' });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, { accounts: [pages[0]], media: 'image' });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(res.body.publishJob.content.story).toBe(false);
    expect(await queue.deliver()).toEqual(['published']);
    expect(meta.calls.some((c) => c.path.endsWith('_stories'))).toBe(false);
  });
});

describe('publishing an Instagram story (simulated Meta)', () => {
  it('makes a STORIES container from the photo, without caption or alt text, then publishes', async () => {
    instagramStoryGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [instagram[0]],
      media: 'image',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['published']);
    const container = meta.calls.find((c) => c.path === `${IG}/media`);
    expect(container.form.media_type).toBe('STORIES');
    expect(container.form.image_url).toMatch(/^https:\/\/cdn\.example\.test\/.*\.jpg$/);
    expect(container.form).not.toHaveProperty('caption');
    expect(container.form).not.toHaveProperty('alt_text');
    expect(meta.calls.find((c) => c.path === `${IG}/media_publish`).form).toEqual({
      creation_id: 'container-7',
    });
    const [destination] = await stored(res.body.publishJob.id);
    expect(destination).toMatchObject({ state: 'PUBLISHED', externalPostId: 'ig-story-7' });
  });

  it('a video story uses video_url and waits for the container like any video', async () => {
    instagramStoryGoesThrough();
    let checks = 0;
    meta.routes['GET /container-7'] = () => ({
      status_code: (checks += 1) < 3 ? 'IN_PROGRESS' : 'FINISHED',
    });
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [instagram[0]],
      media: 'video',
      story: true,
    });
    await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['published']);
    const container = meta.calls.find((c) => c.path === `${IG}/media`);
    expect(container.form).toMatchObject({ media_type: 'STORIES' });
    expect(container.form.video_url).toMatch(/\.mp4$/);
    expect(container.form).not.toHaveProperty('share_to_feed');
    expect(checks).toBe(3);
  });

  it('one story to a Page and to Instagram at once', async () => {
    photoStoryGoesThrough();
    instagramStoryGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0], instagram[0]],
      media: 'image',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    expect((await queue.deliver()).sort()).toEqual(['published', 'published']);
    const destinations = await stored(res.body.publishJob.id);
    expect(destinations.map((d) => d.externalPostId).sort()).toEqual(['ig-story-7', 'story-9']);
  });
});

describe('after a story is published', () => {
  async function publishedStory() {
    photoStoryGoesThrough();
    usePublicStorage();
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'image',
      story: true,
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    await queue.deliver();
    const [destination] = await stored(res.body.publishJob.id);
    meta.calls.length = 0;
    return { jobId: res.body.publishJob.id, destinationId: String(destination._id) };
  }

  it('cannot be edited or deleted from SocialHub', async () => {
    const { jobId, destinationId } = await publishedStory();
    const shown = (await as(team.owner.token).get(publishUrl(ws, `/${jobId}`))).body.publishJob;
    expect(shown.summary?.story ?? shown.content?.story).toBe(true);
    expect(shown.destinations[0]).toMatchObject({ canEditPost: false, canDeletePost: false });
    const url = publishUrl(ws, `/${jobId}/destinations/${destinationId}/post`);
    const edit = await as(team.owner.token)
      .patch(url)
      .send({ message: 'New text', confirmRealPost: true });
    expect(edit.status).toBe(409);
    expect(edit.body.error.details.reason).toBe('STORY');
    const remove = await as(team.owner.token).delete(url).send({ confirmRealPost: true });
    expect(remove.status).toBe(409);
    expect(meta.calls).toHaveLength(0);
  });

  it('is not shared in groups', async () => {
    const { jobId } = await publishedStory();
    const res = await as(team.owner.token)
      .post(`/api/v1/workspaces/${ws}/group-shares/auto`)
      .send({ publishJobId: jobId });
    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('STORY');
  });
});
