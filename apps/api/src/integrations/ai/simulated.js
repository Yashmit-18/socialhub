import { createHash } from 'node:crypto';
import { AI_ERROR_KINDS, AI_FINISH_REASONS, AI_PROVIDER_LABELS } from '@socialhub/shared';
import { config } from '../../config/env.js';
import { AiProviderError } from './aiError.js';
import { aiOutputCap, aiResult, aiUsage } from './http.js';

/**
 * SIMULATED AI, for local development and automated tests (AI_MODE=simulated, which the
 * configuration refuses in production).
 *
 * It contacts nobody and never looks at a key. It serves every provider with the same
 * made-up answer, which says in so many words that no AI provider was contacted, and with
 * made-up token counts. Whatever it returns is marked `simulated` by the callers, is never
 * priced, and must never be shown or counted as a real provider's answer.
 *
 * Rehearsing failures: a model whose id starts with one of the prefixes below behaves that
 * way. No provider has a model with such an id.
 *
 *   sim-fail-auth         the key is not accepted
 *   sim-fail-permission   the key may not use the model
 *   sim-fail-quota        no credit left
 *   sim-fail-model        the model is not offered
 *   sim-fail-invalid      the request is not accepted
 *   sim-blocked           the answer is declined; the input tokens are still counted
 *   sim-rate-limited      rate limited on every attempt
 *   sim-flaky             a temporary failure on the first attempt, fine afterwards
 *   sim-down              overloaded on every attempt (uses up the retries)
 *   sim-timeout           no answer in time
 */
export const AI_SIMULATION_PREFIXES = Object.freeze({
  FAIL_AUTH: 'sim-fail-auth',
  FAIL_PERMISSION: 'sim-fail-permission',
  FAIL_QUOTA: 'sim-fail-quota',
  FAIL_MODEL: 'sim-fail-model',
  FAIL_INVALID: 'sim-fail-invalid',
  BLOCKED: 'sim-blocked',
  RATE_LIMITED: 'sim-rate-limited',
  FLAKY: 'sim-flaky',
  DOWN: 'sim-down',
  TIMEOUT: 'sim-timeout',
});

const K = AI_ERROR_KINDS;
const P = AI_SIMULATION_PREFIXES;

const simulatedModel = (id, displayName, structuredOutput) =>
  Object.freeze({
    id,
    displayName,
    inputTokenLimit: null,
    outputTokenLimit: null,
    structuredOutput,
    createdAt: null,
  });

/**
 * The models the simulation lists: two that answer, then one per rehearsed failure, so that
 * every failure can be chosen and tried from the settings page.
 */
export const AI_SIMULATION_MODELS = Object.freeze([
  simulatedModel('sim-standard', 'Simulated model', false),
  simulatedModel('sim-structured', 'Simulated model with structured output', true),
  simulatedModel(P.FAIL_AUTH, 'Simulated failure: the key is not accepted', null),
  simulatedModel(P.FAIL_PERMISSION, 'Simulated failure: the key may not use the model', null),
  simulatedModel(P.FAIL_QUOTA, 'Simulated failure: no credit left', null),
  simulatedModel(P.FAIL_MODEL, 'Simulated failure: the model is not offered', null),
  simulatedModel(P.FAIL_INVALID, 'Simulated failure: the request is not accepted', null),
  simulatedModel(P.BLOCKED, 'Simulated failure: the answer is declined', null),
  simulatedModel(P.RATE_LIMITED, 'Simulated failure: rate limited', null),
  simulatedModel(P.FLAKY, 'Simulated: fails once, then answers', null),
  simulatedModel(P.DOWN, 'Simulated failure: overloaded', null),
  simulatedModel(P.TIMEOUT, 'Simulated failure: no answer in time', null),
]);

let behaviour = null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** In development a short pause makes the "testing" state visible in the UI. */
const DELAY_MS = config.isTest ? 0 : 400;
/** What a rate-limited rehearsal asks callers to wait. */
const RATE_LIMIT_WAIT_MS = config.isTest ? 0 : 1000;

/** Made-up, but repeatable: about four characters to a token. */
const inputTokensOf = ({ system, prompt }) =>
  Math.ceil(((system ?? '').length + String(prompt ?? '').length) / 4);

