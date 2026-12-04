import {
  AI_ACTIVITY_ACTIONS,
  AI_API_ERRORS,
  AI_CONFLICT_REASONS,
  AI_ERROR_KINDS,
  AI_EXECUTION_SOURCES,
  AI_EXECUTION_STATUS,
  AI_FINISH_REASONS,
  AI_LIMITS,
  AI_MODES,
  AI_PROVIDER_CONFIG_STATUS,
  AI_PROVIDER_LABELS,
  AI_PROVIDER_LIST,
  AI_PROVIDER_SLUGS,
  AI_TEST_STAGES,
  PERMISSIONS,
  aiCurrentPeriod,
  hasPermission,
} from '@socialhub/shared';
import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import {
  AiProviderError,
  aiGenerate,
  aiListModels,
  estimateCostMicros,
  priceFor,
} from '../../integrations/ai/index.js';
import { aiSettings } from '../../integrations/ai/settings.js';
import { AppError, isDuplicateKeyError, validationError } from '../../lib/errors.js';
import { AIExecution, AIProviderConfig, AutomationUsage } from '../../models/index.js';
import { recordActivity } from '../activity/activity.service.js';
import { assertPassword } from '../auth/auth.service.js';

/**
 * AI providers of a workspace (docs/AI_PROVIDERS.md): the keys a workspace brings, the
 * connection test, the model list and the monthly usage.
 *
 * A key is accepted once, through a password-confirmed save with the person's acknowledgement
 * of what is sent to the provider and who is billed. No answer ever holds it: views are built
 * from an explicit list of fields and show only its last four characters. A provider is
 * contacted only when someone asks for a model list or a connection test, and in SIMULATED
 * mode never (the built-in fake answers and nothing is billed).
 */

const S = AI_PROVIDER_CONFIG_STATUS;
const K = AI_ERROR_KINDS;
/** The version of the text people acknowledge when they save a key. */
const CONSENT_VERSION = 1;
/** The one fixed sentence a connection test sends. Nothing from the workspace is in it. */
const TEST_PROMPT = 'This is a connection test from SocialHub. Reply with the single word: OK';

const nameOf = (provider) => AI_PROVIDER_LABELS[provider];
const slugOf = (provider) => AI_PROVIDER_SLUGS[provider];
const can = (membership, permission) => hasPermission(membership.role, permission);

/* ------------------------------------------------------------------ guards */

export function assertAiOn() {
  if (aiSettings().mode === AI_MODES.DISABLED) {
    throw new AppError(
      503,
      AI_API_ERRORS.AI_DISABLED,
      'AI features are not switched on for this site.',
    );
  }
}

const notConfigured = (provider) =>
  new AppError(
    404,
    AI_API_ERRORS.AI_PROVIDER_NOT_CONFIGURED,
    `This workspace has no ${nameOf(provider)} key saved.`,
  );

async function configOrThrow(workspace, provider, { withKey = false } = {}) {
  const query = AIProviderConfig.findOne({ workspace: workspace._id, provider });
  const config = await (withKey ? query.select('+apiKey') : query);
  if (!config) throw notConfigured(provider);
  return config;
}

/** The saved key in plain text, only in this process and only for the call that needs it. */
export function keyOf(config) {
  let key;
  try {
    key = config.getSecret('apiKey');
  } catch {
    key = null;
  }
  if (!key) {
    throw new AppError(
      409,
      'CONFLICT',
      `The saved ${nameOf(config.provider)} key can no longer be read. Save it again.`,
      { reason: AI_CONFLICT_REASONS.KEY_UNREADABLE },
    );
  }
  return key;
}

/* ------------------------------------------------------------------ views */

/**
 * A key's test result is reported only in the mode it was made in: while the server simulates,
 * only simulated tests; otherwise only real ones. So a simulated "passed" is never read as a
 * provider having accepted the key, and the other way round.
 */
