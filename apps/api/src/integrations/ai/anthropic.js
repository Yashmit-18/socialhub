/**
 * Anthropic (Claude), through the Messages API.
 *
 * Every fact in this table was read in Anthropic's own API reference on 2026-11-30
 * (platform.claude.com/docs/en/api: messages/create, models/list, errors, rate-limits,
 * versioning). docs/AI_PROVIDERS.md says what has been checked against the real API.
 *
 * | Item               | Anthropic                                                              |
 * |--------------------|------------------------------------------------------------------------|
 * | Generate           | POST /v1/messages                                                      |
 * | List models        | GET /v1/models?limit=1000; next page: after_id = last_id while has_more |
 * | Auth header        | x-api-key                                                              |
 * | Fixed headers      | anthropic-version: 2026-10-21                                          |
 * | System / prompt    | system (top level); messages[0] = { role: 'user', content }            |
 * | Output cap         | max_tokens (required; thinking is spent from it too)                   |
 * | Extra fixed fields | none                                                                   |
 * | JSON schema        | output_config.format = { type: 'json_schema', schema }                 |
 * | Text               | content[] blocks with type 'text', joined; a thinking block may lead   |
 * | Finish             | end_turn, stop_sequence → STOP; max_tokens,                            |
 * |                    | model_context_window_exceeded → LENGTH; refusal → CONTENT_BLOCKED      |
 * |                    | error; anything else → OTHER                                           |
 * | Usage in           | input_tokens + cache_creation_input_tokens + cache_read_input_tokens   |
 * | Usage cached       | cache_read_input_tokens                                                |
 * | Usage out          | output_tokens (thinking included)                                      |
 * | Reasoning          | output_tokens_details.thinking_tokens                                  |
 * | Request id         | response header request-id (error bodies repeat it as request_id)      |
 * | Model → AiModel    | id, display_name, max_input_tokens, max_tokens,                        |
 * |                    | capabilities.structured_outputs.supported, created_at                  |
 * | Error body         | { type: 'error', error: { type, message, details: { error_code } },    |
 * |                    |   request_id }                                                         |
 * | Retry hints        | retry-after (seconds); x-should-retry: false means do not retry        |
 *
 * Errors are told apart by the code first, then the type, then the HTTP status, as the
 * reference asks (first match wins):
 *
 * | Kind            | Signal                                                                  |
 * |-----------------|-------------------------------------------------------------------------|
 * | QUOTA_EXHAUSTED | code enforced_spend_limit_reached or contract_spend_limit_reached;      |
 * |                 | a 400 whose message starts "You have reached your specified" (a limit   |
 * |                 | the customer set; the one case the reference identifies by wording);    |
 * |                 | type billing_error; 402                                                 |
 * | PERMISSION      | code organization_on_hold; type permission_error; 403                   |
 * | AUTH            | type authentication_error; 401                                          |
 * | OVERLOADED      | type overloaded_error, whatever the status; 529                         |
 * | TIMEOUT         | type timeout_error, whatever the status; 504                            |
 * | RATE_LIMITED    | type rate_limit_error; 429                                              |
 * | MODEL_NOT_FOUND | type not_found_error or 404, on a generation                            |
 * | INVALID_REQUEST | type invalid_request_error or request_too_large; 400; 413               |
 * | TRANSIENT       | type api_error; any other 5xx                                           |
 * | UNKNOWN         | everything else                                                         |
 *
 * Not sent, because some model rejects each of them: temperature, top_p, top_k, thinking,
 * a stream flag. Not sent either: anthropic-workspace-id, so a key that is not scoped to one
 * workspace is answered with a 400 that says so.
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
  tokenCount,
} from './http.js';

const PROVIDER = AI_PROVIDERS.ANTHROPIC;
const K = AI_ERROR_KINDS;
const F = AI_FINISH_REASONS;

const API_VERSION = '2026-10-21';
const MESSAGES_PATH = '/v1/messages';
const MODELS_PATH = '/v1/models';
/** The largest page the Models API gives. Its default is 20, which would hide models. */
const MODELS_PAGE_SIZE = 1000;
/** A guard against a list that never ends; one page holds every model there is today. */
const MAX_MODEL_PAGES = 10;

