/**
 * OpenAI, through the Responses API.
 *
 * Every fact in this table was read in OpenAI's own API reference and guides on 2026-11-30
 * (developers.openai.com/api: responses/create, models/list, guides/error-codes,
 * guides/rate-limits, guides/structured-outputs). docs/AI_PROVIDERS.md says what has been
 * checked against the real API.
 *
 * | Item               | OpenAI                                                                 |
 * |--------------------|------------------------------------------------------------------------|
 * | Generate           | POST /v1/responses                                                     |
 * | List models        | GET /v1/models (one response, no pages)                                |
 * | Auth header        | authorization: Bearer <key>                                            |
 * | Fixed headers      | none                                                                   |
 * | System / prompt    | instructions, input                                                    |
 * | Output cap         | max_output_tokens (at least 16; reasoning is spent from it too)        |
 * | Extra fixed fields | store: false (the default keeps the response for 30 days or more)      |
 * | JSON schema        | text.format = { type: 'json_schema', name, strict: true, schema }      |
 * | Text               | output[] items with type 'message' → content[] parts with type         |
 * |                    | 'output_text', joined; a reasoning item may lead; the raw body has no  |
 * |                    | top-level output_text                                                  |
 * | Finish             | status completed → STOP; incomplete with reason max_output_tokens →    |
 * |                    | LENGTH; a refusal part, incomplete with reason content_filter, or      |
 * |                    | failed with a policy code → CONTENT_BLOCKED error; failed otherwise →  |
 * |                    | an error by its code; anything else → OTHER                            |
 * | Usage in           | usage.input_tokens (cached tokens are already inside)                  |
 * | Usage cached       | usage.input_tokens_details.cached_tokens                               |
 * | Usage out          | usage.output_tokens (reasoning included)                               |
 * | Reasoning          | usage.output_tokens_details.reasoning_tokens                           |
 * | Request id         | response header x-request-id                                           |
 * | Model → AiModel    | id, created (Unix seconds); the list states nothing else               |
 * | Error body         | { error: { message, type, code, param } }                              |
 * | Retry hints        | Retry-After (seconds or an HTTP date), on a 429 and a 503              |
 *
 * Errors are told apart by error.code first and the HTTP status second (first match wins):
 *
 * | Kind            | Signal                                                                  |
 * |-----------------|-------------------------------------------------------------------------|
 * | CONTENT_BLOCKED | code cyber_policy, bio_policy, misalignment_policy_violation or         |
 * |                 | invalid_prompt                                                          |
 * | MODEL_NOT_FOUND | code model_not_found; 404 on a generation                               |
 * | QUOTA_EXHAUSTED | code credit_balance_exhausted, organization_spend_limit_exceeded,       |
 * |                 | project_spend_limit_exceeded, organization_usage_limit_exceeded,        |
 * |                 | insufficient_quota or billing_hard_limit_reached; type                  |
 * |                 | insufficient_quota (all of them arrive as a 429, like a rate limit)     |
 * | OVERLOADED      | code server_is_overloaded; 503                                          |
 * | AUTH            | 401                                                                     |
 * | PERMISSION      | 403                                                                     |
 * | RATE_LIMITED    | code rate_limit_exceeded; any other 429                                 |
 * | INVALID_REQUEST | 400; 413                                                                |
 * | TIMEOUT         | 408; 504                                                                |
 * | TRANSIENT       | code server_error; 500; 502; any other 5xx                              |
 * | UNKNOWN         | everything else                                                         |
 *
 * Not sent, because some model rejects each of them: temperature, top_p, top_logprobs,
 * reasoning, service_tier, a stream flag.
 *
 * The model list cannot tell text models from embedding, image or audio models, so it is
 * returned whole.
 *
 * Pictures ("ChatGPT pictures", read in OpenAI's image guide, images/generate and images/edit
 * references, models, deprecations and pricing pages on 2026-12-12):
 *
 * | Item               | OpenAI Image API                                                       |
 * |--------------------|------------------------------------------------------------------------|
 * | Without references | POST /v1/images/generations (JSON)                                     |
 * | With references    | POST /v1/images/edits (JSON), images: [{ image_url: <data URL> }],     |
 * |                    | at most 16; "one or more images as a reference to generate a new image"|
 * | Fields sent        | model, prompt, n: 1, size, quality (low | medium | high),              |
 * |                    | output_format: jpeg, output_compression                                |
 * | Not sent           | response_format (refused for GPT image models, which always answer     |
 * |                    | base64), input_fidelity ("omit" for gpt-image-2 and later), style      |
 * | Sizes              | WIDTHxHEIGHT, both divisible by 16 (gpt-image-2 and later); the        |
 * |                    | standard 1024x1024, 1536x1024 and 1024x1536 when a model refuses one   |
 * | Answer             | data[0].b64_json; usage.input_tokens / output_tokens                   |
 * | Errors             | the same error body and codes as text; moderation_blocked and          |
 * |                    | content_policy_violation are read as CONTENT_BLOCKED (codes of earlier |
 * |                    | image models, not on today's error-code page; otherwise a 400)         |
 */