function testFor(config) {
  const simulated = aiSettings().mode === AI_MODES.SIMULATED;
  const test = config.lastTest;
  if (!test || Boolean(test.simulated) !== simulated) return { status: S.UNTESTED, lastTest: null };
  return {
    status: config.status,
    lastTest: {
      at: test.at,
      ok: test.ok,
      simulated: Boolean(test.simulated),
      stage: test.stage,
      model: test.model ?? null,
      kind: test.kind ?? null,
      message: test.message ?? null,
      latencyMs: test.latencyMs ?? null,
    },
  };
}

const identity = (provider) => ({ provider, slug: slugOf(provider), name: nameOf(provider) });

/** What owners and admins see of a provider: never the key, only its last four characters. */
function providerView(provider, config) {
  if (!config) {
    return {
      ...identity(provider),
      configured: false,
      keyLast4: null,
      enabled: false,
      defaultModel: null,
      status: null,
      lastTest: null,
      keySetAt: null,
      keySetBy: null,
      consent: null,
      updatedAt: null,
    };
  }
  const user = (id, name) => (id ? { id: String(id), name: name ?? null } : null);
  return {
    ...identity(provider),
    configured: true,
    keyLast4: config.keyLast4,
    enabled: config.enabled !== false,
    defaultModel: config.defaultModel ?? null,
    ...testFor(config),
    keySetAt: config.keySetAt,
    keySetBy: user(config.keySetBy, config.keySetByName),
    consent: config.consent
      ? {
          acceptedAt: config.consent.acceptedAt,
          acceptedBy: user(config.consent.acceptedBy, config.consent.acceptedByName),
          version: CONSENT_VERSION,
          current: true,
        }
      : null,
    updatedAt: config.updatedAt ?? null,
  };
}

/** What any member who may use AI sees: that a provider has a key, never a key detail. */
const statusProviderView = (view) => ({
  provider: view.provider,
  slug: view.slug,
  name: view.name,
  configured: view.configured,
  enabled: view.enabled,
  status: view.status,
  defaultModel: view.defaultModel,
});

async function configsByProvider(workspace) {
  const configs = await AIProviderConfig.find({ workspace: workspace._id });
  return new Map(configs.map((config) => [config.provider, config]));
}

/* ------------------------------------------------------------------ reads */

/** GET /ai/status: every member, in every mode. */
export async function getStatus(workspace, membership) {
  const { mode, maxOutputTokens } = aiSettings();
  const off = mode === AI_MODES.DISABLED;
  const mayUse =
    can(membership, PERMISSIONS.AI_USE) || can(membership, PERMISSIONS.AI_PROVIDERS_MANAGE);
  let providers = null;
  if (mayUse) {
    const configs = await configsByProvider(workspace);
    providers = AI_PROVIDER_LIST.map((provider) =>
      statusProviderView(providerView(provider, configs.get(provider))),
    );
  }
  return {
    mode,
    enabled: !off,
    simulated: mode === AI_MODES.SIMULATED,
    reason: off ? AI_API_ERRORS.AI_DISABLED : null,
    message: off ? 'AI features are not switched on for this site.' : null,
    limits: { maxOutputTokens },
    providers,
  };
}

/** GET /ai/providers: owners and admins, while AI is on. */
export async function listProviders(workspace) {
  assertAiOn();
  const configs = await configsByProvider(workspace);
  return {
    items: AI_PROVIDER_LIST.map((provider) => providerView(provider, configs.get(provider))),
  };
}

/* ------------------------------------------------------------------ changes */

const activity = (workspace, actor, context, action, provider, metadata = {}) =>
  recordActivity({
    workspace,
    actor,
    action,
    target: { type: 'ai_provider', label: nameOf(provider) },
    metadata: { provider, ...metadata },
    context,
  }).catch((err) => logger.warn({ err }, 'Could not record an AI activity entry'));

