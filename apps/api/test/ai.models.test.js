import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AI_PROVIDERS, AI_PROVIDER_CONFIG_STATUS } from '@socialhub/shared';
import { config } from '../src/config/env.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { isDuplicateKeyError } from '../src/lib/errors.js';
import { AI_EXECUTION_RETENTION_SECONDS } from '../src/models/AIExecution.js';
import {
  AIExecution,
  AIProviderConfig,
  AutomationUsage,
  SocialConnection,
  Workspace,
} from '../src/models/index.js';
import { DEFAULT_PASSWORD, as, createWorkspace, registerUser } from './helpers.js';

/**
 * The three AI collections (docs/AI_PROVIDERS.md): a workspace's saved provider key
 * (AIProviderConfig), the record of each AI call (AIExecution) and the monthly usage totals
 * (AutomationUsage). No AI provider is involved: these tests only write and read the database.
 */

const oid = () => new mongoose.Types.ObjectId();

/** Shaped like provider keys, and not keys: no real key belongs in a test. */
const API_KEY = 'sk-ant-test-SECRET-0123456789abcdefABCDEF';
const OTHER_KEY = 'sk-ant-test-OTHER-0123456789abcdefGHIJ';

function configFields(workspace, provider = AI_PROVIDERS.ANTHROPIC, overrides = {}) {
  const person = oid();
  const at = new Date('2026-11-30T09:00:00.000Z');
  return {
    workspace,
    provider,
    keyLast4: API_KEY.slice(-4),
    consent: { acceptedBy: person, acceptedByName: 'Olivia Owner', acceptedAt: at },
    keySetBy: person,
    keySetByName: 'Olivia Owner',
    keySetAt: at,
    ...overrides,
  };
}

/** Saves a key the way the API does: through the model, which encrypts it. */
async function saveConfig(workspace, provider = AI_PROVIDERS.ANTHROPIC, key = API_KEY) {
  const doc = new AIProviderConfig(configFields(workspace, provider));
  doc.setSecret('apiKey', key);
  await doc.save();
  return doc;
}

const withKey = (id) => AIProviderConfig.findById(id).select('+apiKey');
/** How AES-GCM refuses an envelope that was written for another place. */
const NOT_AUTHENTIC = /unable to authenticate data/;

function executionFields(workspace, overrides = {}) {
  return {
    workspace,
    provider: AI_PROVIDERS.ANTHROPIC,
    model: 'test-model-a',
    source: 'CONNECTION_TEST',
    simulated: false,
    status: 'SUCCEEDED',
    requestedBy: oid(),
    maxOutputTokens: 256,
    attempts: 1,
    latencyMs: 812,
    startedAt: new Date('2026-11-30T09:00:00.000Z'),
    ...overrides,
  };
}

const usageRow = (workspace, overrides = {}) => ({
  workspace,
  period: '2026-11',
  provider: AI_PROVIDERS.ANTHROPIC,
  simulated: false,
  ...overrides,
});

/** Index keys in their real order, e.g. "workspace:1,provider:1". */
const keyOf = (index) =>
  Object.entries(index.key)
    .map(([field, direction]) => `${field}:${direction}`)
    .join(',');
const expiring = (indexes) => indexes.filter((index) => index.expireAfterSeconds !== undefined);

