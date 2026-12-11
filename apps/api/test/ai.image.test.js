import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cloudflareImage, setCloudflareAiForTests } from '../src/integrations/ai/cloudflare.js';
import { aiGenerateImage } from '../src/integrations/ai/index.js';
import { aiResult, aiUsage, setAiTransportForTests } from '../src/integrations/ai/http.js';
import { AiProviderError } from '../src/integrations/ai/aiError.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { setSimulatedAiBehaviourForTests, simulatedPng } from '../src/integrations/ai/simulated.js';
import {
  ActivityLog,
  AIExecution,
  AIProviderConfig,
  AutomationUsage,
  MediaAsset,
  Workspace,
} from '../src/models/index.js';
import { setStorageForTests } from '../src/storage/index.js';
import { AI_TEST_KEYS } from './fakeAi.js';
import { DEFAULT_PASSWORD, as, seedTeam } from './helpers.js';
import { createMemoryStorage, jpegBytes } from './mediaFixtures.js';

/**
 * "Create image with AI" (docs/AI_PROVIDERS.md, "Images"). The route runs in SIMULATED mode
 * (a made-up gradient, nobody contacted) with in-memory storage; the Google request itself is
 * checked in LIVE mode against a TEST-ONLY transport. No real provider is contacted.
 */
const wsUrl = (suffix) => `/api/v1/workspaces/${ws}${suffix}`;
let team;
let ws;
let storage;

async function saveGemini() {
  const saved = await as(team.owner.token).put(wsUrl('/ai/providers/gemini')).send({
    apiKey: AI_TEST_KEYS.GEMINI,
    password: DEFAULT_PASSWORD,
    acknowledgeDataSharing: true,
  });
  expect(saved.status).toBe(200);
}
const create = (token, body) => as(token).post(wsUrl('/ai/assist/image')).send(body);

beforeAll(async () => {
  await Promise.all([AIProviderConfig, AIExecution, AutomationUsage].map((M) => M.init()));
});
beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  storage = createMemoryStorage();
  setStorageForTests(storage);
  setAiSettingsForTests({ mode: 'SIMULATED', imagesPerDay: 30 });
});
afterEach(() => {
  setAiSettingsForTests(undefined);
  setStorageForTests(undefined);
  setAiTransportForTests();
});

