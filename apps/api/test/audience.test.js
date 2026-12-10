import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMetaTransportForTests } from '../src/integrations/meta/http.js';
import { setMetaSettingsForTests } from '../src/integrations/meta/settings.js';
import { Membership, PublishDestination, Workspace } from '../src/models/index.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { getStorage, setStorageForTests } from '../src/storage/index.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import {
  createDraft,
  createTestQueue,
  giveTokens,
  publish as publishRequest,
  publishUrl,
} from './publishFixtures.js';

/**
 * Audience location (Facebook Pages): saved with drafts, copied into posts, sent to a
 * SIMULATED Meta as `feed_targeting` / `targeting`, and the place search. Nothing here has
 * run against the real Graph API.
 */

const TOKEN = 'page-token-SECRET-0123456789abcdef';
const pune = { key: '1035921', name: 'Pune', detail: 'Maharashtra, India' };
const maharashtra = { key: '1734', name: 'Maharashtra', detail: 'India' };
let team;
let ws;
let queue;
let pages;
let instagram;
let meta;

const draftsUrl = (suffix = '') => `/api/v1/workspaces/${ws}/content-packages${suffix}`;
const searchUrl = (query) => `/api/v1/workspaces/${ws}/meta/locations?${query}`;
const publish = (token, body) => publishRequest(token, ws, { confirmRealPost: true, ...body });

function fakeMeta() {
  const fake = {
    calls: [],
    routes: {},
    counter: 100,
    transport: async (url, init) => {
      const target = new URL(url);
      const call = {
        method: init.method,
        path: target.pathname.replace(/^\/v\d+\.\d+/, ''),
        query: Object.fromEntries(target.searchParams),
        form: Object.fromEntries(new URLSearchParams(init.body ?? '')),
      };
      fake.calls.push(call);
      const route = fake.routes[`${call.method} ${call.path}`];
      const { status = 200, ...body } = route
        ? route(call)
        : call.method === 'GET'
          ? { id: call.path.slice(1) }
          : { id: String((fake.counter += 1)) };
      return new Response(JSON.stringify(body), { status });
    },
    posts: () => fake.calls.filter((c) => c.method === 'POST'),
  };
  return fake;
}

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
  meta = fakeMeta();
  setMetaTransportForTests(meta.transport);
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
  setMetaTransportForTests(undefined);
  setMetaSettingsForTests(undefined);
  setStorageForTests(undefined);
});

describe('audience location on drafts', () => {
  it('is saved, read back, changed and removed', async () => {
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      audience: { countries: ['IN'], cities: [pune] },
    });
    expect(draft.audience).toEqual({
      mode: 'PREFER',
      countries: ['IN'],
      regions: [],
      cities: [pune],
    });
    const read = await as(team.owner.token).get(draftsUrl(`/${draft.id}`));
    expect(read.body.contentPackage.audience).toEqual(draft.audience);

    const changed = await as(team.owner.token)
      .patch(draftsUrl(`/${draft.id}`))
      .send({
        version: draft.version,
        targetAccountIds: [String(pages[0]._id)],
        audience: { mode: 'ONLY', regions: [maharashtra] },
      });
    expect(changed.status).toBe(200);
    expect(changed.body.contentPackage.audience).toMatchObject({
      mode: 'ONLY',
      countries: [],
      regions: [maharashtra],
    });

    const removed = await as(team.owner.token)
      .patch(draftsUrl(`/${draft.id}`))
      .send({ version: changed.body.contentPackage.version, audience: null });
    expect(removed.body.contentPackage.audience).toBeNull();
  });

  it('a draft without one has none', async () => {
    const draft = await createDraft(team.owner.token, ws, { accounts: [pages[0]] });
    expect(draft.audience).toBeNull();
  });

  it('refuses audiences without places or with made-up place keys', async () => {
    for (const audience of [
      { mode: 'PREFER' },
      { countries: ['India'] },
      { cities: [{ key: 'pune', name: 'Pune' }] },
    ]) {
      const res = await as(team.owner.token).post(draftsUrl()).send({ audience });
      expect(res.status).toBe(422);
    }
  });
});

