/**
 * Google Gemini, through `generateContent`.
 *
 * Every fact in this table was read in Google's own API reference and guides on 2026-11-30
 * (aistudio.google.com: api-reference/generate-content, api-reference/models/list-models,
 * docs/api-errors, docs/structured-output, docs/troubleshooting). docs/AI_PROVIDERS.md says
 * what has been checked against the real API.
 *
 * | Item               | Google Gemini                                                          |
 * |--------------------|------------------------------------------------------------------------|
 * | Generate           | POST /v1beta/models/{model}:generateContent                            |
 * | List models        | GET /v1beta/models?pageSize=1000; next page: pageToken = nextPageToken |
 * | Auth header        | x-goog-api-key (never the ?key= form: a URL ends up in logs)           |
 * | Fixed headers      | none                                                                   |
 * | System / prompt    | systemInstruction.parts[0].text;                                       |
 * |                    | contents[0] = { role: 'user', parts: [{ text }] }                      |
 * | Output cap         | generationConfig.maxOutputTokens (thoughts are spent from it too)      |
 * | Extra fixed fields | none                                                                   |
 * | JSON schema        | generationConfig.responseMimeType = 'application/json' and             |
 * |                    |   generationConfig.responseJsonSchema = schema (checked 2026-12-04)    |
 * | Text               | candidates[0].content.parts[] with a string text and no thought: true, |
 * |                    | joined; candidates, content and parts can each be missing              |
 * | Finish             | STOP → STOP; MAX_TOKENS, CONTINUATION → LENGTH; SAFETY,                |
 * |                    | PROHIBITED_CONTENT, BLOCKLIST, SPII, RECITATION, LANGUAGE, ESCALATION, |
 * |                    | or promptFeedback.blockReason → CONTENT_BLOCKED error;                 |
 * |                    | PUP_LIMITED_DISABLED → PERMISSION error; anything else → OTHER         |
 * | Usage in           | usageMetadata.promptTokenCount (cached content is already inside)      |
 * | Usage cached       | usageMetadata.cachedContentTokenCount                                  |
 * | Usage out          | candidatesTokenCount + thoughtsTokenCount (thoughts are not inside)    |
 * | Reasoning          | usageMetadata.thoughtsTokenCount                                       |
 * | Request id         | body field responseId (no request-id header is documented)             |
 * | Model → AiModel    | name without "models/", displayName, inputTokenLimit,                  |
 * |                    | outputTokenLimit; only entries whose supportedGenerationMethods has    |
 * |                    | generateContent; the list does not state structured output             |
 * | Error body         | { error: { code, message, status, details: [{ reason }] } }            |
 * | Retry hints        | none documented                                                        |
 *
 * Errors are told apart by a reason in error.details first, then error.status and the HTTP
 * status (first match wins):
 *
 * | Kind            | Signal                                                                  |
 * |-----------------|-------------------------------------------------------------------------|
 * | AUTH            | reason API_KEY_INVALID (it arrives as a 400, not a 401); 401;           |
 * |                 | UNAUTHENTICATED                                                         |
 * | QUOTA_EXHAUSTED | 402 (prepaid credit used up); FAILED_PRECONDITION (billing has to be    |
 * |                 | enabled)                                                                |
 * | PERMISSION      | 403; PERMISSION_DENIED (also a key reported as leaked, or a project     |
 * |                 | that is not verified)                                                   |
 * | MODEL_NOT_FOUND | 404 or NOT_FOUND, on a generation                                       |
 * | RATE_LIMITED    | 429; RESOURCE_EXHAUSTED (a daily quota looks the same)                  |
 * | OVERLOADED      | 503; UNAVAILABLE                                                        |
 * | TIMEOUT         | 504; 408; DEADLINE_EXCEEDED                                             |
 * | INVALID_REQUEST | 400; 413; INVALID_ARGUMENT                                              |
 * | TRANSIENT       | 500; INTERNAL; any other 5xx                                            |
 * | UNKNOWN         | everything else                                                         |
 *
 * Not sent, because some model rejects or ignores each of them: temperature, topP, topK,
 * candidateCount, safetySettings, cachedContent. thinkingConfig is sent to Gemini 3 models
 * only (see LOW_THINKING below).
 */