import { AI_ERROR_KINDS, AI_FINISH_REASONS, AI_PROVIDERS } from '@socialhub/shared';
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
  strictJsonSchema,
} from './http.js';

const PROVIDER = AI_PROVIDERS.OPENAI;
const K = AI_ERROR_KINDS;
const F = AI_FINISH_REASONS;

const RESPONSES_PATH = '/v1/responses';
const MODELS_PATH = '/v1/models';
const IMAGE_GENERATIONS_PATH = '/v1/images/generations';
const IMAGE_EDITS_PATH = '/v1/images/edits';
/** The most reference pictures one edit request takes. */
export const OPENAI_IMAGE_REFERENCES_MAX = 16;
/**
 * The size asked for each shape: first the exact shape (WIDTHxHEIGHT, both divisible by 16, as
 * GPT Image 2 and later take), then a standard size every GPT Image model takes, asked for
 * only when the model refuses the exact one.
 */
const IMAGE_SIZES = Object.freeze({
  '1:1': ['1024x1024', '1024x1024'],
  '4:5': ['1024x1280', '1024x1536'],
  '16:9': ['1536x864', '1536x1024'],
  '9:16': ['864x1536', '1024x1536'],
});
const IMAGE_QUALITIES = Object.freeze(['low', 'medium', 'high']);
/** JPEG at this quality keeps a picture well under the answer size limit, and looks the same. */
const IMAGE_JPEG_QUALITY = 90;
/** The API refuses a smaller cap, so a caller that asks for less still sends a valid request. */
const MIN_OUTPUT_TOKENS = 16;
/** text.format requires a name; nothing reads it. */
const SCHEMA_NAME = 'response';

const KIND_BY_CODE = Object.freeze({
  cyber_policy: K.CONTENT_BLOCKED,
  bio_policy: K.CONTENT_BLOCKED,
  misalignment_policy_violation: K.CONTENT_BLOCKED,
  invalid_prompt: K.CONTENT_BLOCKED,
  // Pictures: the request or the picture was refused by OpenAI's safety system.
  moderation_blocked: K.CONTENT_BLOCKED,
  content_policy_violation: K.CONTENT_BLOCKED,
  // Billing: the account has to change, and a retry cannot help although the status is 429.
  credit_balance_exhausted: K.QUOTA_EXHAUSTED,
  organization_spend_limit_exceeded: K.QUOTA_EXHAUSTED,
  project_spend_limit_exceeded: K.QUOTA_EXHAUSTED,
  organization_usage_limit_exceeded: K.QUOTA_EXHAUSTED,
  insufficient_quota: K.QUOTA_EXHAUSTED,
  billing_hard_limit_reached: K.QUOTA_EXHAUSTED,
  server_is_overloaded: K.OVERLOADED,
  rate_limit_exceeded: K.RATE_LIMITED,
  server_error: K.TRANSIENT,
});

const KIND_BY_STATUS = Object.freeze({
  400: K.INVALID_REQUEST,
  401: K.AUTH,
  403: K.PERMISSION,
  408: K.TIMEOUT,
  413: K.INVALID_REQUEST,
  429: K.RATE_LIMITED,
  503: K.OVERLOADED,
  504: K.TIMEOUT,
});