/**
 * PUT /ai/providers/:provider: saves or replaces the key. Contacts no provider. The key is
 * UNTESTED afterwards, and the acknowledgement is recorded with it.
 */
export async function saveKey(workspace, actor, provider, { apiKey, password }, context) {
  assertAiOn();
  // Autofill can put the account password into the key field: it is never stored as a key.
  if (apiKey === password) {
    throw validationError({ fields: { apiKey: 'That is your password, not an API key' } });
  }
  await assertPassword(actor._id, password);
  const now = new Date();
  const fields = {
    keyLast4: apiKey.slice(-AI_LIMITS.KEY_LAST4),
    status: S.UNTESTED,
    consent: { acceptedBy: actor._id, acceptedByName: actor.name, acceptedAt: now },
    keySetBy: actor._id,
    keySetByName: actor.name,
    keySetAt: now,
  };
  let config = await AIProviderConfig.findOne({ workspace: workspace._id, provider }).select(
    '+apiKey',
  );
  const replacing = Boolean(config);
  if (!config) config = new AIProviderConfig({ workspace: workspace._id, provider });
  config.set(fields);
  // A new key has no test result yet: what the old key's test said does not apply to it.
  config.lastTest = undefined;
  config.setSecret('apiKey', apiKey);
  try {
    await config.save();
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    throw new AppError(
      409,
      'CONFLICT',
      `Someone saved a ${nameOf(provider)} key at the same moment. Reload and try again.`,
    );
  }
  await activity(
    workspace,
    actor,
    context,
    replacing ? AI_ACTIVITY_ACTIONS.PROVIDER_KEY_REPLACED : AI_ACTIVITY_ACTIONS.PROVIDER_KEY_SAVED,
    provider,
    { keyLast4: fields.keyLast4 },
  );
  return { provider: providerView(provider, config) };
}

/** PATCH /ai/providers/:provider: the default model and the on/off switch. */
export async function updateProvider(workspace, actor, provider, input, context) {
  assertAiOn();
  const config = await configOrThrow(workspace, provider);
  const changes = [];
  if (input.defaultModel !== undefined && input.defaultModel !== (config.defaultModel ?? null)) {
    changes.push([
      AI_ACTIVITY_ACTIONS.PROVIDER_DEFAULT_MODEL_CHANGED,
      { from: config.defaultModel ?? null, to: input.defaultModel },
    ]);
    config.defaultModel = input.defaultModel;
  }
  if (input.enabled !== undefined && input.enabled !== (config.enabled !== false)) {
    changes.push([AI_ACTIVITY_ACTIONS.PROVIDER_ENABLED_CHANGED, { enabled: input.enabled }]);
    config.enabled = input.enabled;
  }
  if (changes.length) {
    await config.save();
    for (const [action, metadata] of changes) {
      await activity(workspace, actor, context, action, provider, metadata);
    }
  }
  return { provider: providerView(provider, config) };
}

/**
 * DELETE /ai/providers/:provider. Allowed while AI is off too: removing a key contacts nobody
 * and only makes things safer. The key stays valid at the provider until revoked there.
 */
export async function removeKey(workspace, actor, provider, { password }, context) {
  await assertPassword(actor._id, password);
  const config = await configOrThrow(workspace, provider);
  await AIProviderConfig.deleteOne({ _id: config._id });
  await activity(workspace, actor, context, AI_ACTIVITY_ACTIONS.PROVIDER_KEY_REMOVED, provider, {
    keyLast4: config.keyLast4,
  });
}

/* ------------------------------------------------------------------ provider calls */

export const providerFailure = (err, provider) =>
  new AppError(502, AI_API_ERRORS.AI_PROVIDER_ERROR, err.message, {
    kind: err.kind,
    provider,
    retryable: Boolean(err.retryable),
  });