import { AI_ERROR_KINDS, AI_FINISH_REASONS, AI_LIMITS, AI_PROVIDERS } from '@socialhub/shared';
import { AiProviderError } from './aiError.js';
import {
  aiAuthHeader,
  aiHttp,
  aiModel,
  aiOutputCap,
  aiResult,
  aiUsage,
  providerToken,
  retryAfterMs,
  tokenCount,
} from './http.js';

const PROVIDER = AI_PROVIDERS.GEMINI;
const K = AI_ERROR_KINDS;
const F = AI_FINISH_REASONS;

/** The version segment and the method name: the two parts of the URL most likely to change. */
const MODELS_PATH = '/v1beta/models';
const GENERATE_METHOD = 'generateContent';
const MODELS_PAGE_SIZE = 1000;
/** A guard against a list that never ends; one page holds every model there is today. */
const MAX_MODEL_PAGES = 10;
/** The list names a model `models/{id}`; requests and stored ids use the bare id. */
const NAME_PREFIX = 'models/';
/**
 * What a model id may consist of once it is one segment of a URL path. Stricter than the
 * shared rule on purpose: no colon, because the method name follows one.
 */
const PATH_SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const bareId = (name) =>
  typeof name === 'string' && name.startsWith(NAME_PREFIX) ? name.slice(NAME_PREFIX.length) : name;

const FINISH = Object.freeze({ STOP: F.STOP, MAX_TOKENS: F.LENGTH, CONTINUATION: F.LENGTH });
const BLOCKING_FINISH = Object.freeze([
  'SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'RECITATION',
  'LANGUAGE',
  'ESCALATION',
]);
/** The account, not the content, is limited or disabled for breaking Google's use policy. */
const ACCOUNT_DISABLED_FINISH = 'PUP_LIMITED_DISABLED';

function kindOf({ status, rpcStatus, reasons, generating }) {
  if (reasons.includes('API_KEY_INVALID')) return K.AUTH;
  if (status === 401 || rpcStatus === 'UNAUTHENTICATED') return K.AUTH;
  if (status === 402 || rpcStatus === 'FAILED_PRECONDITION') return K.QUOTA_EXHAUSTED;
  if (status === 403 || rpcStatus === 'PERMISSION_DENIED') return K.PERMISSION;
  // On the model list a 404 cannot be about a model: it is an answer nobody expects.
  if (status === 404 || rpcStatus === 'NOT_FOUND')
    return generating ? K.MODEL_NOT_FOUND : K.UNKNOWN;
  if (status === 429 || rpcStatus === 'RESOURCE_EXHAUSTED') return K.RATE_LIMITED;
  if (status === 503 || rpcStatus === 'UNAVAILABLE') return K.OVERLOADED;
  if (status === 504 || status === 408 || rpcStatus === 'DEADLINE_EXCEEDED') return K.TIMEOUT;
  if (status === 400 || status === 413 || rpcStatus === 'INVALID_ARGUMENT') {
    return K.INVALID_REQUEST;
  }
  return status >= 500 || rpcStatus === 'INTERNAL' ? K.TRANSIENT : K.UNKNOWN;
}

/** The error for an answer that is not a success. `body` is null when it was not JSON. */
function failure({ status, headers, body }, { apiKey, model, generating }) {
  const error = body?.error !== null && typeof body?.error === 'object' ? body.error : {};
  const reasons = (Array.isArray(error.details) ? error.details : [])
    .map((detail) => detail?.reason)
    .filter((reason) => typeof reason === 'string');
  const rpcStatus = typeof error.status === 'string' ? error.status : undefined;
  return new AiProviderError({
    kind: kindOf({ status, rpcStatus, reasons, generating }),
    provider: PROVIDER,
    model,
    detail: typeof error.message === 'string' ? error.message : `HTTP ${status}`,
    httpStatus: status,
    providerCode: reasons[0],
    providerType: rpcStatus,
    retryAfterMs: retryAfterMs(headers),
    secrets: [apiKey],
  });
}