describe('creating an image for a post', () => {
  it('saves a checked image of the asked shape as the person’s file, and records the call', async () => {
    await saveGemini();
    const res = await create(team.editor.token, {
      description: 'Fresh sourdough loaves on a wooden table',
      aspectRatio: '4:5',
      caption: 'New bread today',
      pageName: 'Acme Bakery',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      provider: 'GEMINI',
      simulated: true,
      remainingToday: 29,
      media: {
        kind: 'IMAGE',
        status: 'READY',
        mimeType: 'image/png',
        width: 320,
        height: 400,
        aiGenerated: { provider: 'GEMINI', simulated: true },
      },
    });
    expect(res.body.media.url).toBeTruthy();
    const asset = await MediaAsset.findById(res.body.media.id);
    expect(String(asset.uploadedBy)).toBe(team.editor.user.id);
    expect(storage.objects.get(asset.storageKey).subarray(1, 4).toString()).toBe('PNG');
    expect(asset.storageKey).toMatch(new RegExp(`^workspaces/${ws}/media/`));

    const execution = await AIExecution.findOne({ source: 'IMAGE_CREATE' }).lean();
    expect(execution).toMatchObject({ status: 'SUCCEEDED', provider: 'GEMINI', simulated: true });
    expect(JSON.stringify(execution)).not.toContain('sourdough');
    expect(
      await ActivityLog.countDocuments({ action: 'media.uploaded', 'metadata.ai': true }),
    ).toBe(1);
  });

  it('stops at the daily limit, and can be switched off', async () => {
    await saveGemini();
    setAiSettingsForTests({ mode: 'SIMULATED', imagesPerDay: 1 });
    expect((await create(team.owner.token, { description: 'A cake' })).status).toBe(201);
    const second = await create(team.owner.token, { description: 'Another cake' });
    expect(second.status).toBe(429);
    expect(second.body.error.details).toMatchObject({ reason: 'DAILY_IMAGE_LIMIT', limit: 1 });

    setAiSettingsForTests({ mode: 'SIMULATED', imagesPerDay: 0 });
    const off = await create(team.owner.token, { description: 'A cake' });
    expect(off.status).toBe(429);
    expect(off.body.error.message).toBe('Creating images with AI is switched off on this server.');
  });

  it('needs a Gemini key, storage, the right role and a description', async () => {
    const none = await create(team.owner.token, { description: 'A cake' });
    expect(none.status).toBe(409);
    expect(none.body.error.details.reason).toBe('NO_IMAGE_PROVIDER');

    await saveGemini();
    expect((await create(team.viewer.token, { description: 'A cake' })).status).toBe(403);
    expect((await create(team.owner.token, { description: 'x' })).status).toBe(422);
    expect(
      (await create(team.owner.token, { description: 'A cake', aspectRatio: '3:1' })).status,
    ).toBe(422);

    // Without storage nothing is asked of Google: an image that cannot be kept is not paid for.
    setStorageForTests(null);
    const noStorage = await create(team.owner.token, { description: 'A cake' });
    expect(noStorage.status).toBe(503);
    expect(await AIExecution.countDocuments({ source: 'IMAGE_CREATE' })).toBe(0);
  });

  it('reports a provider failure and keeps no file', async () => {
    await saveGemini();
    setAiSettingsForTests({ mode: 'SIMULATED', imageModel: 'sim-fail-quota' });
    const res = await create(team.owner.token, { description: 'A cake' });
    expect(res.status).toBe(502);
    expect(res.body.error.details).toMatchObject({ kind: 'QUOTA_EXHAUSTED', provider: 'GEMINI' });
    expect(await MediaAsset.countDocuments()).toBe(0);
    expect(await AIExecution.countDocuments({ status: 'FAILED' })).toBe(1);
  });
});