/** GET /ai/providers/:provider/models: asks the provider with the saved key. */
export async function listModels(workspace, membership, provider) {
  assertAiOn();
  const config = await configOrThrow(workspace, provider, { withKey: true });
  if (config.enabled === false && !can(membership, PERMISSIONS.AI_PROVIDERS_MANAGE)) {
    throw new AppError(409, 'CONFLICT', `${nameOf(provider)} is switched off for this workspace.`, {
      reason: AI_CONFLICT_REASONS.PROVIDER_DISABLED,
    });
  }
  const simulated = aiSettings().mode === AI_MODES.SIMULATED;
  const apiKey = simulated ? undefined : keyOf(config);
  try {
    const { models } = await aiListModels({ provider, apiKey });
    return {
      provider,
      simulated,
      items: models.map((model) => ({
        id: model.id,
        displayName: model.displayName ?? null,
        inputTokenLimit: model.inputTokenLimit ?? null,
        outputTokenLimit: model.outputTokenLimit ?? null,
        structuredOutput: model.structuredOutput ?? null,
        priced: !simulated && Boolean(priceFor(provider, model.id)),
      })),
    };
  } catch (err) {
    if (err instanceof AiProviderError) throw providerFailure(err, provider);
    throw err;
  }
}

const FINISH = new Set(Object.values(AI_FINISH_REASONS));
const capAttempts = (n) => Math.min(3, Math.max(1, Number.isInteger(n) ? n : 1));

/**
 * Records one call that reached a provider (or the simulated one) and adds it to the month's
 * usage. Numbers and outcomes only: never the prompt, the answer or the key.
 */
export async function recordExecution({
  workspace,
  actor,
  provider,
  model,
  simulated,
  maxOutputTokens,
  startedAt,
  result,
  error,
  source = AI_EXECUTION_SOURCES.CONNECTION_TEST,
}) {
  const usage = result?.result?.usage ?? error?.usage ?? {};
  const tokens = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  const inputTokens = tokens(usage.inputTokens);
  const outputTokens = tokens(usage.outputTokens);
  const answered = result?.result?.model ?? model;
  const { costMicros, priceAsOf } = estimateCostMicros({
    provider,
    model: answered,
    usage,
    simulated,
    at: startedAt,
  });
  const ok = Boolean(result);
  const execution = await AIExecution.create({
    workspace: workspace._id,
    provider,
    model,
    ...(result?.result?.model && result.result.model !== model
      ? { reportedModel: String(result.result.model).slice(0, AI_LIMITS.MODEL_ID_MAX) }
      : {}),
    source,
    simulated,
    status: ok ? AI_EXECUTION_STATUS.SUCCEEDED : AI_EXECUTION_STATUS.FAILED,
    requestedBy: actor._id,
    requestedByName: actor.name,
    inputTokens,
    outputTokens,
    cachedInputTokens: tokens(usage.cachedInputTokens),
    reasoningTokens: tokens(usage.reasoningTokens),
    maxOutputTokens,
    ...(ok && FINISH.has(result.result.finishReason)
      ? { finishReason: result.result.finishReason }
      : {}),
    attempts: capAttempts(result?.attempts ?? error?.attempts),
    latencyMs: Date.now() - startedAt.getTime(),
    ...(result?.result?.requestId || error?.requestId
      ? { providerRequestId: String(result?.result?.requestId ?? error.requestId).slice(0, 128) }
      : {}),
    estimatedCostMicros: costMicros,
    priceAsOf,
    ...(error
      ? {
          error: {
            kind: error.kind,
            message: String(error.message).slice(0, AI_LIMITS.ERROR_MESSAGE_MAX),
            ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}),
            retryable: Boolean(error.retryable),
          },
        }
      : {}),
    startedAt,
  });
  const usedTokens = (inputTokens ?? 0) + (outputTokens ?? 0) > 0;
  await AutomationUsage.updateOne(
    { workspace: workspace._id, period: aiCurrentPeriod(startedAt), provider, simulated },
    {
      $inc: {
        executions: 1,
        succeeded: ok ? 1 : 0,
        failed: ok ? 0 : 1,
        inputTokens: inputTokens ?? 0,
        outputTokens: outputTokens ?? 0,
        estimatedCostMicros: costMicros ?? 0,
        unpricedExecutions: !simulated && usedTokens && costMicros === null ? 1 : 0,
      },
      $set: { lastExecutionAt: new Date() },
    },
    { upsert: true },
  );
  return execution;
}

