import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import {
  ActivityLog,
  AIExecution,
  AIProviderConfig,
  AutomationUsage,
} from '../src/models/index.js';
import { AI_TEST_KEYS, FakeAi } from './fakeAi.js';
import { DEFAULT_PASSWORD, api, as, createWorkspace, registerUser, seedTeam } from './helpers.js';

/**
 * The AI providers API (docs/AI_PROVIDERS.md) through real requests: SIMULATED mode with the
 * built-in fake provider, and LIVE mode against the TEST-ONLY FakeAi transport. No real AI
 * provider is contacted.
 */
const url = (ws, suffix = '') => `/api/v1/workspaces/${ws}/ai${suffix}`;
const KEY = AI_TEST_KEYS.ANTHROPIC;

let team;
let ws;

const save = (token, body = {}, provider = 'anthropic') =>
  as(token)
    .put(url(ws, `/providers/${provider}`))
    .send({ apiKey: KEY, password: DEFAULT_PASSWORD, acknowledgeDataSharing: true, ...body });
const get = (token, suffix) => as(token).get(url(ws, suffix));

beforeAll(async () => {
  await Promise.all([AIProviderConfig, AIExecution, AutomationUsage].map((M) => M.init()));
});

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  setAiSettingsForTests({ mode: 'SIMULATED' });
});

afterEach(() => {
  setAiSettingsForTests(undefined);
});

describe('status and switching off', () => {
  it('answers every member; only members who may use AI see the providers', async () => {
    const owner = (await get(team.owner.token, '/status')).body;
    expect(owner).toMatchObject({ mode: 'SIMULATED', enabled: true, simulated: true });
    expect(owner.providers.map((p) => p.slug)).toEqual(['anthropic', 'openai', 'gemini']);
    expect((await get(team.editor.token, '/status')).body.providers).toHaveLength(3);
    expect((await get(team.viewer.token, '/status')).body.providers).toBeNull();
    expect((await api().get(url(ws, '/status'))).status).toBe(401);
  });

  it('refuses everything that needs AI while it is off, but still lets a key be removed', async () => {
    await save(team.owner.token);
    setAiSettingsForTests({ mode: 'DISABLED' });
    const status = (await get(team.owner.token, '/status')).body;
    expect(status).toMatchObject({ mode: 'DISABLED', enabled: false, reason: 'AI_DISABLED' });
    for (const res of [
      await get(team.owner.token, '/providers'),
      await save(team.owner.token),
      await as(team.owner.token).post(url(ws, '/providers/anthropic/test')).send({}),
      await get(team.owner.token, '/providers/anthropic/models'),
    ]) {
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('AI_DISABLED');
    }
    const removed = await as(team.owner.token)
      .delete(url(ws, '/providers/anthropic'))
      .send({ password: DEFAULT_PASSWORD });
    expect(removed.status).toBe(204);
    expect(await AIProviderConfig.countDocuments()).toBe(0);
  });
});

