import { AI_ERROR_KINDS, AI_MODES, AI_PROVIDERS, aiModelIdSchema } from '@socialhub/shared';
import { AiProviderError } from './aiError.js';
import { anthropicAdapter } from './anthropic.js';
import { geminiAdapter } from './gemini.js';
import { AI_MAX_RETRIES, aiOutputCap, withAiRetries } from './http.js';
import { openaiAdapter } from './openai.js';
import { aiSettings } from './settings.js';
import { simulatedAdapter } from './simulated.js';

/**
 * AI provider adapters. Every adapter is one frozen object:
 *
 *   provider      AI_PROVIDERS value (null for the simulated adapter, which serves them all)
 *   name          'anthropic' | 'openai' | 'gemini' | 'simulated'
 *   simulated     true when it contacts nobody
 *   capabilities  { systemPrompt, structuredOutput, modelMetadata: 'FULL' | 'PARTIAL' | 'NONE' }
 *   generate({ apiKey, model, system, prompt, maxOutputTokens, jsonSchema, signal, attempt })
 *                 → AiResult { text, json?, usage, finishReason, model, requestId }
 *   listModels({ apiKey, signal })
 *                 → AiModel[] { id, displayName, inputTokenLimit, outputTokenLimit,
 *                               structuredOutput, createdAt }
 *
 * and throws an AiProviderError on failure. `generate` makes exactly one HTTP exchange; the
 * retries are made here. No adapter sends sampling parameters, a reasoning or thinking
 * control, or asks for a stream, and an answer the provider blocked or refused is a
 * CONTENT_BLOCKED error, not a result.
 *
 * The server's AI mode decides the adapter, and callers cannot choose it: aiGenerate and
 * aiListModels read the mode from the settings, so a SIMULATED server can only ever get the
 * simulated adapter and a DISABLED server gets none.
 */
const LIVE = Object.freeze({
  [AI_PROVIDERS.ANTHROPIC]: anthropicAdapter,
  [AI_PROVIDERS.OPENAI]: openaiAdapter,
  [AI_PROVIDERS.GEMINI]: geminiAdapter,
});

const K = AI_ERROR_KINDS;
/** The model list is read before a generation and costs nothing, so one retry is enough. */
const LIST_MAX_RETRIES = 1;

/** A plain lookup: the adapter a mode and a provider stand for, or null. */
export function aiAdapterFor(mode, provider) {
  if (mode === AI_MODES.SIMULATED) return simulatedAdapter;
  if (mode === AI_MODES.LIVE) return Object.hasOwn(LIVE, provider ?? '') ? LIVE[provider] : null;
  return null;
}

/** The adapter for the server's own mode. An unknown provider gets none, simulated or not. */
function adapterOrThrow(provider) {
  const known = Object.hasOwn(LIVE, provider ?? '');
  const adapter = known ? aiAdapterFor(aiSettings().mode, provider) : null;
  if (!adapter) throw new Error('No AI adapter is available: AI is off or the provider is unknown');
  return adapter;
}

/** Refused here, before anything is sent, so `preflight` tells callers no provider was called. */
const refused = (provider, detail) =>
  new AiProviderError({ kind: K.INVALID_REQUEST, provider, preflight: true, detail });

function checkRequest(adapter, { provider, model, system, prompt, maxOutputTokens, jsonSchema }) {
  // The shared rule, to the letter: an id with white space around it is not sent as it is.
  const id = aiModelIdSchema.safeParse(model);
  if (!id.success || id.data !== model) {
    throw refused(provider, 'the model id is missing or not valid');
  }
  if (typeof prompt !== 'string' || !prompt.trim()) throw refused(provider, 'the prompt is empty');
  if (system !== undefined && system !== null && typeof system !== 'string') {
    throw refused(provider, 'the system text is not text');
  }
  aiOutputCap(provider, maxOutputTokens);
  if (jsonSchema === undefined || jsonSchema === null) return;
  if (typeof jsonSchema !== 'object' || Array.isArray(jsonSchema)) {
    throw refused(provider, 'the JSON schema is not an object');
  }
  if (!adapter.capabilities.structuredOutput) {
    throw refused(provider, 'structured output is not supported by this provider');
  }
}

/**
 * One generation in the server's AI mode, retried inside one overall timeout (`timeoutMs`,
 * the server's AI request timeout when left out).
 *
 *   → { result: AiResult, attempts, simulated }
 *
 * Throws an AiProviderError that carries `attempts`; one with `preflight: true` was refused
 * here and no provider was called. Throws a plain Error when there is no adapter (the mode is
 * DISABLED or the provider is unknown). In SIMULATED mode the key is not handed on, whatever
 * the caller gave.
 */