/** A failed test of the key itself (it was refused) marks it INVALID; anything else ERROR. */
const statusAfter = (kind) => (kind === K.AUTH || kind === K.PERMISSION ? S.INVALID : S.ERROR);

/**
 * POST /ai/providers/:provider/test: lists the models with the saved key, then makes one tiny
 * generation with one fixed sentence on the chosen model (the default one unless `model` is
 * given). A test the provider failed is still an answer (`ok: false`), and the key's status
 * and last test are updated either way.
 *
 * If the provider refuses only to list its models (PERMISSION), the test goes on to the
 * generation and says so (`modelsListed: false`); any other listing failure ends it there.
 */
export async function testProvider(workspace, actor, provider, { model }) {
  assertAiOn();
  const config = await configOrThrow(workspace, provider, { withKey: true });
  const simulated = aiSettings().mode === AI_MODES.SIMULATED;
  const apiKey = simulated ? undefined : keyOf(config);
  const target = model ?? config.defaultModel ?? null;
  const started = Date.now();

  const finish = async (test, status) => {
    const at = new Date();
    config.status = status;
    config.lastTest = {
      at,
      ok: test.ok,
      simulated,
      stage: test.stage,
      ...(test.model ? { model: test.model } : {}),
      ...(test.kind ? { kind: test.kind } : {}),
      ...(test.message ? { message: test.message.slice(0, AI_LIMITS.ERROR_MESSAGE_MAX) } : {}),
      latencyMs: test.latencyMs,
      ...(test.executionId ? { execution: test.executionId } : {}),
    };
    await config.save();
    return {
      test: {
        ok: test.ok,
        stage: test.stage,
        simulated,
        model: test.model ?? null,
        modelsListed: test.modelsListed,
        kind: test.kind ?? null,
        message: test.message ?? null,
        latencyMs: test.latencyMs,
        usage: test.usage ?? null,
        executionId: test.executionId ? String(test.executionId) : null,
        at,
      },
      provider: providerView(provider, config),
    };
  };

  // 1. The model list: proves the key is accepted, and costs nothing.
  let modelsListed = true;
  try {
    await aiListModels({ provider, apiKey });
  } catch (err) {
    if (!(err instanceof AiProviderError)) throw err;
    if (err.kind !== K.PERMISSION || !target) {
      return finish(
        {
          ok: false,
          stage: AI_TEST_STAGES.MODELS,
          model: target,
          modelsListed: false,
          kind: err.kind,
          message: err.message,
          latencyMs: Date.now() - started,
        },
        statusAfter(err.kind),
      );
    }
    modelsListed = false;
  }
  if (!target) {
    throw validationError({ fields: { model: 'Choose a default model to test.' } });
  }

  // 2. One tiny generation with one fixed sentence.
  const maxOutputTokens = Math.min(
    AI_LIMITS.CONNECTION_TEST_MAX_OUTPUT_TOKENS,
    aiSettings().maxOutputTokens,
  );
  const startedAt = new Date();
  let result = null;
  let error = null;
  try {
    result = await aiGenerate({
      provider,
      apiKey,
      model: target,
      prompt: TEST_PROMPT,
      maxOutputTokens,
    });
  } catch (err) {
    if (!(err instanceof AiProviderError)) throw err;
    error = err;
  }
  // A request refused before it was sent (preflight) reached nobody, so nothing is recorded.
  const execution =
    error?.preflight === true
      ? null
      : await recordExecution({
          workspace,
          actor,
          provider,
          model: target,
          simulated,
          maxOutputTokens,
          startedAt,
          result,
          error,
        });
  const usage = result?.result?.usage
    ? {
        inputTokens: result.result.usage.inputTokens ?? null,
        outputTokens: result.result.usage.outputTokens ?? null,
      }
    : null;
  return finish(
    {
      ok: Boolean(result),
      stage: AI_TEST_STAGES.GENERATION,
      model: target,
      modelsListed,
      kind: error?.kind ?? null,
      message: error?.message ?? null,
      latencyMs: Date.now() - started,
      usage,
      executionId: execution?._id ?? null,
    },
    result ? S.VALID : statusAfter(error.kind),
  );
}

