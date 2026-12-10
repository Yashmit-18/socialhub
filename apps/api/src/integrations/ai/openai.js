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
/** The API refuses a smaller cap, so a caller that asks for less still sends a valid request. */
const MIN_OUTPUT_TOKENS = 16;
/** text.format requires a name; nothing reads it. */
const SCHEMA_NAME = 'response';

const KIND_BY_CODE = Object.freeze({
  cyber_policy: K.CONTENT_BLOCKED,
  bio_policy: K.CONTENT_BLOCKED,
  misalignment_policy_violation: K.CONTENT_BLOCKED,
  invalid_prompt: K.CONTENT_BLOCKED,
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