function usageFrom(usageMetadata) {
  // Only a missing usageMetadata means "not reported": inside it, Google leaves out a counter
  // that is zero, so an absent count must not turn a total into null.
  if (usageMetadata === null || typeof usageMetadata !== 'object') return aiUsage();
  const thoughts = tokenCount(usageMetadata.thoughtsTokenCount);
  return aiUsage({
    inputTokens: tokenCount(usageMetadata.promptTokenCount) ?? 0,
    outputTokens: (tokenCount(usageMetadata.candidatesTokenCount) ?? 0) + (thoughts ?? 0),
    cachedInputTokens: usageMetadata.cachedContentTokenCount,
    reasoningTokens: thoughts,
  });
}

function resultFrom(res, { apiKey, model, jsonSchema }) {
  const { body } = res;
  if (body.error !== null && typeof body.error === 'object') {
    throw failure(res, { apiKey, model, generating: true });
  }
  const usage = usageFrom(body.usageMetadata);
  const requestId = providerToken(body.responseId, [apiKey]);
  const refused = (kind, providerCode, withUsage) =>
    new AiProviderError({
      kind,
      provider: PROVIDER,
      httpStatus: res.status,
      providerType: 'blocked',
      providerCode,
      requestId,
      usage: withUsage ? usage : undefined,
      secrets: [apiKey],
    });

  // A blocked prompt comes back as an HTTP 200 without any candidate.
  const blockReason = body.promptFeedback?.blockReason;
  if (typeof blockReason === 'string' && blockReason) {
    throw refused(K.CONTENT_BLOCKED, blockReason, true);
  }
  const candidate = Array.isArray(body.candidates) ? body.candidates[0] : undefined;
  if (candidate === null || typeof candidate !== 'object') {
    throw new AiProviderError({
      kind: K.UNKNOWN,
      provider: PROVIDER,
      httpStatus: res.status,
      detail: 'the answer had no candidates',
      requestId,
      secrets: [apiKey],
    });
  }
  const finish = candidate.finishReason;
  if (BLOCKING_FINISH.includes(finish)) throw refused(K.CONTENT_BLOCKED, finish, true);
  if (finish === ACCOUNT_DISABLED_FINISH) throw refused(K.PERMISSION, finish, false);

  // A blocked candidate has no content, and a cap spent on thinking leaves an empty text.
  const parts = Array.isArray(candidate.content?.parts) ? candidate.content.parts : [];
  return aiResult({
    text: parts
      .filter((part) => typeof part?.text === 'string' && part.thought !== true)
      .map((part) => part.text)
      .join(''),
    usage,
    finishReason: Object.hasOwn(FINISH, finish ?? '') ? FINISH[finish] : F.OTHER,
    // Google can route an id to a newer model; `modelVersion` names the one that answered.
    model: providerToken(bareId(body.modelVersion), [apiKey]) ?? model,
    requestId,
    jsonSchema,
  });
}

/** The one place that says how a JSON schema is asked for (Google documents two forms). */
/**
 * How generateContent is asked for JSON (ai.google.dev, generate-content/structured-output,
 * read 2026-12-04). `responseFormat` belongs to Google's separate Interactions API and is not
 * a generateContent field.
 */
const structuredOutput = (schema) => ({
  responseMimeType: 'application/json',
  responseJsonSchema: schema,
});

/**
 * Gemini 3 models think at a medium or high level unless told otherwise. On 2026-12-12 that
 * made one caption take 10 to 60 s (about 1,500 thought tokens) and SocialHub's 60 s limit cut
 * most of them off, while `thinkingConfig.thinkingLevel: 'low'` answered the same caption in
 * about 2 s with no thought tokens (real generateContent calls to gemini-3.5-flash, which
 * Google answered with gemini-3.6-flash, and to gemini-3.6-flash). Every Gemini 3 model in
 * Google's thinking table accepts 'low' (aistudio.google.com/docs/thinking, read 2026-12-12);
 * older models are not sent it. Should a model still refuse the field, the call is made once
 * more without it.
 */
const LOW_THINKING_MODEL = /^gemini-3(?:[.-]|$)/;
const LOW_THINKING = Object.freeze({ thinkingLevel: 'low' });