describe('AIProviderConfig (a saved provider key)', () => {
  it('allows one provider config per workspace and provider', async () => {
    const [ws1, ws2] = [oid(), oid()];
    await saveConfig(ws1, AI_PROVIDERS.ANTHROPIC);
    await saveConfig(ws1, AI_PROVIDERS.OPENAI);
    await saveConfig(ws1, AI_PROVIDERS.GEMINI);
    await saveConfig(ws2, AI_PROVIDERS.ANTHROPIC);

    // A second save for the same pair is the duplicate key the API answers with a 409.
    const second = await saveConfig(ws1, AI_PROVIDERS.ANTHROPIC, OTHER_KEY).catch((err) => err);
    expect(second.message).toMatch(/duplicate key/i);
    expect(isDuplicateKeyError(second)).toBe(true);
    expect(await AIProviderConfig.countDocuments({ workspace: ws1 })).toBe(3);

    expect(AIProviderConfig.collection.name).toBe('aiproviderconfigs');
    const indexes = await AIProviderConfig.collection.indexes();
    const rule = indexes.find((index) => index.name === 'one_ai_provider_config_per_workspace');
    expect(rule).toMatchObject({ unique: true });
    expect(keyOf(rule)).toBe('workspace:1,provider:1');

    const saved = await AIProviderConfig.findOne({ workspace: ws2 });
    expect(saved).toMatchObject({
      enabled: true,
      defaultModel: null,
      status: AI_PROVIDER_CONFIG_STATUS.UNTESTED,
      keyLast4: 'CDEF',
    });
    expect(saved.lastTest).toBeUndefined();
    expect(saved.createdAt).toBeInstanceOf(Date);
    expect(saved.updatedAt).toBeInstanceOf(Date);

    // A test result is recorded on the config and cleared again when the key is replaced.
    // Neither touches the stored key, which this document was loaded without.
    const stored = () => AIProviderConfig.collection.findOne({ _id: saved._id });
    const { apiKey } = await stored();
    saved.status = AI_PROVIDER_CONFIG_STATUS.VALID;
    saved.lastTest = {
      at: new Date('2026-11-30T09:05:00.000Z'),
      ok: true,
      simulated: false,
      stage: 'GENERATION',
      model: 'test-model-a',
      kind: null,
      message: null,
      latencyMs: 812,
      execution: oid(),
    };
    await saved.save();
    expect(await stored()).toMatchObject({
      status: 'VALID',
      lastTest: { ok: true, stage: 'GENERATION', model: 'test-model-a', kind: null },
      apiKey,
    });
    expect((await AIProviderConfig.findById(saved._id)).lastTest.model).toBe('test-model-a');
    saved.status = AI_PROVIDER_CONFIG_STATUS.UNTESTED;
    saved.lastTest = undefined;
    await saved.save();
    expect(await stored()).not.toHaveProperty('lastTest');
    expect(await stored()).toMatchObject({ status: 'UNTESTED', apiKey });

    // Only the three known providers, and never without the record of who agreed to what.
    const validation = (overrides, provider = AI_PROVIDERS.OPENAI) =>
      new AIProviderConfig(configFields(oid(), provider, overrides)).validate();
    await expect(validation({})).resolves.toBeUndefined();
    await expect(validation({}, 'MISTRAL')).rejects.toThrow(/provider/);
    await expect(validation({}, 'anthropic')).rejects.toThrow(/provider/);
    await expect(validation({ consent: undefined })).rejects.toThrow(/consent/);
    await expect(validation({ consent: { acceptedAt: new Date() } })).rejects.toThrow(/acceptedBy/);
    await expect(validation({ keySetBy: undefined })).rejects.toThrow(/keySetBy/);
    await expect(validation({ keySetAt: undefined })).rejects.toThrow(/keySetAt/);
    await expect(validation({ keyLast4: undefined })).rejects.toThrow(/keyLast4/);
    await expect(validation({ keyLast4: 'BCDEF' })).rejects.toThrow(/keyLast4/);
    await expect(validation({ status: 'BROKEN' })).rejects.toThrow(/status/);
    await expect(validation({ defaultModel: 'm'.repeat(129) })).rejects.toThrow(/defaultModel/);
    await expect(
      validation({ lastTest: { at: new Date(), ok: false, simulated: false, stage: 'GUESS' } }),
    ).rejects.toThrow(/stage/);
    await expect(
      validation({
        lastTest: {
          at: new Date(),
          ok: false,
          simulated: true,
          stage: 'MODELS',
          kind: 'AUTH',
          message: 'm'.repeat(241),
        },
      }),
    ).rejects.toThrow(/message/);
  });

  it('stores the key encrypted, hidden from queries and from JSON', async () => {
    const ws = oid();
    const saved = await saveConfig(ws);

    const raw = await AIProviderConfig.collection.findOne({ _id: saved._id });
    expect(JSON.stringify(raw)).not.toContain(API_KEY);
    expect(raw.apiKey).toEqual({
      ciphertext: expect.any(String),
      iv: expect.any(String),
      authTag: expect.any(String),
      keyVersion: 2,
    });
    expect(Buffer.from(raw.apiKey.ciphertext, 'base64').toString('latin1')).not.toContain(API_KEY);
    // The last four characters are the only readable part of the key.
    expect(raw.keyLast4).toBe(API_KEY.slice(-4));

    // An ordinary query does not load the envelope at all.
    const loaded = await AIProviderConfig.findById(saved._id);
    expect(loaded.apiKey).toBeUndefined();
    expect(loaded.hasSecret('apiKey')).toBe(false);
    expect(loaded.getSecret('apiKey')).toBeNull();
    expect(JSON.stringify(loaded.toJSON())).not.toContain('apiKey');
    const [listed] = await AIProviderConfig.find({ workspace: ws });
    expect(listed.apiKey).toBeUndefined();
    expect(await AIProviderConfig.findOne({ workspace: ws }).lean()).not.toHaveProperty('apiKey');

    // Asked for explicitly, it decrypts, and still never reaches JSON.
    const explicit = await withKey(saved._id);
    expect(explicit.hasSecret('apiKey')).toBe(true);
    expect(explicit.getSecret('apiKey')).toBe(API_KEY);
    expect(explicit.toJSON()).not.toHaveProperty('apiKey');
    expect(JSON.stringify(explicit.toJSON())).not.toContain(raw.apiKey.ciphertext);
    expect(JSON.stringify(explicit)).not.toContain(raw.apiKey.ciphertext);

    // Replacing the key writes a new envelope over the old one.
    explicit.setSecret('apiKey', OTHER_KEY);
    await explicit.save();
    const replaced = await AIProviderConfig.collection.findOne({ _id: saved._id });
    expect(replaced.apiKey.ciphertext).not.toBe(raw.apiKey.ciphertext);
    expect(JSON.stringify(replaced)).not.toContain(OTHER_KEY);
    expect((await withKey(saved._id)).getSecret('apiKey')).toBe(OTHER_KEY);

    // What key rotation is told about the field.
    const fields = AIProviderConfig.secretFields();
    expect(fields).toEqual([
      {
        path: 'apiKey',
        purpose: 'ai-provider-key',
        kind: 'BOUND',
        aadFields: ['workspace', 'provider'],
        aadFor: expect.any(Function),
      },
    ]);
    expect(Object.isFrozen(fields) && Object.isFrozen(fields[0])).toBe(true);
    expect(fields[0].aadFor(replaced).toString('utf8')).toBe(
      `socialhub:v2|ai-provider-key|${ws}|AIProviderConfig|apiKey|ANTHROPIC`,
    );

    // A config may be given the workspace document instead of its id: the key is bound to
    // the same workspace, and opens when the config is loaded with the plain id.
    const workspace = new Workspace({ name: 'Acme Social', slug: 'acme-social' });
    const viaDocument = new AIProviderConfig(configFields(workspace, AI_PROVIDERS.GEMINI));
    viaDocument.setSecret('apiKey', API_KEY);
    expect(viaDocument.getSecret('apiKey')).toBe(API_KEY);
    await viaDocument.save();
    const rawViaDocument = await AIProviderConfig.collection.findOne({ _id: viaDocument._id });
    expect(rawViaDocument.workspace).toEqual(workspace._id);
    expect(fields[0].aadFor(rawViaDocument).equals(fields[0].aadFor(viaDocument))).toBe(true);
    expect((await withKey(viaDocument._id)).getSecret('apiKey')).toBe(API_KEY);

    // The helpers serve the secret path only, and the key needs its place before it is set.
    // An error never repeats what was passed, which by mistake could be the key.
    expect(() => explicit.getSecret('keyLast4')).toThrow(TypeError);
    expect(() => explicit.setSecret('keyLast4', API_KEY)).toThrow(TypeError);
    expect(() => explicit.hasSecret('accessToken')).toThrow(TypeError);
    const misuse = (() => {
      try {
        return explicit.setSecret(API_KEY);
      } catch (err) {
        return err;
      }
    })();
    expect(misuse).toBeInstanceOf(TypeError);
    expect(misuse.message).not.toContain(API_KEY);
    const noWorkspace = new AIProviderConfig({ provider: AI_PROVIDERS.OPENAI });
    expect(() => noWorkspace.setSecret('apiKey', API_KEY)).toThrow(/workspace/);
    const noProvider = new AIProviderConfig({ workspace: ws });
    expect(() => noProvider.setSecret('apiKey', API_KEY)).toThrow(/provider/);
    expect(noWorkspace.hasSecret('apiKey') || noProvider.hasSecret('apiKey')).toBe(false);
  });

  it('a config copied to another workspace cannot be decrypted', async () => {
    const [home, other, third] = [oid(), oid(), oid()];
    const saved = await saveConfig(home);
    const raw = await AIProviderConfig.collection.findOne({ _id: saved._id });

    // The whole document copied into another workspace, as someone with database access could.
    const copyId = oid();
    await AIProviderConfig.collection.insertOne({ ...raw, _id: copyId, workspace: other });
    const copy = await withKey(copyId);
    expect(copy.hasSecret('apiKey')).toBe(true);
    expect(() => copy.getSecret('apiKey')).toThrow(NOT_AUTHENTIC);

    // The same workspace, relabelled as another provider.
    const relabelledId = oid();
    await AIProviderConfig.collection.insertOne({
      ...raw,
      _id: relabelledId,
      provider: AI_PROVIDERS.OPENAI,
    });
    const relabelled = await withKey(relabelledId);
    expect(() => relabelled.getSecret('apiKey')).toThrow(NOT_AUTHENTIC);

    // Only the envelope, put onto a third workspace's own config in place of its key.
    const theirs = await saveConfig(third, AI_PROVIDERS.ANTHROPIC, OTHER_KEY);
    await AIProviderConfig.collection.updateOne(
      { _id: theirs._id },
      { $set: { apiKey: raw.apiKey } },
    );
    const swapped = await withKey(theirs._id);
    expect(() => swapped.getSecret('apiKey')).toThrow(NOT_AUTHENTIC);

    // Put where a Meta access token belongs, it does not open either.
    const { insertedId } = await SocialConnection.collection.insertOne({
      externalUserId: 'fb-user-a',
      accessToken: raw.apiKey,
    });
    const connection = await SocialConnection.findById(insertedId).select('+accessToken');
    expect(() => connection.getAccessToken()).toThrow(NOT_AUTHENTIC);

    // Where it was saved, it still opens.
    expect((await withKey(saved._id)).getSecret('apiKey')).toBe(API_KEY);

    // And an envelope of the kind that protects Meta tokens is not accepted as a provider key.
    await AIProviderConfig.collection.updateOne(
      { _id: saved._id },
      { $set: { apiKey: encryptSecret(API_KEY, config.tokenEncryptionKey) } },
    );
    const unbound = await withKey(saved._id);
    expect(() => unbound.getSecret('apiKey')).toThrow(TypeError);
  });
});

