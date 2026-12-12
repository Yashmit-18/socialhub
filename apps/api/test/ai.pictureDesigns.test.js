import { ACTIVITY_ACTIONS, AI_ERROR_KINDS } from '@socialhub/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiProviderError } from '../src/integrations/ai/aiError.js';
import { aiGenerateImage } from '../src/integrations/ai/index.js';
import { setAiTransportForTests } from '../src/integrations/ai/http.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { setSimulatedAiBehaviourForTests } from '../src/integrations/ai/simulated.js';
import {
  ActivityLog,
  AIExecution,
  AIProviderConfig,
  AutomationUsage,
  MediaAsset,
  Workspace,
} from '../src/models/index.js';
import { UNREFERENCED_MEDIA_TTL_MS, cleanupMedia } from '../src/modules/media/media.service.js';
import { activeStorage } from './mediaFixtures.js';
import { AI_TEST_KEYS } from './fakeAi.js';
import { DEFAULT_PASSWORD, as, seedTeam } from './helpers.js';
import { gifBytes, jpegBytes, mp4Bytes, pngBytes, uploadMedia } from './mediaFixtures.js';

/**
 * Brand kit › Picture designs and ChatGPT pictures (docs/AI_PROVIDERS.md, "ChatGPT pictures and
 * picture designs"). The routes run in SIMULATED mode (nobody contacted); OpenAI's own request is
 * checked in LIVE mode against a TEST-ONLY transport. No real provider is contacted.
 */
const wsUrl = (suffix) => `/api/v1/workspaces/${ws}${suffix}`;
let team;
let ws;

const getDesigns = (token) => as(token).get(wsUrl('/ai/picture-designs'));
const putDesigns = (token, body) => as(token).put(wsUrl('/ai/picture-designs')).send(body);
const create = (token, body) => as(token).post(wsUrl('/ai/assist/image')).send(body);

async function saveOpenAi() {
  const saved = await as(team.owner.token).put(wsUrl('/ai/providers/openai')).send({
    apiKey: AI_TEST_KEYS.OPENAI,
    password: DEFAULT_PASSWORD,
    acknowledgeDataSharing: true,
  });
  expect(saved.status).toBe(200);
}

/** Two design pictures in the library (a JPEG and a PNG), as the API describes them. */
async function twoDesigns() {
  const jpeg = await uploadMedia(team.owner.token, ws, { fileName: 'poster.jpg' });
  const png = await uploadMedia(team.owner.token, ws, {
    bytes: pngBytes(),
    fileName: 'flyer.png',
    mimeType: 'image/png',
  });
  return [jpeg, png];
}

/** A JSON answer from the test transport. */
const answer = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'req_img_1', ...headers },
  });

const pictureAnswer = (extra = {}) =>
  answer(200, {
    created: 1765500000,
    model: 'gpt-image-2.6-sunburst',
    output_format: 'jpeg',
    data: [{ b64_json: jpegBytes(64, 80).toString('base64') }],
    usage: {
      input_tokens: 2400,
      input_tokens_details: { image_tokens: 2300, text_tokens: 100 },
      output_tokens: 1500,
      total_tokens: 3900,
    },
    ...extra,
  });

beforeAll(async () => {
  await Promise.all([AIProviderConfig, AIExecution, AutomationUsage].map((M) => M.init()));
});
beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  setAiSettingsForTests({ mode: 'SIMULATED', imagesPerDay: 30 });
});
afterEach(() => {
  setAiSettingsForTests(undefined);
  setAiTransportForTests();
  setSimulatedAiBehaviourForTests();
});