describe('saving, changing and removing a key', () => {
  it('saves a key encrypted and never answers with it', async () => {
    const res = await save(team.owner.token);
    expect(res.status).toBe(200);
    expect(res.body.provider).toMatchObject({
      provider: 'ANTHROPIC',
      configured: true,
      keyLast4: KEY.slice(-4),
      enabled: true,
      status: 'UNTESTED',
      keySetBy: { name: 'Olivia Owner' },
      consent: { version: 1, current: true, acceptedBy: { name: 'Olivia Owner' } },
    });
    const list = await get(team.owner.token, '/providers');
    const status = await get(team.owner.token, '/status');
    for (const body of [res.body, list.body, status.body]) {
      expect(JSON.stringify(body)).not.toContain('SECRET');
    }
    const stored = await AIProviderConfig.findOne().select('+apiKey').lean();
    expect(JSON.stringify(stored)).not.toContain('SECRET');
    expect(stored.apiKey.keyVersion).toBe(2);
    const entry = await ActivityLog.findOne({ action: 'ai_provider.key_saved' }).lean();
    expect(entry.metadata).toMatchObject({ provider: 'ANTHROPIC' });
    expect(JSON.stringify(entry)).not.toContain('SECRET');
  });

  it('needs the password and the acknowledgement, and replaces a key as a new untested one', async () => {
    const wrong = await save(team.owner.token, { password: 'not-it' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.details.fields.password).toBeDefined();
    const keyIsPassword = await save(team.owner.token, {
      apiKey: DEFAULT_PASSWORD.repeat(3),
      password: DEFAULT_PASSWORD.repeat(3),
    });
    expect(keyIsPassword.status).toBe(422);
    expect(keyIsPassword.body.error.details.fields.apiKey).toMatch(/password/);
    const noAck = await save(team.owner.token, { acknowledgeDataSharing: false });
    expect(noAck.status).toBe(422);
    expect(await AIProviderConfig.countDocuments()).toBe(0);

    await save(team.owner.token);
    await as(team.owner.token)
      .patch(url(ws, '/providers/anthropic'))
      .send({ defaultModel: 'sim-a' });
    await as(team.owner.token).post(url(ws, '/providers/anthropic/test')).send({});
    const replaced = await save(team.admin.token, { apiKey: AI_TEST_KEYS.OPENAI });
    expect(replaced.body.provider).toMatchObject({
      keyLast4: AI_TEST_KEYS.OPENAI.slice(-4),
      status: 'UNTESTED',
      lastTest: null,
      defaultModel: 'sim-a',
      keySetBy: { name: 'Adam Admin' },
    });
    expect(await AIProviderConfig.countDocuments()).toBe(1);
    expect(await ActivityLog.countDocuments({ action: 'ai_provider.key_replaced' })).toBe(1);
  });

  it('changes the default model and the switch, with an activity entry for each', async () => {
    await save(team.owner.token);
    const res = await as(team.owner.token)
      .patch(url(ws, '/providers/anthropic'))
      .send({ defaultModel: 'claude-x', enabled: false });
    expect(res.body.provider).toMatchObject({ defaultModel: 'claude-x', enabled: false });
    const cleared = await as(team.owner.token)
      .patch(url(ws, '/providers/anthropic'))
      .send({ defaultModel: null });
    expect(cleared.body.provider.defaultModel).toBeNull();
    const actions = (await ActivityLog.find({ action: /^ai_provider\./ }).lean()).map(
      (e) => e.action,
    );
    expect(actions.filter((a) => a === 'ai_provider.default_model_changed')).toHaveLength(2);
    expect(actions).toContain('ai_provider.enabled_changed');
    // A key can never arrive through this route.
    const sneaky = await as(team.owner.token)
      .patch(url(ws, '/providers/anthropic'))
      .send({ apiKey: KEY });
    expect(sneaky.status).toBe(422);
    const none = await as(team.owner.token)
      .patch(url(ws, '/providers/openai'))
      .send({ enabled: true });
    expect(none.status).toBe(404);
    expect(none.body.error.code).toBe('AI_PROVIDER_NOT_CONFIGURED');
  });

  it('removes a key with the password', async () => {
    await save(team.owner.token);
    const wrong = await as(team.owner.token)
      .delete(url(ws, '/providers/anthropic'))
      .send({ password: 'nope' });
    expect(wrong.status).toBe(422);
    const res = await as(team.owner.token)
      .delete(url(ws, '/providers/anthropic'))
      .send({ password: DEFAULT_PASSWORD });
    expect(res.status).toBe(204);
    expect(await AIProviderConfig.countDocuments()).toBe(0);
    expect(await ActivityLog.countDocuments({ action: 'ai_provider.key_removed' })).toBe(1);
  });

  it('lets only owners and admins manage keys, and keeps workspaces apart', async () => {
    expect((await save(team.editor.token)).status).toBe(403);
    expect((await save(team.viewer.token)).status).toBe(403);
    expect((await get(team.editor.token, '/providers')).status).toBe(403);
    expect((await get(team.editor.token, '/usage')).status).toBe(403);
    await save(team.owner.token);
    const stranger = await registerUser({ name: 'Stranger' });
    const other = (await createWorkspace(stranger.token, { name: 'Other' })).workspace.id;
    const theirs = await as(stranger.token).get(url(other, '/providers'));
    expect(theirs.body.items.every((p) => p.configured === false)).toBe(true);
    expect((await as(stranger.token).get(url(ws, '/status'))).status).toBe(404);
    expect((await as(team.owner.token).put(url(ws, '/providers/nope')).send({})).status).toBe(422);
  });
});

describe('connection test, models and usage (simulated)', () => {
  it('runs a simulated test, records the call and counts it apart from real usage', async () => {
    await save(team.owner.token);
    const noModel = await as(team.owner.token).post(url(ws, '/providers/anthropic/test')).send({});
    expect(noModel.status).toBe(422);
    expect(noModel.body.error.details.fields.model).toBeDefined();

    const models = await get(team.editor.token, '/providers/anthropic/models');
    expect(models.status).toBe(200);
    expect(models.body).toMatchObject({ provider: 'ANTHROPIC', simulated: true });
    expect(models.body.items.map((m) => m.id)).toContain('sim-standard');
    const model = 'sim-standard';
    expect(models.body.items.every((m) => m.priced === false)).toBe(true);

    const res = await as(team.owner.token)
      .post(url(ws, '/providers/anthropic/test'))
      .send({ model });
    expect(res.status).toBe(200);
    expect(res.body.test).toMatchObject({
      ok: true,
      stage: 'GENERATION',
      simulated: true,
      model,
      modelsListed: true,
    });
    expect(res.body.provider).toMatchObject({
      status: 'VALID',
      lastTest: { ok: true, simulated: true },
    });
    expect(await AIExecution.countDocuments({ simulated: true, source: 'CONNECTION_TEST' })).toBe(
      1,
    );

    const usage = (await get(team.owner.token, '/usage')).body;
    expect(usage).toMatchObject({ periodTimeZone: 'UTC', currency: 'USD', costIsEstimate: true });
    expect(usage.simulated).toMatchObject({
      executions: 1,
      succeeded: 1,
      estimatedCostMicros: null,
    });
    expect(usage.live).toMatchObject({ executions: 0, estimatedCostMicros: 0, byProvider: [] });
    const history = (await get(team.owner.token, '/executions')).body;
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({
      provider: 'ANTHROPIC',
      status: 'SUCCEEDED',
      simulated: true,
    });
    expect(JSON.stringify(history)).not.toMatch(/SECRET|connection test from SocialHub/);

    // A simulated result is not shown as a real one once the server reads real keys.
    setAiSettingsForTests({ mode: 'LIVE' });
    const live = (await get(team.owner.token, '/providers')).body.items[0];
    expect(live).toMatchObject({ status: 'UNTESTED', lastTest: null });
  });

  it('reports a rejected key as a failed test, not as an error of the request', async () => {
    await save(team.owner.token);
    const res = await as(team.owner.token)
      .post(url(ws, '/providers/anthropic/test'))
      .send({ model: 'sim-fail-auth' });
    expect(res.status).toBe(200);
    expect(res.body.test).toMatchObject({ ok: false, stage: 'GENERATION', kind: 'AUTH' });
    expect(res.body.provider.status).toBe('INVALID');
    expect((await get(team.owner.token, '/usage')).body.simulated).toMatchObject({ failed: 1 });
  });
});

describe('live mode (fake providers, test-only transport)', () => {
  let fake;
  beforeEach(() => {
    setAiSettingsForTests({ mode: 'LIVE' });
    fake = new FakeAi().install();
  });
  afterEach(() => fake.uninstall());

  it('tests with the saved key, prices the call, and sends the key only to the provider', async () => {
    await save(team.owner.token);
    await as(team.owner.token)
      .patch(url(ws, '/providers/anthropic'))
      .send({ defaultModel: 'test-model-a' });
    const res = await as(team.owner.token).post(url(ws, '/providers/anthropic/test')).send({});
    expect(res.status).toBe(200);
    expect(res.body.test).toMatchObject({ ok: true, simulated: false, model: 'test-model-a' });
    expect([...fake.keysSeen()]).toEqual([KEY]);
    expect(fake.generateCalls('ANTHROPIC')).toHaveLength(1);
    expect(JSON.stringify(fake.generateCalls('ANTHROPIC')[0].json)).toContain('connection test');
    expect(JSON.stringify(res.body)).not.toContain('SECRET');
    const usage = (await get(team.owner.token, '/usage')).body;
    expect(usage.live.executions).toBe(1);
    expect(usage.simulated.executions).toBe(0);
  });

  it('stops at the model list when the provider refuses the key', async () => {
    await save(team.owner.token);
    fake.failWith('ANTHROPIC', 'AUTH', { on: 'models' });
    const res = await as(team.owner.token)
      .post(url(ws, '/providers/anthropic/test'))
      .send({ model: 'test-model-a' });
    expect(res.body.test).toMatchObject({ ok: false, stage: 'MODELS', kind: 'AUTH' });
    expect(res.body.provider.status).toBe('INVALID');
    expect(fake.generateCalls('ANTHROPIC')).toHaveLength(0);
    // No generation was attempted, so nothing was recorded or counted.
    expect(await AIExecution.countDocuments()).toBe(0);
  });

  it('answers 409 when the stored key can no longer be read', async () => {
    await save(team.owner.token);
    const config = await AIProviderConfig.findOne().select('+apiKey');
    config.apiKey.ciphertext = Buffer.from('tampered').toString('base64');
    config.markModified('apiKey');
    await config.save();
    const res = await get(team.owner.token, '/providers/anthropic/models');
    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('KEY_UNREADABLE');
    expect(fake.modelCalls('ANTHROPIC')).toHaveLength(0);
  });
});