export async function aiGenerate({
  provider,
  apiKey,
  model,
  system,
  prompt,
  maxOutputTokens,
  jsonSchema,
  timeoutMs,
} = {}) {
  const adapter = adapterOrThrow(provider);
  checkRequest(adapter, { provider, model, system, prompt, maxOutputTokens, jsonSchema });
  const request = {
    provider,
    apiKey: adapter.simulated ? undefined : apiKey,
    model,
    system: system || undefined,
    prompt,
    maxOutputTokens,
    jsonSchema: jsonSchema ?? undefined,
  };
  const { value, attempts } = await withAiRetries(
    (attempt, signal) => adapter.generate({ ...request, signal, attempt }),
    { timeoutMs: timeoutMs ?? aiSettings().requestTimeoutMs, maxRetries: AI_MAX_RETRIES },
  );
  return { result: value, attempts, simulated: adapter.simulated };
}

/** The most reference pictures one image request may carry (OpenAI takes 16). */
const IMAGE_REFERENCES_MAX = 16;

const isReference = (r) =>
  Buffer.isBuffer(r?.bytes) && r.bytes.length > 0 && /^image\/(jpeg|png|webp)$/.test(r.mimeType);

/**
 * One image in the server's AI mode (Google Gemini and OpenAI create images in SocialHub).
 * `references` (`{ bytes, mimeType }` pictures, OpenAI only) guide the look of the new image;
 * `quality` is OpenAI's low, medium or high.
 *
 *   → { result: { bytes, mimeType, usage, finishReason, model, requestId }, attempts, simulated }
 *
 * Throws like aiGenerate; a provider without image creation, or one that cannot take reference
 * pictures when some are given, is refused before anything is sent (`preflight: true`).
 */
export async function aiGenerateImage({
  provider,
  apiKey,
  model,
  prompt,
  aspectRatio,
  references = [],
  quality,
  timeoutMs,
} = {}) {
  const adapter = adapterOrThrow(provider);
  if (typeof adapter.generateImage !== 'function') {
    throw refused(provider, 'this provider cannot create images in SocialHub');
  }
  const id = aiModelIdSchema.safeParse(model);
  if (!id.success || id.data !== model) {
    throw refused(provider, 'the model id is missing or not valid');
  }
  if (typeof prompt !== 'string' || !prompt.trim()) throw refused(provider, 'the prompt is empty');
  if (!Array.isArray(references) || references.length > IMAGE_REFERENCES_MAX) {
    throw refused(provider, `at most ${IMAGE_REFERENCES_MAX} reference pictures can be sent`);
  }
  if (!references.every(isReference)) {
    throw refused(provider, 'a reference picture is not a JPEG, PNG or WebP picture');
  }
  if (references.length > 0 && provider !== AI_PROVIDERS.OPENAI) {
    throw refused(provider, 'only OpenAI takes reference pictures in SocialHub');
  }
  const request = {
    provider,
    apiKey: adapter.simulated ? undefined : apiKey,
    model,
    prompt,
    aspectRatio,
    references,
    ...(quality ? { quality } : {}),
  };
  const { value, attempts } = await withAiRetries(
    (attempt, signal) => adapter.generateImage({ ...request, signal, attempt }),
    { timeoutMs: timeoutMs ?? aiSettings().requestTimeoutMs, maxRetries: AI_MAX_RETRIES },
  );
  return { result: value, attempts, simulated: adapter.simulated };
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The models a key can use, in the server's AI mode → { models: AiModel[], simulated },
 * sorted by id, each id once. Retried once at most. Throws like aiGenerate.
 */
export async function aiListModels({ provider, apiKey, timeoutMs } = {}) {
  const adapter = adapterOrThrow(provider);
  const key = adapter.simulated ? undefined : apiKey;
  const { value } = await withAiRetries(
    (_attempt, signal) => adapter.listModels({ provider, apiKey: key, signal }),
    { timeoutMs: timeoutMs ?? aiSettings().requestTimeoutMs, maxRetries: LIST_MAX_RETRIES },
  );
  const unique = new Map();
  for (const model of value) if (!unique.has(model.id)) unique.set(model.id, model);
  return { models: [...unique.values()].sort(byId), simulated: adapter.simulated };
}

export { AiProviderError, sanitizeAiText } from './aiError.js';
export { estimateCostMicros, priceFor, AI_PRICES } from './pricing.js';