/**
 * Free models asked, in this order, when the chosen model is overloaded (HTTP 503). On
 * 2026-12-12 gemini-3.5-flash-lite (and its "-latest" alias) answered 503 "high demand" for
 * a while, while gemini-3.6-flash with low thinking (about 2.7 s) and gemini-3.1-flash-lite
 * (about 2.2 s) answered at once, all with the same free key. Only a Gemini 3 model is swapped
 * this way. The model that really answered is what the call reports (`modelVersion`), so the
 * usage record shows it.
 */
export const GEMINI_FALLBACK_MODELS = Object.freeze([
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
]);

/** Google refused the request because of the thinking setting (HTTP 400 naming it). */
const thinkingRefused = (res) =>
  res.status === 400 &&
  /thinking/i.test(typeof res.body?.error?.message === 'string' ? res.body.error.message : '');

/**
 * Image creation goes through Google's Interactions API (ai.google.dev, image-generation and
 * api-reference/interactions-api, read 2026-12-04): POST /v1beta/interactions with the image
 * model, the text input and an image response format. The answer carries the image as base64
 * in `steps[].content[]` (`{ type: 'image', data, mime_type }`). `store: false` asks Google not
 * to keep the interaction for later retrieval.
 */
const INTERACTIONS_PATH = '/v1beta/interactions';
const INTERACTIONS_REVISION = '2026-05-20';

function imageFrom(res, { apiKey, model }) {
  const { body } = res;
  if (body?.error !== null && typeof body?.error === 'object') {
    throw failure(res, { apiKey, model, generating: true });
  }
  const usage = body?.usage ?? {};
  const thoughts = tokenCount(usage.total_thought_tokens);
  const reportedUsage = aiUsage({
    inputTokens: tokenCount(usage.total_input_tokens) ?? 0,
    outputTokens: (tokenCount(usage.total_output_tokens) ?? 0) + (thoughts ?? 0),
    reasoningTokens: thoughts ?? undefined,
  });
  const requestId = providerToken(body?.id, [apiKey]);
  const steps = Array.isArray(body?.steps) ? body.steps : [];
  const blocks = steps.flatMap((step) => (Array.isArray(step?.content) ? step.content : []));
  const image = blocks.find(
    (block) => block?.type === 'image' && typeof block.data === 'string' && block.data,
  );
  if (!image) {
    // A finished interaction without an image: the model declined the description.
    throw new AiProviderError({
      kind: body?.status === 'failed' ? K.UNKNOWN : K.CONTENT_BLOCKED,
      provider: PROVIDER,
      model,
      httpStatus: res.status,
      providerType: body?.status === 'failed' ? 'failed' : 'blocked',
      detail: 'no image was created for this description',
      requestId,
      usage: reportedUsage,
      secrets: [apiKey],
    });
  }
  return {
    bytes: Buffer.from(image.data, 'base64'),
    mimeType: typeof image.mime_type === 'string' ? image.mime_type : 'image/png',
    usage: reportedUsage,
    finishReason: F.STOP,
    model: providerToken(bareId(body?.model), [apiKey]) ?? model,
    requestId,
  };
}