const FINISH = Object.freeze({
  end_turn: F.STOP,
  stop_sequence: F.STOP,
  max_tokens: F.LENGTH,
  model_context_window_exceeded: F.LENGTH,
});

/** Spend limits of the account: only the account's owner can lift them, a retry cannot. */
const SPEND_LIMIT_CODES = Object.freeze([
  'enforced_spend_limit_reached',
  'contract_spend_limit_reached',
]);
const OWN_SPEND_LIMIT_PREFIX = 'You have reached your specified';

const KIND_BY_TYPE = Object.freeze({
  authentication_error: K.AUTH,
  permission_error: K.PERMISSION,
  billing_error: K.QUOTA_EXHAUSTED,
  overloaded_error: K.OVERLOADED,
  timeout_error: K.TIMEOUT,
  rate_limit_error: K.RATE_LIMITED,
  invalid_request_error: K.INVALID_REQUEST,
  request_too_large: K.INVALID_REQUEST,
  api_error: K.TRANSIENT,
});

const KIND_BY_STATUS = Object.freeze({
  400: K.INVALID_REQUEST,
  401: K.AUTH,
  402: K.QUOTA_EXHAUSTED,
  403: K.PERMISSION,
  413: K.INVALID_REQUEST,
  429: K.RATE_LIMITED,
  504: K.TIMEOUT,
  529: K.OVERLOADED,
});

function kindOf({ status, type, code, message, generating }) {
  if (SPEND_LIMIT_CODES.includes(code)) return K.QUOTA_EXHAUSTED;
  if (code === 'organization_on_hold') return K.PERMISSION;
  const ownLimit = typeof message === 'string' && message.startsWith(OWN_SPEND_LIMIT_PREFIX);
  if (ownLimit && (status === 400 || type === 'invalid_request_error')) return K.QUOTA_EXHAUSTED;
  // On the model list a 404 cannot be about a model: it is an answer nobody expects.
  if (type === 'not_found_error') return generating ? K.MODEL_NOT_FOUND : K.UNKNOWN;
  if (Object.hasOwn(KIND_BY_TYPE, type ?? '')) return KIND_BY_TYPE[type];
  if (status === 404) return generating ? K.MODEL_NOT_FOUND : K.UNKNOWN;
  if (Object.hasOwn(KIND_BY_STATUS, status)) return KIND_BY_STATUS[status];
  return status >= 500 ? K.TRANSIENT : K.UNKNOWN;
}

/** The error for an answer that is not a success. `body` is null when it was not JSON. */
function failure({ status, headers, body }, { apiKey, model, generating }) {
  const error = body?.error !== null && typeof body?.error === 'object' ? body.error : {};
  const code = error.details?.error_code;
  const kind = kindOf({ status, type: error.type, code, message: error.message, generating });
  return new AiProviderError({
    kind,
    provider: PROVIDER,
    model,
    detail: typeof error.message === 'string' ? error.message : `HTTP ${status}`,
    httpStatus: status,
    providerCode: code,
    providerType: error.type,
    requestId: headers.get('request-id') ?? body?.request_id,
    // The header can only take a retry away, never grant one the kind does not have.
    retryable: headers.get('x-should-retry')?.trim().toLowerCase() === 'false' ? false : undefined,
    retryAfterMs: retryAfterMs(headers),
    secrets: [apiKey],
  });
}

function usageFrom(usage) {
  if (usage === null || typeof usage !== 'object') return aiUsage();
  // `input_tokens` is only the part that was not cached. The two cache counts are absent or
  // null when there was no caching, which must not turn the total into "not reported".
  const uncached = tokenCount(usage.input_tokens);
  const cacheRead = tokenCount(usage.cache_read_input_tokens);
  const cacheWrite = tokenCount(usage.cache_creation_input_tokens);
  return aiUsage({
    inputTokens: uncached === null ? null : uncached + (cacheRead ?? 0) + (cacheWrite ?? 0),
    outputTokens: usage.output_tokens,
    cachedInputTokens: cacheRead,
    reasoningTokens: usage.output_tokens_details?.thinking_tokens,
  });
}