describe('AIExecution and AutomationUsage (the record of AI calls)', () => {
  it('expires executions after 90 days and keeps usage rollups', async () => {
    expect(AI_EXECUTION_RETENTION_SECONDS).toBe(90 * 24 * 60 * 60);
    expect(AIExecution.collection.name).toBe('aiexecutions');
    const indexes = await AIExecution.collection.indexes();
    const ttl = expiring(indexes);
    expect(ttl).toHaveLength(1);
    expect(keyOf(ttl[0])).toBe('createdAt:1');
    expect(ttl[0].expireAfterSeconds).toBe(7_776_000);
    expect(indexes.map(keyOf)).toEqual(
      expect.arrayContaining(['workspace:1,_id:-1', 'workspace:1,provider:1,_id:-1']),
    );

    // The date the expiry counts from is set when the record is written, and never moves.
    const ws = oid();
    const execution = await AIExecution.create(executionFields(ws));
    expect(execution.createdAt).toBeInstanceOf(Date);
    expect(execution.updatedAt).toBeUndefined();
    // Counts the provider did not report stay unknown; they are not zero.
    expect(execution).toMatchObject({
      model: 'test-model-a',
      inputTokens: null,
      outputTokens: null,
      cachedInputTokens: null,
      reasoningTokens: null,
      estimatedCostMicros: null,
      priceAsOf: null,
    });
    expect(execution.error).toBeUndefined();
    // `model` is an ordinary field here, read back as the id that was asked for.
    const loaded = await AIExecution.findOne({ workspace: ws, model: 'test-model-a' });
    expect(loaded.model).toBe('test-model-a');
    expect(loaded.toJSON()).toMatchObject({ id: String(execution._id), model: 'test-model-a' });

    // A record has no place for a prompt, an answer or a key: such fields are dropped.
    const stray = await AIExecution.create(
      executionFields(ws, {
        prompt: 'Reply with the single word OK.',
        system: 'system text',
        text: 'OK',
        output: 'OK',
        apiKey: API_KEY,
        headers: { 'x-api-key': API_KEY },
        body: { raw: true },
      }),
    );
    const rawStray = await AIExecution.collection.findOne({ _id: stray._id });
    expect(Object.keys(rawStray).sort()).toEqual(
      Object.keys(await AIExecution.collection.findOne({ _id: execution._id })).sort(),
    );
    expect(JSON.stringify(rawStray)).not.toContain(API_KEY);

    const validation = (overrides) => new AIExecution(executionFields(ws, overrides)).validate();
    await expect(validation({ attempts: 0 })).rejects.toThrow(/attempts/);
    await expect(validation({ attempts: 4 })).rejects.toThrow(/attempts/);
    await expect(validation({ provider: 'MISTRAL' })).rejects.toThrow(/provider/);
    await expect(validation({ source: 'CRON' })).rejects.toThrow(/source/);
    await expect(validation({ status: 'RUNNING' })).rejects.toThrow(/status/);
    await expect(validation({ simulated: undefined })).rejects.toThrow(/simulated/);
    await expect(validation({ requestedBy: undefined })).rejects.toThrow(/requestedBy/);
    await expect(validation({ maxOutputTokens: undefined })).rejects.toThrow(/maxOutputTokens/);
    await expect(validation({ model: 'm'.repeat(129) })).rejects.toThrow(/model/);
    await expect(validation({ error: { kind: 'AUTH' } })).rejects.toThrow(/message/);
    await expect(validation({ error: { kind: 'AUTH', message: 'm'.repeat(241) } })).rejects.toThrow(
      /message/,
    );
    // A failed call after two retries, and a success whose optional parts are unknown.
    await expect(
      validation({
        status: 'FAILED',
        attempts: 3,
        error: { kind: 'RATE_LIMITED', message: 'Limited.', httpStatus: 429, retryable: true },
      }),
    ).resolves.toBeUndefined();
    await expect(
      validation({
        finishReason: null,
        reportedModel: null,
        providerRequestId: null,
        requestedByName: null,
      }),
    ).resolves.toBeUndefined();

    // Usage totals and saved keys are kept: nothing expires them.
    expect(AutomationUsage.collection.name).toBe('automationusages');
    for (const Model of [AutomationUsage, AIProviderConfig]) {
      expect(expiring(await Model.collection.indexes()), Model.modelName).toEqual([]);
    }
  });

  it('allows one usage rollup per workspace, period, provider and mode', async () => {
    const ws = oid();
    await AutomationUsage.create(usageRow(ws));
    const second = await AutomationUsage.create(usageRow(ws)).catch((err) => err);
    expect(second.message).toMatch(/duplicate key/i);
    expect(isDuplicateKeyError(second)).toBe(true);

    // Each part of the key gives a row of its own. A simulated row is never the live one.
    await AutomationUsage.create(usageRow(ws, { simulated: true }));
    await AutomationUsage.create(usageRow(ws, { provider: AI_PROVIDERS.OPENAI }));
    await AutomationUsage.create(usageRow(ws, { period: '2026-12' }));
    await AutomationUsage.create(usageRow(oid()));
    expect(await AutomationUsage.countDocuments({ workspace: ws })).toBe(4);

    const indexes = await AutomationUsage.collection.indexes();
    const rule = indexes.find(
      (index) => index.name === 'one_ai_usage_rollup_per_period_provider_mode',
    );
    expect(rule).toMatchObject({ unique: true });
    expect(keyOf(rule)).toBe('workspace:1,period:1,provider:1,simulated:1');

    expect(await AutomationUsage.findOne(usageRow(ws)).lean()).toMatchObject({
      executions: 0,
      succeeded: 0,
      failed: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostMicros: 0,
      unpricedExecutions: 0,
    });

    // The way a call is counted: an upsert that adds to the month's row.
    const counted = oid();
    const at = new Date('2026-11-30T09:00:00.000Z');
    const count = (simulated, add) =>
      AutomationUsage.updateOne(
        usageRow(counted, { provider: AI_PROVIDERS.GEMINI, simulated }),
        { $inc: add, $set: { lastExecutionAt: at } },
        { upsert: true },
      );
    await count(false, { executions: 1, succeeded: 1, inputTokens: 14, outputTokens: 3 });
    await count(false, { executions: 1, failed: 1, estimatedCostMicros: 4 });
    await count(true, { executions: 1, succeeded: 1, inputTokens: 100, outputTokens: 50 });
    const rows = await AutomationUsage.find({ workspace: counted }).sort({ simulated: 1 }).lean();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      simulated: false,
      executions: 2,
      succeeded: 1,
      failed: 1,
      inputTokens: 14,
      outputTokens: 3,
      estimatedCostMicros: 4,
      unpricedExecutions: 0,
      lastExecutionAt: at,
    });
    expect(rows[1]).toMatchObject({
      simulated: true,
      executions: 1,
      succeeded: 1,
      failed: 0,
      inputTokens: 100,
      outputTokens: 50,
      estimatedCostMicros: 0,
    });

    // The month is written YYYY-MM.
    for (const period of ['2026-13', '2026-00', '2026-1', '26-11', '2026-11-30', '2026/11']) {
      await expect(
        new AutomationUsage(usageRow(oid(), { period })).validate(),
        period,
      ).rejects.toThrow(/period/);
    }
    await expect(
      new AutomationUsage(usageRow(oid(), { simulated: undefined })).validate(),
    ).rejects.toThrow(/simulated/);
  });

  it('deleting a workspace removes its AI provider configs, executions and usage', async () => {
    const owner = await registerUser({ name: 'Olivia Owner' });
    const { workspace } = await createWorkspace(owner.token);
    const deleted = new mongoose.Types.ObjectId(workspace.id);
    const kept = oid();

    for (const ws of [deleted, kept]) {
      await saveConfig(ws, AI_PROVIDERS.ANTHROPIC);
      await AIProviderConfig.collection.insertOne({
        workspace: ws,
        provider: AI_PROVIDERS.OPENAI,
        keyLast4: 'WXYZ',
      });
      await AIExecution.collection.insertOne({
        workspace: ws,
        provider: AI_PROVIDERS.ANTHROPIC,
        model: 'test-model-a',
        createdAt: new Date(),
      });
      await AutomationUsage.collection.insertMany([
        { workspace: ws, period: '2026-11', provider: AI_PROVIDERS.ANTHROPIC, simulated: false },
        { workspace: ws, period: '2026-11', provider: AI_PROVIDERS.ANTHROPIC, simulated: true },
      ]);
    }

    const res = await as(owner.token)
      .delete(`/api/v1/workspaces/${workspace.id}`)
      .send({ confirmation: workspace.name, password: DEFAULT_PASSWORD });
    expect(res.status).toBe(204);
    expect(await Workspace.exists({ _id: deleted })).toBeNull();

    for (const [Model, perWorkspace] of [
      [AIProviderConfig, 2],
      [AIExecution, 1],
      [AutomationUsage, 2],
    ]) {
      expect(await Model.countDocuments({ workspace: deleted }), Model.modelName).toBe(0);
      // Another workspace's rows are not touched.
      expect(await Model.countDocuments({ workspace: kept }), Model.modelName).toBe(perWorkspace);
    }
  });
});