function kindOf({ status, type, code, generating }) {
  // On the model list "not found" cannot be about a model: it is an answer nobody expects.
  const notFound = generating ? K.MODEL_NOT_FOUND : K.UNKNOWN;
  if (code === 'model_not_found') return notFound;
  if (Object.hasOwn(KIND_BY_CODE, code ?? '')) return KIND_BY_CODE[code];
  if (type === 'insufficient_quota') return K.QUOTA_EXHAUSTED;
  if (status === 404) return notFound;
  if (Object.hasOwn(KIND_BY_STATUS, status)) return KIND_BY_STATUS[status];
  return status >= 500 ? K.TRANSIENT : K.UNKNOWN;
}

/**
 * The error for an answer that is not a success: an HTTP error (`body` is null when it was
 * not JSON), or an HTTP 200 whose response object has the status `failed`.
 */
function failure({ status, headers, body }, { apiKey, model, generating, usage }) {
  const error = body?.error !== null && typeof body?.error === 'object' ? body.error : {};
  const code = typeof error.code === 'string' ? error.code : undefined;
  const kind = kindOf({ status, type: error.type, code, generating });
  return new AiProviderError({
    kind,
    provider: PROVIDER,
    model,
    detail: typeof error.message === 'string' ? error.message : (code ?? `HTTP ${status}`),
    httpStatus: status,
    providerCode: code,
    providerType: error.type,
    requestId: headers.get('x-request-id'),
    retryAfterMs: retryAfterMs(headers),
    // Only a declined answer is known to have been counted and charged.
    usage: kind === K.CONTENT_BLOCKED ? usage : undefined,
    secrets: [apiKey],
  });
}

function usageFrom(usage) {
  if (usage === null || typeof usage !== 'object') return aiUsage();
  return aiUsage({
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cachedInputTokens: usage.input_tokens_details?.cached_tokens,
    reasoningTokens: usage.output_tokens_details?.reasoning_tokens,
  });
}