describe('the Google request (LIVE mode, test-only transport)', () => {
  it('asks the Interactions API for one JPEG and reads the image from the answer', async () => {
    setAiSettingsForTests({ mode: 'LIVE' });
    const image = simulatedPng(4, 4, 'x');
    let sent;
    setAiTransportForTests(async (url, init) => {
      sent = { url, init, body: JSON.parse(init.body) };
      return new Response(
        JSON.stringify({
          id: 'v1_abc',
          model: 'gemini-3.1-flash-lite-image',
          status: 'completed',
          steps: [
            {
              type: 'model_output',
              content: [
                { type: 'text', text: 'Here is your image.' },
                { type: 'image', data: image.toString('base64'), mime_type: 'image/png' },
              ],
            },
          ],
          usage: { total_input_tokens: 40, total_output_tokens: 1290, total_thought_tokens: 10 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const { result, simulated } = await aiGenerateImage({
      provider: 'GEMINI',
      apiKey: AI_TEST_KEYS.GEMINI,
      model: 'gemini-3.1-flash-lite-image',
      prompt: 'A cake',
      aspectRatio: '16:9',
    });
    expect(simulated).toBe(false);
    expect(sent.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
    expect(sent.init.method).toBe('POST');
    expect(sent.init.headers['x-goog-api-key']).toBe(AI_TEST_KEYS.GEMINI);
    expect(sent.init.headers['api-revision']).toBe('2026-05-20');
    expect(sent.body).toEqual({
      model: 'gemini-3.1-flash-lite-image',
      input: [{ type: 'text', text: 'A cake' }],
      response_format: {
        type: 'image',
        mime_type: 'image/jpeg',
        aspect_ratio: '16:9',
        image_size: '1K',
      },
      store: false,
    });
    expect(Buffer.compare(result.bytes, image)).toBe(0);
    expect(result.mimeType).toBe('image/png');
    expect(result.usage).toMatchObject({ inputTokens: 40, outputTokens: 1300 });
    expect(result.requestId).toBe('v1_abc');
  });

  it('says when Google declined the description, and passes Google’s errors on', async () => {
    setAiSettingsForTests({ mode: 'LIVE' });
    setAiTransportForTests(
      async () =>
        new Response(
          JSON.stringify({
            id: 'v1_x',
            status: 'completed',
            steps: [{ type: 'model_output', content: [{ type: 'text', text: 'I cannot.' }] }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const call = () =>
      aiGenerateImage({
        provider: 'GEMINI',
        apiKey: AI_TEST_KEYS.GEMINI,
        model: 'gemini-3.1-flash-lite-image',
        prompt: 'Something',
        aspectRatio: '1:1',
      });
    await expect(call()).rejects.toMatchObject({ kind: 'CONTENT_BLOCKED' });

    setAiTransportForTests(
      async () =>
        new Response(
          JSON.stringify({
            error: { code: 400, message: 'Billing is required', status: 'FAILED_PRECONDITION' },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
    );
    await expect(call()).rejects.toMatchObject({ provider: 'GEMINI' });
  });

  it('is refused for providers that cannot create images', async () => {
    setAiSettingsForTests({ mode: 'LIVE' });
    await expect(
      aiGenerateImage({
        provider: 'ANTHROPIC',
        apiKey: AI_TEST_KEYS.ANTHROPIC,
        model: 'claude-x',
        prompt: 'A cake',
        aspectRatio: '1:1',
      }),
    ).rejects.toMatchObject({ preflight: true });
  });
});

describe('free images with Cloudflare Workers AI', () => {
  const CF = { accountId: 'a'.repeat(32), token: 'cf-test-token-0123456789abcdef' };
  /** The server set to the older model only (CLOUDFLARE_IMAGE_MODEL=flux-1-schnell). */
  const CF_FLUX_1 = { ...CF, model: 'flux-1-schnell' };
  const run = (model) =>
    `https://api.cloudflare.com/client/v4/accounts/${CF.accountId}/ai/run/@cf/black-forest-labs/${model}`;
  const KLEIN = run('flux-2-klein-4b');
  const SCHNELL = run('flux-1-schnell');
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
  /** What a request asked for: form data for FLUX.2, JSON for FLUX.1. */
  const fieldsOf = (init) =>
    init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : JSON.parse(init.body);
  const jsonAnswer = (status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const imageAnswer = (bytes) =>
    jsonAnswer(200, { result: { image: bytes.toString('base64') }, success: true, errors: [] });
  afterEach(() => {
    setCloudflareAiForTests(undefined);
    setSimulatedAiBehaviourForTests(undefined);
  });

  it('is used when set up: square only, free, and offered without a Gemini key', async () => {
    setCloudflareAiForTests(CF);
    const status = await as(team.editor.token).get(wsUrl('/ai/status'));
    expect(status.body.images).toEqual({
      available: true,
      provider: 'CLOUDFLARE',
      free: true,
      aspectRatios: ['1:1'],
    });
    const res = await create(team.editor.token, { description: 'A cake', aspectRatio: '1:1' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ provider: 'CLOUDFLARE', free: true, simulated: true });
    expect(res.body.media).toMatchObject({
      status: 'READY',
      width: 320,
      height: 320,
      aiGenerated: { provider: 'CLOUDFLARE', simulated: true },
    });
    const portrait = await create(team.editor.token, { description: 'A cake', aspectRatio: '4:5' });
    expect(portrait.status).toBe(422);
  });

  it('asks FLUX.2 [klein] with form data first, and FLUX.1 [schnell] when set to it (LIVE, test-only transport)', async () => {
    let sent;
    setCloudflareAiForTests(CF);
    setAiSettingsForTests({ mode: 'LIVE' });
    setAiTransportForTests(async (url, init) => {
      sent = { url, init, fields: fieldsOf(init) };
      return imageAnswer(jpeg);
    });
    const image = await cloudflareImage({ prompt: 'A cake' });
    expect(sent.url).toBe(KLEIN);
    expect(sent.init.method).toBe('POST');
    expect(sent.init.headers.authorization).toBe(`Bearer ${CF.token}`);
    // fetch writes the multipart content type with its boundary itself.
    expect(sent.init.headers['content-type']).toBeUndefined();
    expect(sent.init.body).toBeInstanceOf(FormData);
    expect(sent.fields).toEqual({ prompt: 'A cake', width: '1024', height: '1024' });
    expect(image.model).toBe('@cf/black-forest-labs/flux-2-klein-4b');
    expect(Buffer.compare(image.bytes, jpeg)).toBe(0);

    setCloudflareAiForTests(CF_FLUX_1);
    const older = await cloudflareImage({ prompt: 'A cake' });
    expect(sent.url).toBe(SCHNELL);
    expect(sent.init.headers['content-type']).toBe('application/json');
    expect(sent.fields).toEqual({ prompt: 'A cake', steps: 4 });
    expect(older.model).toBe('@cf/black-forest-labs/flux-1-schnell');
  });

  it('makes the image with FLUX.1 when Cloudflare refuses FLUX.2 or answers with another picture type', async () => {
    setCloudflareAiForTests(CF);
    setAiSettingsForTests({ mode: 'LIVE' });
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from('WEBPVP8 '),
    ]);
    for (const klein of [
      () => jsonAnswer(400, { success: false, errors: [{ code: 5006, message: 'Unknown field' }] }),
      () =>
        jsonAnswer(500, { success: false, errors: [{ code: 3043, message: 'Internal error' }] }),
      () => jsonAnswer(200, { result: {}, success: true }),
      () => imageAnswer(webp),
    ]) {
      const urls = [];
      setAiTransportForTests(async (url) => {
        urls.push(url);
        return url === KLEIN ? klein() : imageAnswer(jpeg);
      });
      const image = await cloudflareImage({ prompt: 'A cake' });
      expect(urls).toEqual([KLEIN, SCHNELL]);
      expect(image.model).toBe('@cf/black-forest-labs/flux-1-schnell');
      expect(Buffer.compare(image.bytes, jpeg)).toBe(0);
    }
  });

  it('explains a refused token and a used-up daily allowance, without the token', async () => {
    setCloudflareAiForTests(CF);
    setAiSettingsForTests({ mode: 'LIVE' });
    let urls;
    const answer = (status, errors) => {
      urls = [];
      setAiTransportForTests(async (url) => {
        urls.push(url);
        return jsonAnswer(status, { success: false, errors });
      });
    };
    // Neither is tried again with FLUX.1: it would be refused the same way.
    answer(401, [{ code: 10000, message: 'Authentication error' }]);
    const auth = await cloudflareImage({ prompt: 'A cake' }).catch((err) => err);
    expect(auth.status).toBe(502);
    expect(auth.message).toMatch(/refused the token \(401\)/);
    expect(JSON.stringify(auth)).not.toContain(CF.token);
    expect(urls).toEqual([KLEIN]);

    answer(429, [{ code: 3036, message: 'daily free allocation exceeded' }]);
    const used = await cloudflareImage({ prompt: 'A cake' }).catch((err) => err);
    expect(used.details).toMatchObject({ kind: 'RATE_LIMITED', provider: 'CLOUDFLARE' });
    expect(urls).toEqual([KLEIN]);

    // Refused by both: the reason FLUX.1 gave is shown.
    answer(400, [{ code: 5006, message: 'prompt too long' }]);
    const bad = await cloudflareImage({ prompt: 'A cake' }).catch((err) => err);
    expect(bad.message).toBe('Cloudflare could not create the image: prompt too long.');
    expect(urls).toEqual([KLEIN, SCHNELL]);
  });

  it('asks FLUX.1 again without the seed when Cloudflare refuses it, and accepts a plain picture answer', async () => {
    setCloudflareAiForTests(CF_FLUX_1);
    setAiSettingsForTests({ mode: 'LIVE' });
    const bodies = [];
    setAiTransportForTests(async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if ('seed' in body) {
        return new Response(
          JSON.stringify({
            success: false,
            errors: [{ code: 5006, message: 'Unknown property seed' }],
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    });
    const image = await cloudflareImage({ prompt: 'A cake', seed: 1234 });
    expect(bodies).toEqual([
      { prompt: 'A cake', steps: 4, seed: 1234 },
      { prompt: 'A cake', steps: 4 },
    ]);
    expect(image.mimeType).toBe('image/jpeg');
    expect(Buffer.compare(image.bytes, jpeg)).toBe(0);
  });

  it('falls back to Gemini when Cloudflare is not set up', async () => {
    setCloudflareAiForTests(null);
    const status = await as(team.editor.token).get(wsUrl('/ai/status'));
    expect(status.body.images).toMatchObject({ provider: 'GEMINI', available: false, free: false });
    await saveGemini();
    const after = await as(team.editor.token).get(wsUrl('/ai/status'));
    expect(after.body.images).toMatchObject({ provider: 'GEMINI', available: true });
    expect(after.body.images.aspectRatios).toEqual(['1:1', '4:5', '16:9', '9:16']);
  });

  it('gives every image the brand kit: signature style, colours and the same seed', async () => {
    const workspace = await Workspace.findById(ws);
    workspace.brandKit = {
      imageStyle: 'plain cream background, soft warm light',
      colors: ['#F5E6D3', '#8B4513'],
      consistentLook: true,
      seed: 4242,
    };
    await workspace.save();
    setCloudflareAiForTests(CF);
    setAiSettingsForTests({ mode: 'LIVE' });
    const sent = [];
    setAiTransportForTests(async (url, init) => {
      sent.push(fieldsOf(init));
      return imageAnswer(jpegBytes(64, 64));
    });
    expect((await create(team.editor.token, { description: 'Croissants' })).status).toBe(201);
    expect((await create(team.editor.token, { description: 'A cake' })).status).toBe(201);
    expect(sent.map((body) => body.seed)).toEqual(['4242', '4242']);
    expect(sent[0].prompt).toContain(
      'Signature brand style and background, used for every image of this brand: plain cream background, soft warm light.',
    );
    expect(sent[0].prompt).toContain(
      'Brand colours, use them for the background and accents: #F5E6D3, #8B4513.',
    );

    // Switched off for one image: no style, no seed.
    await create(team.editor.token, { description: 'Something else', useBrandStyle: false });
    expect(sent[2].seed).toBeUndefined();
    expect(sent[2].prompt).not.toContain('Signature brand style');
  });
});

describe('a detailed description written by AI before the image is made', () => {
  const CF = { accountId: 'a'.repeat(32), token: 'cf-test-token-0123456789abcdef' };
  const DETAILED =
    'A close-up professional product photo of a two-layer chocolate birthday cake on a white marble counter, soft morning light from a window on the left, warm cream and brown colours, shot from slightly above, square frame.';
  let writes;
  let images;

  /** The AI writer answers with `json`; image requests get the usual made-up picture. */
  function writerAnswers(json) {
    setSimulatedAiBehaviourForTests((request) => {
      if (request.image) {
        images.push(request.prompt);
        return undefined;
      }
      writes.push(request);
      if (json instanceof Error) throw json;
      return aiResult({
        text: JSON.stringify(json),
        usage: aiUsage({ inputTokens: 200, outputTokens: 80 }),
        finishReason: 'STOP',
        model: request.model,
        requestId: 'sim-test',
        jsonSchema: request.jsonSchema,
      });
    });
  }

  async function writerReady() {
    await saveGemini();
    await as(team.owner.token)
      .patch(wsUrl('/ai/providers/gemini'))
      .send({ defaultModel: 'sim-structured' });
  }

  beforeEach(() => {
    writes = [];
    images = [];
    setCloudflareAiForTests(CF);
  });
  afterEach(() => {
    setCloudflareAiForTests(undefined);
    setSimulatedAiBehaviourForTests(undefined);
  });

  it('writes the short idea out in detail, makes the image from it and says so', async () => {
    await writerReady();
    writerAnswers({ description: `  ${DETAILED.replace(', soft', ',\n soft')}  ` });
    const res = await create(team.editor.token, {
      description: 'birthday cake',
      caption: 'Order your birthday cake today',
      pageName: 'Acme Bakery',
    });
    expect(res.status).toBe(201);
    expect(res.body.enhancedDescription).toBe(DETAILED);
    expect(writes).toHaveLength(1);
    expect(writes[0].system).toContain('descriptions of pictures for an AI image generator');
    expect(writes[0].prompt).toContain('Idea for the picture: birthday cake');
    expect(writes[0].prompt).toContain('Business name: Acme Bakery');
    expect(writes[0].prompt).toContain(
      'The post will say (context only): Order your birthday cake',
    );
    expect(images).toHaveLength(1);
    expect(images[0]).toContain(`Description of the image: ${DETAILED}`);
    expect(images[0]).not.toContain('Description of the image: birthday cake');
    const recorded = await AIExecution.findOne({ source: 'IMAGE_PROMPT' }).lean();
    expect(recorded).toMatchObject({ provider: 'GEMINI', simulated: true });
  });

  it('uses the person’s own words when switched off, when no writer is ready or when it fails', async () => {
    // No AI writer set up in this workspace.
    writerAnswers({ description: DETAILED });
    const plain = await create(team.editor.token, { description: 'birthday cake' });
    expect(plain.status).toBe(201);
    expect(plain.body.enhancedDescription).toBeNull();
    expect(writes).toHaveLength(0);

    await writerReady();
    const off = await create(team.editor.token, { description: 'birthday cake', enhance: false });
    expect(off.body.enhancedDescription).toBeNull();
    expect(writes).toHaveLength(0);

    writerAnswers({ description: 'cake' });
    const short = await create(team.editor.token, { description: 'birthday cake' });
    expect(short.status).toBe(201);
    expect(short.body.enhancedDescription).toBeNull();

    writerAnswers(new AiProviderError({ kind: 'OVERLOADED', provider: 'GEMINI', model: 'x' }));
    const failed = await create(team.editor.token, { description: 'birthday cake' });
    expect(failed.status).toBe(201);
    expect(failed.body.enhancedDescription).toBeNull();
    expect(images.slice(-4)).toEqual(
      Array(4).fill(expect.stringContaining('Description of the image: birthday cake')),
    );
  });

  it('with "poster", asks for an advert picture with calm space for text, and writes the text', async () => {
    await writerReady();
    writerAnswers({
      description: DETAILED,
      poster: {
        headline: '  Birthday  cakes,\n made fresh #cake ',
        subline: 'Now 20% off this week',
        badge: 'MUST TRY',
        cta: 'Order your cake today',
      },
    });
    const res = await create(team.editor.token, {
      description: 'birthday cake',
      caption: 'Order your birthday cake today',
      poster: true,
    });
    expect(res.status).toBe(201);
    // The discount is in neither the caption nor the idea: it is left out.
    expect(res.body.poster).toEqual({
      headline: 'Birthday cakes, made fresh',
      subline: '',
      badge: 'MUST TRY',
      cta: 'Order your cake today',
    });
    expect(writes[0].system).toContain('The picture becomes an advert');
    expect(writes[0].system).toContain('eye-catching advertising photo');
    expect(writes[0].system).toContain('the bottom third calm and simple');
    expect(writes[0].system).toContain('"poster" is the short text printed on the picture');
    expect(writes[0].jsonSchema.required).toEqual(['description', 'poster']);
    expect(images[0]).toContain('eye-catching advertising photo');
    expect(images[0]).toContain('the bottom third calm and simple');
  });

  it('with the luxury look, keeps the top bright and calm, in warm golden-hour light', async () => {
    await writerReady();
    writerAnswers({
      description: DETAILED,
      poster: { headline: 'Your Royal Home', subline: '', badge: '', cta: 'Book a site visit' },
    });
    const res = await create(team.editor.token, {
      description: 'modern villa',
      poster: true,
      posterStyle: 'luxury',
    });
    expect(res.status).toBe(201);
    expect(res.body.poster.headline).toBe('Your Royal Home');
    expect(writes[0].system).toContain('warm golden-hour light');
    expect(writes[0].system).toContain('Keep the top third bright, calm and simple');
    expect(writes[0].system).not.toContain('bottom third calm');
    expect(images[0]).toContain('premium, elegant advertising photo');
    expect(images[0]).toContain('Keep the top third bright, calm and simple');
    expect(images[0]).not.toContain('bottom third calm');

    const odd = await create(team.editor.token, {
      description: 'modern villa',
      poster: true,
      posterStyle: 'neon',
    });
    expect(odd.status).toBe(422);
  });

  it('without "poster", or with a brand image style, keeps the usual picture', async () => {
    await writerReady();
    writerAnswers({ description: DETAILED });
    const res = await create(team.editor.token, { description: 'birthday cake' });
    expect(res.body.poster).toBeNull();
    expect(writes[0].system).not.toContain('The picture becomes an advert');
    expect(writes[0].jsonSchema.required).toEqual(['description']);
    expect(images[0]).not.toContain('advertising photo');
    expect(images[0]).not.toContain('bottom third');

    // The brand's own image style wins over the advert look; the space for text stays.
    const workspace = await Workspace.findById(ws);
    workspace.brandKit = { imageStyle: 'Soft pastel watercolour' };
    await workspace.save();
    writerAnswers({ description: DETAILED, poster: { headline: '' } });
    const styled = await create(team.editor.token, { description: 'birthday cake', poster: true });
    expect(styled.status).toBe(201);
    expect(styled.body.poster).toBeNull();
    expect(images[1]).not.toContain('advertising photo');
    expect(images[1]).toContain('the bottom third calm and simple');

    // No writer answer at all: no text from the server (the website uses the caption).
    writerAnswers(new AiProviderError({ kind: 'OVERLOADED', provider: 'GEMINI', model: 'x' }));
    const failed = await create(team.editor.token, { description: 'birthday cake', poster: true });
    expect(failed.status).toBe(201);
    expect(failed.body.poster).toBeNull();
  });

  it('spends no AI call on an image that is refused', async () => {
    await writerReady();
    writerAnswers({ description: DETAILED });
    const portrait = await create(team.editor.token, { description: 'cake', aspectRatio: '4:5' });
    expect(portrait.status).toBe(422);
    expect(writes).toHaveLength(0);
  });
});

describe('the model that made a free image', () => {
  const CF = { accountId: 'a'.repeat(32), token: 'cf-test-token-0123456789abcdef' };
  afterEach(() => setCloudflareAiForTests(undefined));

  it('is saved with the image: FLUX.2, or FLUX.1 when Cloudflare refused FLUX.2', async () => {
    setCloudflareAiForTests(CF);
    setAiSettingsForTests({ mode: 'LIVE', imagesPerDay: 30 });
    let refuseKlein = false;
    setAiTransportForTests(async (url) => {
      if (refuseKlein && url.endsWith('flux-2-klein-4b')) {
        return new Response(JSON.stringify({ success: false, errors: [] }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ result: { image: jpegBytes(64, 64).toString('base64') }, success: true }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const klein = await create(team.editor.token, { description: 'A cake' });
    expect(klein.status).toBe(201);
    expect(klein.body.model).toBe('@cf/black-forest-labs/flux-2-klein-4b');
    const saved = await MediaAsset.findById(klein.body.media.id).lean();
    expect(saved.aiGenerated).toMatchObject({
      provider: 'CLOUDFLARE',
      model: '@cf/black-forest-labs/flux-2-klein-4b',
      simulated: false,
    });
    refuseKlein = true;
    const schnell = await create(team.editor.token, { description: 'A cake' });
    expect(schnell.status).toBe(201);
    expect(schnell.body.model).toBe('@cf/black-forest-labs/flux-1-schnell');
  });
});