function rehearse(request) {
  const id = String(request.model ?? '');
  const failure = (kind, extra) =>
    new AiProviderError({
      kind,
      provider: request.provider,
      model: id,
      providerType: 'simulated',
      ...extra,
    });

  if (id.startsWith(P.FAIL_AUTH)) throw failure(K.AUTH);
  if (id.startsWith(P.FAIL_PERMISSION)) throw failure(K.PERMISSION);
  if (id.startsWith(P.FAIL_QUOTA)) throw failure(K.QUOTA_EXHAUSTED);
  if (id.startsWith(P.FAIL_MODEL)) throw failure(K.MODEL_NOT_FOUND);
  if (id.startsWith(P.FAIL_INVALID)) {
    throw failure(K.INVALID_REQUEST, {
      detail: 'this is a simulated failure, no AI provider was contacted',
    });
  }
  if (id.startsWith(P.BLOCKED)) {
    throw failure(K.CONTENT_BLOCKED, {
      usage: aiUsage({ inputTokens: inputTokensOf(request), outputTokens: 0 }),
    });
  }
  if (id.startsWith(P.RATE_LIMITED)) {
    throw failure(K.RATE_LIMITED, { retryAfterMs: RATE_LIMIT_WAIT_MS });
  }
  if (id.startsWith(P.FLAKY) && (request.attempt ?? 1) <= 1) throw failure(K.TRANSIENT);
  if (id.startsWith(P.DOWN)) throw failure(K.OVERLOADED);
  if (id.startsWith(P.TIMEOUT)) throw failure(K.TIMEOUT);
}

const SAMPLE_VALUES = Object.freeze({
  string: () => 'simulated',
  number: () => 0,
  integer: () => 0,
  boolean: () => false,
  array: () => [],
  object: () => ({}),
});

/** An object with every required top-level property of the schema, each with a fixed value. */
function sampleFor(schema) {
  const properties = schema?.properties ?? {};
  const required = Array.isArray(schema?.required) ? schema.required : [];
  // No prototype, so that a property called "__proto__" is only a property.
  const sample = Object.create(null);
  for (const name of required) {
    if (typeof name !== 'string') continue;
    const declared = Object.hasOwn(properties, name) ? properties[name]?.type : undefined;
    const type = Array.isArray(declared) ? declared.find((t) => t !== 'null') : declared;
    sample[name] = Object.hasOwn(SAMPLE_VALUES, type ?? '') ? SAMPLE_VALUES[type]() : null;
  }
  return sample;
}

function answer(request) {
  const { provider, model, prompt, maxOutputTokens, jsonSchema } = request;
  const name = Object.hasOwn(AI_PROVIDER_LABELS, provider ?? '')
    ? AI_PROVIDER_LABELS[provider]
    : 'an AI provider';
  const text = jsonSchema
    ? JSON.stringify(sampleFor(jsonSchema))
    : `Simulated response from ${name} (${model}). No AI provider was contacted.`;
  const digest = createHash('sha256').update(`${provider}|${model}|${prompt}`).digest('hex');
  return aiResult({
    text,
    usage: aiUsage({
      inputTokens: inputTokensOf(request),
      outputTokens: Math.min(maxOutputTokens, Math.ceil(text.length / 4)),
    }),
    finishReason: AI_FINISH_REASONS.STOP,
    model,
    requestId: `sim-${digest.slice(0, 16)}`,
    jsonSchema,
  });
}

export const simulatedAdapter = Object.freeze({
  /** It stands in for every provider; the registry says which one each call is for. */
  provider: null,
  name: 'simulated',
  simulated: true,
  capabilities: Object.freeze({
    systemPrompt: true,
    structuredOutput: true,
    modelMetadata: 'PARTIAL',
  }),

  /** `request` is what a real adapter gets, plus `provider`. A key in it is never read. */
  async generate(request) {
    aiOutputCap(request.provider, request.maxOutputTokens);
    await sleep(DELAY_MS);
    if (request.signal?.aborted) {
      throw new AiProviderError({
        kind: K.TIMEOUT,
        provider: request.provider,
        providerType: 'simulated',
      });
    }
    const scripted = behaviour ? await behaviour(request) : rehearse(request);
    return scripted ?? answer(request);
  },

  async listModels() {
    await sleep(DELAY_MS);
    return AI_SIMULATION_MODELS.map((model) => ({ ...model }));
  },
});

/**
 * Test hook for generations: `fn(request)` may throw an AiProviderError to simulate a
 * failure (one with `preflight: true` stands for a call that was refused before it was
 * sent), throw any other error, or return an AiResult to answer with. When it returns
 * nothing, the usual made-up answer is given. Pass nothing to reset.
 */
export function setSimulatedAiBehaviourForTests(fn) {
  if (!config.isTest) throw new Error('Simulated AI behaviour can only be changed in tests');
  behaviour = fn ?? null;
}