function resultFrom(res, { apiKey, model, jsonSchema }) {
  const { headers, body } = res;
  if (body.type === 'error') throw failure(res, { apiKey, model, generating: true });
  const requestId = providerToken(headers.get('request-id'), [apiKey]);
  if (!Array.isArray(body.content)) {
    throw new AiProviderError({
      kind: K.UNKNOWN,
      provider: PROVIDER,
      httpStatus: res.status,
      detail: 'the answer had no content',
      requestId,
      secrets: [apiKey],
    });
  }
  const usage = usageFrom(body.usage);
  // A refusal is an HTTP 200 with an empty or partial content list. Its tokens were counted.
  if (body.stop_reason === 'refusal') {
    throw new AiProviderError({
      kind: K.CONTENT_BLOCKED,
      provider: PROVIDER,
      httpStatus: res.status,
      providerType: 'refusal',
      providerCode: body.stop_details?.category,
      requestId,
      usage,
      secrets: [apiKey],
    });
  }
  // Never content[0]: a thinking block can come first, and unknown block types are skipped.
  const text = body.content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
  return aiResult({
    text,
    usage,
    finishReason: Object.hasOwn(FINISH, body.stop_reason ?? '')
      ? FINISH[body.stop_reason]
      : F.OTHER,
    model: providerToken(body.model, [apiKey]) ?? model,
    requestId,
    jsonSchema,
  });
}

const headersFor = (apiKey) => ({
  ...aiAuthHeader(PROVIDER, apiKey),
  'anthropic-version': API_VERSION,
});

export const anthropicAdapter = Object.freeze({
  provider: PROVIDER,
  name: 'anthropic',
  simulated: false,
  capabilities: Object.freeze({
    systemPrompt: true,
    structuredOutput: true,
    modelMetadata: 'FULL',
  }),

  async generate({ apiKey, model, system, prompt, maxOutputTokens, jsonSchema, signal }) {
    const json = {
      model,
      max_tokens: aiOutputCap(PROVIDER, maxOutputTokens),
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: prompt }],
      ...(jsonSchema
        ? {
            output_config: {
              format: { type: 'json_schema', schema: strictJsonSchema(jsonSchema) },
            },
          }
        : {}),
    };
    const res = await aiHttp({
      provider: PROVIDER,
      method: 'POST',
      path: MESSAGES_PATH,
      headers: headersFor(apiKey),
      json,
      signal,
    });
    if (!res.ok) throw failure(res, { apiKey, model, generating: true });
    return resultFrom(res, { apiKey, model, jsonSchema });
  },

  /** Every model the key's organisation can name. All of them are text models. */
  async listModels({ apiKey, signal }) {
    const models = [];
    let after;
    for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
      const res = await aiHttp({
        provider: PROVIDER,
        path: MODELS_PATH,
        query: { limit: MODELS_PAGE_SIZE, after_id: after },
        headers: headersFor(apiKey),
        signal,
      });
      if (!res.ok) throw failure(res, { apiKey, generating: false });
      const { data, has_more: hasMore, last_id: lastId } = res.body;
      if (!Array.isArray(data)) {
        throw new AiProviderError({
          kind: K.UNKNOWN,
          provider: PROVIDER,
          httpStatus: res.status,
          detail: 'the model list could not be read',
          secrets: [apiKey],
        });
      }
      for (const entry of data) {
        const model = aiModel({
          id: entry?.id,
          displayName: entry?.display_name,
          inputTokenLimit: entry?.max_input_tokens,
          outputTokenLimit: entry?.max_tokens,
          structuredOutput: entry?.capabilities?.structured_outputs?.supported,
          createdAt: entry?.created_at,
        });
        if (model) models.push(model);
      }
      if (hasMore !== true || typeof lastId !== 'string' || !lastId || lastId === after) break;
      after = lastId;
    }
    return models;
  },
});