/* ------------------------------------------------------------------ usage */

const COUNTERS = [
  'executions',
  'succeeded',
  'failed',
  'inputTokens',
  'outputTokens',
  'estimatedCostMicros',
  'unpricedExecutions',
];

function usageBlock(rows, simulated) {
  const block = Object.fromEntries(COUNTERS.map((key) => [key, 0]));
  const byProvider = [];
  for (const provider of AI_PROVIDER_LIST) {
    const row = rows.find((r) => r.provider === provider && Boolean(r.simulated) === simulated);
    if (!row) continue;
    const counts = Object.fromEntries(COUNTERS.map((key) => [key, row[key] ?? 0]));
    for (const key of COUNTERS) block[key] += counts[key];
    byProvider.push({
      ...identity(provider),
      ...counts,
      // A simulated call is never priced.
      estimatedCostMicros: simulated ? null : counts.estimatedCostMicros,
      lastExecutionAt: row.lastExecutionAt ?? null,
    });
  }
  return {
    ...block,
    estimatedCostMicros: simulated ? null : block.estimatedCostMicros,
    byProvider,
  };
}

/**
 * GET /ai/usage: one month (UTC). Real and simulated calls are separate blocks and are never
 * added up. The cost is an estimate from list prices, not the provider's invoice.
 */
export async function getUsage(workspace, { period } = {}) {
  const month = period ?? aiCurrentPeriod();
  const rows = await AutomationUsage.find({ workspace: workspace._id, period: month }).lean();
  return {
    period: month,
    periodTimeZone: 'UTC',
    currency: 'USD',
    costIsEstimate: true,
    live: usageBlock(rows, false),
    simulated: usageBlock(rows, true),
  };
}

/** GET /ai/executions: the recorded calls, newest first (numbers and outcomes only). */
export async function listExecutions(workspace, { cursor, limit, provider, status, simulated }) {
  const filter = { workspace: workspace._id };
  if (cursor) filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  if (provider) filter.provider = provider;
  if (status) filter.status = status;
  if (simulated !== undefined) filter.simulated = simulated;
  const rows = await AIExecution.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const page = rows.slice(0, limit);
  return {
    items: page.map((row) => ({
      id: String(row._id),
      ...identity(row.provider),
      model: row.model,
      reportedModel: row.reportedModel ?? null,
      source: row.source,
      simulated: row.simulated,
      status: row.status,
      requestedBy: { id: String(row.requestedBy), name: row.requestedByName ?? null },
      inputTokens: row.inputTokens ?? null,
      outputTokens: row.outputTokens ?? null,
      maxOutputTokens: row.maxOutputTokens,
      finishReason: row.finishReason ?? null,
      attempts: row.attempts,
      latencyMs: row.latencyMs,
      estimatedCostMicros: row.estimatedCostMicros ?? null,
      priceAsOf: row.priceAsOf ?? null,
      error: row.error ? { kind: row.error.kind, message: row.error.message } : null,
      startedAt: row.startedAt,
      createdAt: row.createdAt,
    })),
    nextCursor: rows.length > limit ? String(page.at(-1)._id) : null,
  };
}