describe('audience location sent to Facebook', () => {
  beforeEach(async () => {
    setPublishingSettingsForTests({ mode: 'LIVE', maxAttempts: 3 });
    await Workspace.updateOne({ _id: ws }, { $set: { publishingMode: 'LIVE' } });
  });

  it('a text post asks Facebook to prefer people in the chosen places', async () => {
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      audience: { countries: ['IN'], regions: [maharashtra], cities: [pune] },
    });
    await publish(team.owner.token, { contentPackageId: draft.id });
    expect(await queue.deliver()).toEqual(['published']);
    const [feed] = meta.posts();
    expect(feed.path).toBe('/fb-user-1-page-0/feed');
    expect(JSON.parse(feed.form.feed_targeting)).toEqual({
      geo_locations: {
        countries: ['IN'],
        regions: [{ key: '1734' }],
        cities: [{ key: '1035921' }],
      },
    });
    expect(feed.form.targeting).toBeUndefined();
  });

  it('"only people here" uses targeting, on photos, the album post and videos', async () => {
    const audience = { mode: 'ONLY', cities: [pune] };
    const single = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'image',
      audience,
    });
    const multi = await createDraft(team.owner.token, ws, {
      accounts: [pages[1]],
      media: ['image', 'image'],
      audience,
    });
    usePublicStorage();
    await publish(team.owner.token, { contentPackageId: single.id });
    await publish(team.owner.token, { contentPackageId: multi.id });
    expect(await queue.deliver()).toEqual(['published', 'published']);

    const expected = JSON.stringify({ geo_locations: { cities: [{ key: '1035921' }] } });
    const posts = meta.posts();
    const photo = posts.find((c) => c.path === '/fb-user-1-page-0/photos');
    expect(photo.form.targeting).toBe(expected);
    const uploads = posts.filter((c) => c.path === '/fb-user-1-page-1/photos');
    expect(uploads).toHaveLength(2);
    // The hidden uploads are not posts: no audience on them.
    for (const upload of uploads) expect(upload.form.targeting).toBeUndefined();
    const album = posts.find((c) => c.path === '/fb-user-1-page-1/feed');
    expect(album.form.targeting).toBe(expected);
    expect(album.form.feed_targeting).toBeUndefined();
  });

  it('a video post carries it too', async () => {
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      media: 'video',
      audience: { countries: ['IN', 'NP'] },
    });
    usePublicStorage();
    await publish(team.owner.token, { contentPackageId: draft.id });
    await queue.deliver();
    const [video] = meta.posts();
    expect(video.path).toBe('/fb-user-1-page-0/videos');
    expect(JSON.parse(video.form.feed_targeting)).toEqual({
      geo_locations: { countries: ['IN', 'NP'] },
    });
  });
});

describe('audience location elsewhere', () => {
  beforeEach(() => setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 }));

  it('Instagram does not take it, and says so', async () => {
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0], instagram[0]],
      audience: { countries: ['IN'] },
      media: 'image',
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    await queue.deliver();
    const destinations = await PublishDestination.find({ job: res.body.publishJob.id });
    const byPlatform = Object.fromEntries(destinations.map((d) => [d.platform, d.warnings]));
    expect(byPlatform.INSTAGRAM_ACCOUNT).toContain('AUDIENCE_NOT_SENT');
    expect(byPlatform.FACEBOOK_PAGE).not.toContain('AUDIENCE_NOT_SENT');
  });

  it('"Post again" keeps it', async () => {
    const draft = await createDraft(team.owner.token, ws, {
      accounts: [pages[0]],
      audience: { mode: 'ONLY', cities: [pune] },
    });
    const res = await publish(team.owner.token, { contentPackageId: draft.id });
    await queue.deliver();
    const copy = await as(team.owner.token)
      .post(publishUrl(ws, `/${res.body.publishJob.id}/copy`))
      .send({});
    expect(copy.body.contentPackage.audience).toEqual({
      mode: 'ONLY',
      countries: [],
      regions: [],
      cities: [pune],
    });
  });
});