describe('picture designs on the Brand kit page', () => {
  it('starts with the server’s own picture service and no designs', async () => {
    const res = await getDesigns(team.editor.token);
    expect(res.status).toBe(200);
    expect(res.body.pictureDesigns).toEqual({
      maker: 'SERVER',
      quality: 'medium',
      note: '',
      designs: [],
      openaiReady: false,
      // No Cloudflare token on the test server: its own service is Gemini.
      serverService: 'GEMINI',
    });
    expect((await getDesigns(team.viewer.token)).status).toBe(403);
  });

  it('chooses ChatGPT pictures only with an OpenAI key, and only owners and admins change it', async () => {
    const body = { maker: 'OPENAI', quality: 'medium', designs: [], note: '' };
    expect((await putDesigns(team.editor.token, body)).status).toBe(403);
    const noKey = await putDesigns(team.owner.token, body);
    expect(noKey.status).toBe(409);
    expect(noKey.body.error.details.reason).toBe('NO_IMAGE_PROVIDER');

    await saveOpenAi();
    const saved = await putDesigns(team.admin.token, body);
    expect(saved.status).toBe(200);
    expect(saved.body.pictureDesigns).toMatchObject({ maker: 'OPENAI', openaiReady: true });
  });

  it('saves design pictures in order, keeps them in the library and records the change', async () => {
    await saveOpenAi();
    const [jpeg, png] = await twoDesigns();
    const res = await putDesigns(team.owner.token, {
      maker: 'OPENAI',
      quality: 'high',
      designs: [png.id, jpeg.id],
      note: '  Navy band at the bottom, gold frame  ',
    });
    expect(res.status).toBe(200);
    expect(res.body.pictureDesigns).toMatchObject({
      maker: 'OPENAI',
      quality: 'high',
      note: 'Navy band at the bottom, gold frame',
      openaiReady: true,
    });
    expect(res.body.pictureDesigns.designs.map((d) => d.id)).toEqual([png.id, jpeg.id]);
    expect(res.body.pictureDesigns.designs[0].url).toBeTruthy();

    const kept = await MediaAsset.find({ _id: { $in: [png.id, jpeg.id] } }).lean();
    expect(kept.every((asset) => asset.savedAt instanceof Date)).toBe(true);
    const activity = await ActivityLog.findOne({
      action: ACTIVITY_ACTIONS.WORKSPACE_UPDATED,
    }).lean();
    expect(activity.metadata.after.pictureDesigns).toMatchObject({
      maker: 'OPENAI',
      designs: [png.id, jpeg.id],
    });
    expect(activity.metadata.before.pictureDesigns).toMatchObject({ maker: 'SERVER' });

    // Saving the same again changes nothing and records nothing.
    await putDesigns(team.owner.token, {
      maker: 'OPENAI',
      quality: 'high',
      designs: [png.id, jpeg.id],
      note: 'Navy band at the bottom, gold frame',
    });
    expect(await ActivityLog.countDocuments({ action: ACTIVITY_ACTIONS.WORKSPACE_UPDATED })).toBe(
      1,
    );
  });

  it('refuses files that cannot be designs', async () => {
    const gif = await uploadMedia(team.owner.token, ws, {
      bytes: gifBytes(),
      fileName: 'moving.gif',
      mimeType: 'image/gif',
    });
    const video = await uploadMedia(team.owner.token, ws, {
      bytes: mp4Bytes(),
      fileName: 'shop.mp4',
      mimeType: 'video/mp4',
      kind: 'VIDEO',
    });
    const other = await seedTeam();
    const elsewhere = await uploadMedia(other.owner.token, other.workspace.id);
    const save = (designs) =>
      putDesigns(team.owner.token, { maker: 'SERVER', quality: 'medium', designs, note: '' });

    for (const [designs, message] of [
      [[gif.id], 'Use JPEG or PNG pictures as designs.'],
      [[video.id], 'Use JPEG or PNG pictures as designs.'],
      [[elsewhere.id], 'One of these pictures is no longer in your media library.'],
    ]) {
      const res = await save(designs);
      expect(res.status).toBe(422);
      expect(res.body.error.details.fields.designs).toBe(message);
    }
    const [jpeg] = await twoDesigns();
    expect((await save([jpeg.id, jpeg.id])).status).toBe(422);
    expect((await save(Array.from({ length: 5 }, () => jpeg.id))).status).toBe(422);
    const big = await save([jpeg.id]);
    expect(big.status).toBe(200);
    await MediaAsset.updateOne({ _id: jpeg.id }, { $set: { sizeBytes: 11 * 1024 * 1024 } });
    expect((await save([jpeg.id])).body.error.details.fields.designs).toBe(
      'Use pictures under 10 MB as designs.',
    );
  });

  it('keeps design pictures: they cannot be deleted, and the clean-up leaves them', async () => {
    const [jpeg] = await twoDesigns();
    await putDesigns(team.owner.token, {
      maker: 'SERVER',
      quality: 'medium',
      designs: [jpeg.id],
      note: '',
    });
    const deleted = await as(team.owner.token).delete(wsUrl(`/media/${jpeg.id}`));
    expect(deleted.status).toBe(409);
    expect(deleted.body.error.message).toMatch(/picture designs/);

    // Not kept any more, and old: the clean-up still leaves it while it is a design.
    await as(team.owner.token)
      .put(wsUrl(`/media/${jpeg.id}/saved`))
      .send({ saved: false });
    await cleanupMedia({ now: new Date(Date.now() + UNREFERENCED_MEDIA_TTL_MS + 60_000) });
    expect(await MediaAsset.exists({ _id: jpeg.id })).toBeTruthy();

    await putDesigns(team.owner.token, { maker: 'SERVER', quality: 'medium', designs: [] });
    expect((await as(team.owner.token).delete(wsUrl(`/media/${jpeg.id}`))).status).toBe(204);
  });
});