function resultFrom(res, { apiKey, model, jsonSchema }) {
  const { headers, body } = res;
  const usage = usageFrom(body.usage);
  const requestId = providerToken(headers.get('x-request-id'), [apiKey]);
  // A failed response says why in `error`; its `output` is not read.
  if (body.status === 'failed' || (body.error !== null && typeof body.error === 'object')) {
    throw failure(res, { apiKey, model, generating: true, usage });
  }
  if (!Array.isArray(body.output)) {
    throw new AiProviderError({
      kind: K.UNKNOWN,
      provider: PROVIDER,
      httpStatus: res.status,
      detail: 'the answer had no output',
      requestId,
      secrets: [apiKey],
    });
  }
  const blocked = (providerType) =>
    new AiProviderError({
      kind: K.CONTENT_BLOCKED,
      provider: PROVIDER,
      httpStatus: res.status,
      providerType,
      requestId,
      usage,
      secrets: [apiKey],
    });

  // Never output[0]: a reasoning item can come first, and unknown item types are skipped.
  const parts = body.output
    .filter((item) => item?.type === 'message' && Array.isArray(item.content))
    .flatMap((item) => item.content);
  // A refusal comes as a part of a response whose status is still `completed`.
  if (parts.some((part) => part?.type === 'refusal')) throw blocked('refusal');
  const reason = body.status === 'incomplete' ? body.incomplete_details?.reason : undefined;
  if (reason === 'content_filter') throw blocked('content_filter');

  let finishReason = F.OTHER;
  if (body.status === 'completed') finishReason = F.STOP;
  else if (reason === 'max_output_tokens') finishReason = F.LENGTH;
  return aiResult({
    text: parts
      .filter((part) => part?.type === 'output_text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join(''),
    usage,
    finishReason,
    model: providerToken(body.model, [apiKey]) ?? model,
    requestId,
    jsonSchema,
  });
}

/** A 400 about the size: the model does not take this WIDTHxHEIGHT. */
function sizeRefused({ status, body }) {
  if (status !== 400) return false;
  const error = body?.error !== null && typeof body?.error === 'object' ? body.error : {};
  return error.param === 'size' || /\bsize\b/i.test(String(error.message ?? ''));
}

/** A reference picture as the data URL the edit request takes. */
const dataUrlOf = ({ bytes, mimeType }) => `data:${mimeType};base64,${bytes.toString('base64')}`;

function imageFrom(res, { apiKey, model }) {
  const { headers, body } = res;
  const requestId = providerToken(headers.get('x-request-id'), [apiKey]);
  const first = Array.isArray(body.data) ? body.data[0] : null;
  const b64 = typeof first?.b64_json === 'string' ? first.b64_json : '';
  const bytes = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
  if (bytes.length === 0) {
    throw new AiProviderError({
      kind: K.UNKNOWN,
      provider: PROVIDER,
      model,
      httpStatus: res.status,
      detail: 'the answer had no picture',
      requestId,
      secrets: [apiKey],
    });
  }
  return {
    bytes,
    // The caller checks the bytes themselves; this is only what was asked for.
    mimeType: body.output_format === 'png' ? 'image/png' : 'image/jpeg',
    usage: usageFrom(body.usage),
    finishReason: F.STOP,
    model: providerToken(body.model, [apiKey]) ?? model,
    requestId,
  };
}

export const openaiAdapter = Object.freeze({
  provider: PROVIDER,
  name: 'openai',
  simulated: false,
  capabilities: Object.freeze({
    systemPrompt: true,
    structuredOutput: true,
    modelMetadata: 'NONE',
  }),

  async generate({ apiKey, model, system, prompt, maxOutputTokens, jsonSchema, signal }) {
    const json = {
      model,
      ...(system ? { instructions: system } : {}),
      input: prompt,
      max_output_tokens: Math.max(aiOutputCap(PROVIDER, maxOutputTokens), MIN_OUTPUT_TOKENS),
      store: false,
      ...(jsonSchema
        ? {
            text: {
              format: {
                type: 'json_schema',
                name: SCHEMA_NAME,
                strict: true,
                schema: strictJsonSchema(jsonSchema),
              },
            },
          }
        : {}),
    };
    const res = await aiHttp({
      provider: PROVIDER,
      method: 'POST',
      path: RESPONSES_PATH,
      headers: aiAuthHeader(PROVIDER, apiKey),
      json,
      signal,
    });
    if (!res.ok) throw failure(res, { apiKey, model, generating: true });
    return resultFrom(res, { apiKey, model, jsonSchema });
  },

  /**
   * One picture for `prompt` in the given shape, as JPEG. With `references` (pictures as
   * `{ bytes, mimeType }`) it is made through the edit endpoint, which uses them as a guide for
   * a new picture. A model that refuses the exact size is asked once more at a standard size.
   */
  async generateImage({ apiKey, model, prompt, aspectRatio, references = [], quality, signal }) {
    const [exact, standard] = IMAGE_SIZES[aspectRatio] ?? IMAGE_SIZES['1:1'];
    const withReferences = references.length > 0;
    const send = (size) =>
      aiHttp({
        provider: PROVIDER,
        method: 'POST',
        path: withReferences ? IMAGE_EDITS_PATH : IMAGE_GENERATIONS_PATH,
        headers: aiAuthHeader(PROVIDER, apiKey),
        json: {
          model,
          prompt,
          n: 1,
          size,
          ...(IMAGE_QUALITIES.includes(quality) ? { quality } : {}),
          output_format: 'jpeg',
          output_compression: IMAGE_JPEG_QUALITY,
          ...(withReferences
            ? { images: references.map((r) => ({ image_url: dataUrlOf(r) })) }
            : {}),
        },
        signal,
      });
    let res = await send(exact);
    if (!res.ok && exact !== standard && sizeRefused(res)) res = await send(standard);
    if (!res.ok) throw failure(res, { apiKey, model, generating: true });
    return imageFrom(res, { apiKey, model });
  },

  /** Every model the key can see: text, embedding, image and audio models alike. */
  async listModels({ apiKey, signal }) {
    const res = await aiHttp({
      provider: PROVIDER,
      path: MODELS_PATH,
      headers: aiAuthHeader(PROVIDER, apiKey),
      signal,
    });
    if (!res.ok) throw failure(res, { apiKey, generating: false });
    if (!Array.isArray(res.body.data)) {
      throw new AiProviderError({
        kind: K.UNKNOWN,
        provider: PROVIDER,
        httpStatus: res.status,
        detail: 'the model list could not be read',
        secrets: [apiKey],
      });
    }
    return res.body.data
      .map((entry) =>
        aiModel({
          id: entry?.id,
          createdAt:
            Number.isFinite(entry?.created) && entry.created > 0
              ? new Date(entry.created * 1000)
              : null,
        }),
      )
      .filter(Boolean);
  },
});