describe('place search', () => {
  it('asks Meta with a Page token and returns the places', async () => {
    meta.routes['GET /search'] = () => ({
      data: [
        {
          key: '1035921',
          name: 'Pune',
          type: 'city',
          country_code: 'IN',
          country_name: 'India',
          region: 'Maharashtra',
          region_id: 1734,
        },
        { key: 'x', name: 'Bad', type: 'city' },
        { key: '1734', name: 'Maharashtra', type: 'region', country_name: 'India' },
      ],
    });
    // The editor may use only the second Page: that Page's login is used.
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [pages[1]._id] } } },
    );
    const res = await as(team.editor.token).get(searchUrl('q=Pun&country=IN'));
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([{ ...pune, countryCode: 'IN' }]);
    const [call] = meta.calls;
    expect(call.query).toMatchObject({
      type: 'adgeolocation',
      location_types: '["city"]',
      q: 'Pun',
      country_code: 'IN',
    });
    expect(call.query.access_token).toBe(`${TOKEN}-fb-user-1-page-1`);
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
  });

  it('searches regions too', async () => {
    meta.routes['GET /search'] = () => ({
      data: [{ key: '1734', name: 'Maharashtra', type: 'region', country_name: 'India' }],
    });
    const res = await as(team.owner.token).get(searchUrl('q=Maha&type=region'));
    expect(res.body.items).toEqual([{ ...maharashtra, countryCode: null }]);
    expect(meta.calls[0].query.location_types).toBe('["region"]');
  });

  it('tries the Page login, then the app login, and says clearly when Facebook refuses all', async () => {
    meta.routes['GET /search'] = () => ({
      status: 400,
      error: { message: 'Unsupported request', type: 'OAuthException', code: 100 },
    });
    const res = await as(team.owner.token).get(searchUrl('q=Pune'));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LOCATION_SEARCH_UNAVAILABLE');
    expect(res.body.error.message).toMatch(/does not let SocialHub search cities and states yet/);
    expect(res.body.error.message).toMatch(/You can still choose countries/);
    const tokens = meta.calls.map((c) => c.query.access_token);
    expect(tokens[0]).toMatch(new RegExp(`^${TOKEN}-fb-user-1-page-`));
    // The app's own token (app id | secret) is the last try, sent without appsecret_proof.
    expect(tokens.at(-1)).toMatch(/^\d+\|/);
    expect(meta.calls.at(-1).query.appsecret_proof).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('|');
  });

  it('uses the app login when the Page login is refused', async () => {
    meta.routes['GET /search'] = (call) =>
      /\|/.test(call.query.access_token)
        ? {
            data: [
              {
                key: '1035921',
                name: 'Pune',
                type: 'city',
                country_name: 'India',
                region: 'Maharashtra',
              },
            ],
          }
        : {
            status: 400,
            error: { message: 'Requires ads permission', type: 'OAuthException', code: 10 },
          };
    const res = await as(team.owner.token).get(searchUrl('q=Pune'));
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.name)).toEqual(['Pune']);
  });

  it('does not try other logins when Facebook is only busy', async () => {
    meta.routes['GET /search'] = () => ({
      status: 500,
      error: { message: 'Please retry', type: 'OAuthException', code: 2, is_transient: true },
    });
    const res = await as(team.owner.token).get(searchUrl('q=Pune'));
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('LOCATION_SEARCH_FAILED');
  });

  it('needs a Facebook Page the person can use, and the Meta app', async () => {
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [instagram[0]._id] } } },
    );
    const noPage = await as(team.editor.token).get(searchUrl('q=Pune'));
    expect(noPage.status).toBe(503);
    expect(noPage.body.error.code).toBe('LOCATION_SEARCH_UNAVAILABLE');
    setMetaSettingsForTests({ facebook: null });
    expect((await as(team.owner.token).get(searchUrl('q=Pune'))).status).toBe(503);
    expect(meta.calls).toHaveLength(0);
  });

  it('checks who asks and what', async () => {
    expect((await as(team.viewer.token).get(searchUrl('q=Pune'))).status).toBe(403);
    expect((await as(team.owner.token).get(searchUrl('q=P'))).status).toBe(422);
    expect((await as(team.owner.token).get(searchUrl('q=Pune&type=zip'))).status).toBe(422);
    expect(meta.calls).toHaveLength(0);
  });
});