export const geminiAdapter = Object.freeze({
  provider: PROVIDER,
  name: 'gemini',
  simulated: false,
  capabilities: Object.freeze({
    systemPrompt: true,
    structuredOutput: true,
    modelMetadata: 'PARTIAL',
  }),

  async generate({ apiKey, model, system, prompt, maxOutputTokens, jsonSchema, signal }) {
    const headers = aiAuthHeader(PROVIDER, apiKey);
    const id = bareId(model);
    // The id becomes part of the URL, so it is checked here whatever the caller checked. A
    // key pasted where the model belongs must not get there either.
    const usable =
      typeof id === 'string' &&
      id.length <= AI_LIMITS.MODEL_ID_MAX &&
      PATH_SAFE_MODEL.test(id) &&
      !id.includes(apiKey);
    if (!usable) {
      throw new AiProviderError({
        kind: K.MODEL_NOT_FOUND,
        provider: PROVIDER,
        model,
        preflight: true,
        secrets: [apiKey],
      });
    }
    const generationConfig = {
      maxOutputTokens: aiOutputCap(PROVIDER, maxOutputTokens),
      ...(jsonSchema ? structuredOutput(jsonSchema) : {}),
    };
    const send = (modelId, config) =>
      aiHttp({
        provider: PROVIDER,
        method: 'POST',
        path: `${MODELS_PATH}/${modelId}:${GENERATE_METHOD}`,
        headers,
        json: {
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: config,
        },
        signal,
      });
    const ask = async (modelId) => {
      const lowThinking = LOW_THINKING_MODEL.test(modelId);
      const answer = await send(
        modelId,
        lowThinking ? { ...generationConfig, thinkingConfig: LOW_THINKING } : generationConfig,
      );
      return !answer.ok && lowThinking && thinkingRefused(answer)
        ? send(modelId, generationConfig)
        : answer;
    };
    let res = await ask(id);
    // A Gemini 3 model that is overloaded: the other free Gemini 3 models, at once. An older or
    // custom model is not swapped for another; the usual retries handle it.
    for (const other of LOW_THINKING_MODEL.test(id) ? GEMINI_FALLBACK_MODELS : []) {
      if (res.ok || res.status !== 503) break;
      if (other === id) continue;
      const answer = await ask(other);
      if (answer.ok) res = answer;
    }
    if (!res.ok) throw failure(res, { apiKey, model, generating: true });
    return resultFrom(res, { apiKey, model, jsonSchema });
  },

  /** One image for `prompt`, as JPEG, in the given aspect ratio (1K). */
  async generateImage({ apiKey, model, prompt, aspectRatio, signal }) {
    const id = bareId(model);
    const usable =
      typeof id === 'string' &&
      id.length <= AI_LIMITS.MODEL_ID_MAX &&
      PATH_SAFE_MODEL.test(id) &&
      !id.includes(apiKey);
    if (!usable) {
      throw new AiProviderError({
        kind: K.MODEL_NOT_FOUND,
        provider: PROVIDER,
        model,
        preflight: true,
        secrets: [apiKey],
      });
    }
    const res = await aiHttp({
      provider: PROVIDER,
      method: 'POST',
      path: INTERACTIONS_PATH,
      headers: { ...aiAuthHeader(PROVIDER, apiKey), 'api-revision': INTERACTIONS_REVISION },
      json: {
        model: id,
        input: [{ type: 'text', text: prompt }],
        response_format: {
          type: 'image',
          mime_type: 'image/jpeg',
          aspect_ratio: aspectRatio,
          image_size: '1K',
        },
        store: false,
      },
      signal,
    });
    if (!res.ok) throw failure(res, { apiKey, model, generating: true });
    return imageFrom(res, { apiKey, model });
  },

  /**
   * The models the key can see that can generate content. Embedding models are left out;
   * image and speech models can still be in the list, which has nothing to tell them by.
   */
  async listModels({ apiKey, signal }) {
    const headers = aiAuthHeader(PROVIDER, apiKey);
    const models = [];
    let pageToken;
    for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
      const res = await aiHttp({
        provider: PROVIDER,
        path: MODELS_PATH,
        query: { pageSize: MODELS_PAGE_SIZE, pageToken },
        headers,
        signal,
      });
      if (!res.ok) throw failure(res, { apiKey, generating: false });
      // A page without models (the last one, or an empty project) has no `models` field.
      const entries = res.body.models ?? [];
      if (!Array.isArray(entries)) {
        throw new AiProviderError({
          kind: K.UNKNOWN,
          provider: PROVIDER,
          httpStatus: res.status,
          detail: 'the model list could not be read',
          secrets: [apiKey],
        });
      }
      for (const entry of entries) {
        const methods = entry?.supportedGenerationMethods;
        if (!Array.isArray(methods) || !methods.includes(GENERATE_METHOD)) continue;
        const model = aiModel({
          id: bareId(entry.name),
          displayName: entry.displayName,
          inputTokenLimit: entry.inputTokenLimit,
          outputTokenLimit: entry.outputTokenLimit,
        });
        if (model) models.push(model);
      }
      const next = res.body.nextPageToken;
      if (typeof next !== 'string' || !next || next === pageToken) break;
      pageToken = next;
    }
    return models;
  },
});