describe('ChatGPT pictures', () => {
  async function chooseChatGpt(designs = []) {
    await saveOpenAi();
    const res = await putDesigns(team.owner.token, {
      maker: 'OPENAI',
      quality: 'high',
      designs,
      note: 'Gold frame and a navy band',
    });
    expect(res.status).toBe(200);
  }

  it('is offered in every shape, with the number of designs', async () => {
    const [jpeg, png] = await twoDesigns();
    await chooseChatGpt([jpeg.id, png.id]);
    const status = await as(team.editor.token).get(wsUrl('/ai/status'));
    expect(status.body.images).toEqual({
      available: true,
      provider: 'OPENAI',
      free: false,
      aspectRatios: ['1:1', '4:5', '16:9', '9:16'],
      designs: 2,
      quality: 'high',
    });

    await AIProviderConfig.updateOne({ workspace: ws, provider: 'OPENAI' }, { enabled: false });
    const off = await as(team.editor.token).get(wsUrl('/ai/status'));
    expect(off.body.images).toMatchObject({ available: false, provider: 'OPENAI' });
    const refused = await create(team.editor.token, { description: 'A villa at sunset' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/ChatGPT pictures need an OpenAI key/);
  });

  it('sends the design pictures, the quality and how to use them, and records the call', async () => {
    const [jpeg, png] = await twoDesigns();
    await chooseChatGpt([jpeg.id, png.id]);
    let request;
    setSimulatedAiBehaviourForTests(async (req) => {
      if (req.image) request = req;
    });
    const res = await create(team.editor.token, {
      description: 'A villa garden at golden hour',
      aspectRatio: '4:5',
      enhance: false,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      provider: 'OPENAI',
      model: 'gpt-image-2.6-sunburst',
      simulated: true,
      free: false,
      designsUsed: 2,
      media: { aiGenerated: { provider: 'OPENAI', simulated: true } },
    });
    expect(request).toMatchObject({
      provider: 'OPENAI',
      model: 'gpt-image-2.6-sunburst',
      aspectRatio: '4:5',
      quality: 'high',
    });
    const storage = activeStorage();
    const [first, second] = await MediaAsset.find({ _id: { $in: [jpeg.id, png.id] } }).sort({
      _id: 1,
    });
    expect(request.references.map((r) => r.mimeType)).toEqual(['image/jpeg', 'image/png']);
    expect(request.references[0].bytes.equals(await storage.read(first.storageKey, 0, 1e7))).toBe(
      true,
    );
    expect(request.references[1].bytes.length).toBe(second.sizeBytes);
    expect(request.prompt).toMatch(/^The 2 attached pictures are the brand's own designs\./);
    expect(request.prompt).toContain('do not copy any words, numbers, phone numbers');
    expect(request.prompt).toContain("in the brand owner's words: Gold frame and a navy band");
    expect(request.prompt).toContain('Description of the image: A villa garden at golden hour');

    const execution = await AIExecution.findOne({ source: 'IMAGE_CREATE' }).lean();
    expect(execution).toMatchObject({ provider: 'OPENAI', status: 'SUCCEEDED', simulated: true });
    expect(JSON.stringify(execution)).not.toContain('villa');
  });

  it('can leave the designs out for one picture, and works without designs', async () => {
    const [jpeg] = await twoDesigns();
    await chooseChatGpt([jpeg.id]);
    const requests = [];
    setSimulatedAiBehaviourForTests(async (req) => {
      if (req.image) requests.push(req);
    });
    const without = await create(team.owner.token, {
      description: 'A villa at night',
      enhance: false,
      followDesigns: false,
    });
    expect(without.status).toBe(201);
    expect(without.body.designsUsed).toBe(0);
    expect(requests[0].references).toEqual([]);
    expect(requests[0].prompt).not.toContain('attached');

    await putDesigns(team.owner.token, { maker: 'OPENAI', quality: 'low', designs: [] });
    const none = await create(team.owner.token, { description: 'A villa at noon', enhance: false });
    expect(none.body.designsUsed).toBe(0);
    expect(requests[1]).toMatchObject({ references: [], quality: 'low' });
  });
});

describe('OpenAI picture requests (TEST-ONLY transport, LIVE mode)', () => {
  const references = () => [
    { bytes: jpegBytes(40, 50), mimeType: 'image/jpeg' },
    { bytes: pngBytes(30, 30), mimeType: 'image/png' },
  ];

  it('makes a new picture from reference pictures through the edit endpoint', async () => {
    setAiSettingsForTests({ mode: 'LIVE' });
    const sent = [];
    setAiTransportForTests(async (url, init) => {
      sent.push({ url, init, body: JSON.parse(init.body) });
      return pictureAnswer();
    });
    const refs = references();
    const { result, simulated } = await aiGenerateImage({
      provider: 'OPENAI',
      apiKey: AI_TEST_KEYS.OPENAI,
      model: 'gpt-image-2.6-sunburst',
      prompt: 'A villa in the same style',
      aspectRatio: '4:5',
      references: refs,
      quality: 'medium',
    });
    expect(simulated).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://api.openai.com/v1/images/edits');
    expect(sent[0].init.headers.authorization).toBe(`Bearer ${AI_TEST_KEYS.OPENAI}`);
    expect(sent[0].body).toEqual({
      model: 'gpt-image-2.6-sunburst',
      prompt: 'A villa in the same style',
      n: 1,
      size: '1024x1280',
      quality: 'medium',
      output_format: 'jpeg',
      output_compression: 90,
      images: [
        { image_url: `data:image/jpeg;base64,${refs[0].bytes.toString('base64')}` },
        { image_url: `data:image/png;base64,${refs[1].bytes.toString('base64')}` },
      ],
    });
    expect(result.bytes.equals(jpegBytes(64, 80))).toBe(true);
    expect(result).toMatchObject({
      mimeType: 'image/jpeg',
      model: 'gpt-image-2.6-sunburst',
      requestId: 'req_img_1',
      usage: { inputTokens: 2400, outputTokens: 1500 },
    });
  });

  it('uses the plain endpoint without references, and a standard size when one is refused', async () => {
    setAiSettingsForTests({ mode: 'LIVE' });
    const sent = [];
    setAiTransportForTests(async (url, init) => {
      const body = JSON.parse(init.body);
      sent.push({ url, body });
      return body.size === '1536x864'
        ? answer(400, {
            error: {
              message: 'Invalid size for this model.',
              type: 'invalid_request_error',
              param: 'size',
              code: null,
            },
          })
        : pictureAnswer();
    });
    await aiGenerateImage({
      provider: 'OPENAI',
      apiKey: AI_TEST_KEYS.OPENAI,
      model: 'gpt-image-2.6-flare',
      prompt: 'A wide banner of a villa',
      aspectRatio: '16:9',
    });
    expect(sent.map((s) => [s.url, s.body.size])).toEqual([
      ['https://api.openai.com/v1/images/generations', '1536x864'],
      ['https://api.openai.com/v1/images/generations', '1536x1024'],
    ]);
    expect(sent[0].body).not.toHaveProperty('images');
    expect(sent[0].body).not.toHaveProperty('quality');
    expect(sent[0].body).not.toHaveProperty('response_format');
  });

  it('reads a refused picture as blocked content, and never sends references to Gemini', async () => {
    setAiSettingsForTests({ mode: 'LIVE' });
    setAiTransportForTests(async () =>
      answer(400, {
        error: {
          message: 'Your request was rejected by the safety system.',
          type: 'image_generation_user_error',
          code: 'moderation_blocked',
        },
      }),
    );
    const blocked = await aiGenerateImage({
      provider: 'OPENAI',
      apiKey: AI_TEST_KEYS.OPENAI,
      model: 'gpt-image-2.6-sunburst',
      prompt: 'Something refused',
      aspectRatio: '1:1',
    }).catch((err) => err);
    expect(blocked).toBeInstanceOf(AiProviderError);
    expect(blocked.kind).toBe(AI_ERROR_KINDS.CONTENT_BLOCKED);

    const toGemini = await aiGenerateImage({
      provider: 'GEMINI',
      apiKey: AI_TEST_KEYS.GEMINI,
      model: 'gemini-3.1-flash-lite-image',
      prompt: 'A villa',
      aspectRatio: '1:1',
      references: references(),
    }).catch((err) => err);
    expect(toGemini).toMatchObject({ kind: AI_ERROR_KINDS.INVALID_REQUEST, preflight: true });
  });

  it('creates and keeps a ChatGPT picture end to end, with an estimated cost', async () => {
    const [jpeg] = await twoDesigns();
    await saveOpenAi();
    await putDesigns(team.owner.token, {
      maker: 'OPENAI',
      quality: 'medium',
      designs: [jpeg.id],
    });
    setAiSettingsForTests({ mode: 'LIVE', imagesPerDay: 30 });
    const sent = [];
    setAiTransportForTests(async (url, init) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return pictureAnswer();
    });
    const res = await create(team.editor.token, {
      description: 'A villa garden',
      aspectRatio: '1:1',
      enhance: false,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      provider: 'OPENAI',
      model: 'gpt-image-2.6-sunburst',
      simulated: false,
      designsUsed: 1,
      media: { mimeType: 'image/jpeg', width: 64, height: 80 },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://api.openai.com/v1/images/edits');
    expect(sent[0].body.images).toHaveLength(1);
    expect(sent[0].body.size).toBe('1024x1024');

    const execution = await AIExecution.findOne({ source: 'IMAGE_CREATE' }).lean();
    // 2,400 input tokens at $8 and 1,500 output tokens at $30 per million: $0.0642.
    expect(execution).toMatchObject({ provider: 'OPENAI', simulated: false, status: 'SUCCEEDED' });
    expect(execution.estimatedCostMicros).toBe(64_200);
    expect(JSON.stringify(execution)).not.toContain(AI_TEST_KEYS.OPENAI);
    expect(await Workspace.exists({ _id: ws, 'pictureDesigns.maker': 'OPENAI' })).toBeTruthy();
  });
});
