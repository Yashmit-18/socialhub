/**
 * TEST-ONLY stand-in for the three AI providers (Anthropic, OpenAI, Google Gemini), installed
 * through setAiTransportForTests (refused outside NODE_ENV=test). It answers the endpoints
 * the adapters call with real Response objects in each provider's own JSON shape, and it
 * holds a request to what the real APIs hold it to: the key header, Anthropic's version
 * header, the required body fields, and no sampling parameters. So the adapters are
 * exercised end to end, down to the bytes they would send.
 *
 * The shapes follow the providers' published references as read on 2026-11-30. This is not
 * a substitute for a check against the real providers: a test that passes here proves how
 * the adapters build requests and read answers, not that a provider accepts them.
 *
 * It is only ever asked while the server's AI mode is LIVE (setAiSettingsForTests), because
 * the adapters' HTTP layer sends nothing in any other mode.
 */
import { AI_ERROR_KINDS, AI_FINISH_REASONS, AI_PROVIDERS } from '@socialhub/shared';
import { AI_HOSTS, setAiTransportForTests } from '../src/integrations/ai/http.js';

/** Shaped like provider keys, and not keys: no real key belongs in a test. */
export const AI_TEST_KEYS = Object.freeze({
  ANTHROPIC: 'sk-ant-test-SECRET-0123456789abcdefABCDEF',
  OPENAI: 'sk-test-SECRET-0123456789abcdefABCDEF',
  GEMINI: 'AIzaTEST-SECRET-0123456789abcdefABCD',
});

/**
 * A key that matches none of the patterns the sanitiser knows (Google's newer keys have no
 * documented prefix): only the literal removal of the key that was used can catch it.
 */
export const AI_TEST_KEY_UNPATTERNED = 'zq9.TEST-SECRET-0123456789abcdefABCDEF';

const K = AI_ERROR_KINDS;
const F = AI_FINISH_REASONS;
const { ANTHROPIC, OPENAI, GEMINI } = AI_PROVIDERS;

const PROVIDER_BY_HOST = new Map(
  Object.entries(AI_HOSTS).map(([provider, origin]) => [new URL(origin).host, provider]),
);

const DEFAULT_MODELS = Object.freeze([
  {
    id: 'test-model-a',
    displayName: 'Test model A',
    inputTokenLimit: 200_000,
    outputTokenLimit: 64_000,
    structuredOutput: true,
    createdAt: '2026-01-15T00:00:00.000Z',
  },
  {
    id: 'test-model-b',
    displayName: 'Test model B',
    inputTokenLimit: 100_000,
    outputTokenLimit: 8192,
    structuredOutput: false,
    createdAt: '2026-02-20T00:00:00.000Z',
  },
]);

const UNDOCUMENTED = 'An error that no reference documents.';
const base64url = (value) => Buffer.from(String(value)).toString('base64url');
const fromBase64url = (value) => Number(Buffer.from(value, 'base64url').toString());
const optional = (name, value) => (value === undefined ? {} : { [name]: value });

/** What a scripted generation says, with the defaults: the text OK, 5 tokens in and 2 out. */
function generation(answer, id) {
  const finish = answer.finish ?? F.STOP;
  const refused = finish === F.CONTENT_BLOCKED;
  return {
    text: answer.text ?? (refused ? '' : 'OK'),
    inputTokens: answer.inputTokens ?? 5,
    outputTokens: answer.outputTokens ?? (refused ? 0 : 2),
    cachedInputTokens: answer.cachedInputTokens,
    reasoningTokens: answer.reasoningTokens,
    finish,
    refused,
    requestId: answer.requestId ?? id,
    model: answer.model,
    /** `usage: null` in a script makes the provider report no token counts at all. */
    withUsage: answer.usage !== null,
  };
}

/* ------------------------------------------------------------------ Anthropic */

const anthropicError = (status, type, message, { code, retryAfter, requestId } = {}) => ({
  status,
  json: {
    type: 'error',
    error: { type, message, ...(code ? { details: { error_code: code } } : {}) },
    request_id: requestId ?? 'req_fake_error',
  },
  headers: {
    'request-id': requestId ?? 'req_fake_error',
    ...optional('retry-after', retryAfter === undefined ? undefined : String(retryAfter)),
  },
});

const anthropic = {
  route: (method, path) =>
    method === 'POST' && path === '/v1/messages'
      ? 'generate'
      : method === 'GET' && path === '/v1/models'
        ? 'models'
        : null,
  key: (headers) => headers['x-api-key'] ?? null,
  model: (call) => call.json?.model,
  notFound: () =>
    anthropicError(404, 'not_found_error', 'The requested resource could not be found.'),
  rejected: (message) => anthropicError(400, 'invalid_request_error', message),

  /** What the real API refuses with a 400, or null. */
  problem(call) {
    if (!call.headers['anthropic-version']) return 'anthropic-version: header is required';
    if (call.kind !== 'generate') return null;
    const body = call.json ?? {};
    if (typeof body.model !== 'string' || !body.model) return 'model: Field required';
    if (!Number.isInteger(body.max_tokens) || body.max_tokens < 1) {
      return 'max_tokens: Input should be greater than or equal to 1';
    }
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return 'messages: at least one message is required';
    }
    if (body.messages.at(-1).role !== 'user') {
      return 'This model does not support assistant message prefill. The conversation must end with a user message.';
    }
    for (const name of ['temperature', 'top_p', 'top_k', 'stream']) {
      if (name in body) return `${name}: this parameter is not supported`;
    }
    return null;
  },

  error(kind, { model, retryAfter }) {
    switch (kind) {
      case K.AUTH:
        return anthropicError(401, 'authentication_error', 'invalid x-api-key');
      case K.PERMISSION:
        return anthropicError(
          403,
          'permission_error',
          'Your API key does not have permission to use the specified resource.',
        );
      case K.RATE_LIMITED:
        return anthropicError(
          429,
          'rate_limit_error',
          "This request would exceed your organization's rate limit of 400,000 output tokens per minute.",
          { retryAfter },
        );
      case K.QUOTA_EXHAUSTED:
        // The monthly spend cap of the usage tier: a 429 with a code and no retry-after.
        return anthropicError(
          429,
          'rate_limit_error',
          "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-12-01 at 00:00 UTC.",
          { code: 'enforced_spend_limit_reached' },
        );
      case K.OVERLOADED:
        return anthropicError(529, 'overloaded_error', 'Overloaded', { retryAfter });
      case K.TIMEOUT:
        return anthropicError(504, 'timeout_error', 'The request timed out.');
      case K.INVALID_REQUEST:
        return anthropicError(
          400,
          'invalid_request_error',
          'This model does not support assistant message prefill. The conversation must end with a user message.',
        );
      case K.MODEL_NOT_FOUND:
        return anthropicError(404, 'not_found_error', `model: ${model ?? 'unknown'}`);
      case K.TRANSIENT:
        return anthropicError(500, 'api_error', 'Internal server error', { retryAfter });
      case K.CONTENT_BLOCKED:
        return this.generated(
          { finish: F.CONTENT_BLOCKED },
          { json: { model } },
          'req_fake_refusal',
        );
      default:
        return anthropicError(418, 'teapot_error', UNDOCUMENTED);
    }
  },

  generated(answer, call, id) {
    const g = generation(answer, id);
    const json = {
      id: `msg_${id}`,
      type: 'message',
      role: 'assistant',
      model: g.model ?? call.json.model,
      content: g.text === '' ? [] : [{ type: 'text', text: g.text }],
      stop_reason: {
        [F.STOP]: 'end_turn',
        [F.LENGTH]: 'max_tokens',
        [F.CONTENT_BLOCKED]: 'refusal',
        [F.OTHER]: 'pause_turn',
      }[g.finish],
      stop_sequence: null,
      stop_details: g.refused
        ? {
            type: 'refusal',
            category: 'cyber',
            explanation: 'This request was declined because it could enable cyber harm.',
          }
        : null,
    };
    if (g.withUsage) {
      // `input_tokens` is the part that was not cached; the cache counts come beside it.
      json.usage = {
        input_tokens: g.inputTokens - (g.cachedInputTokens ?? 0),
        ...(g.cachedInputTokens === undefined
          ? {}
          : { cache_creation_input_tokens: 0, cache_read_input_tokens: g.cachedInputTokens }),
        output_tokens: g.outputTokens,
        ...(g.reasoningTokens === undefined
          ? {}
          : { output_tokens_details: { thinking_tokens: g.reasoningTokens } }),
      };
    }
    return { status: 200, json, headers: { 'request-id': g.requestId } };
  },

  /** Pages like the real list: `limit` (default 20), then `after_id` = the last id seen. */
  models(list, call, pageSize) {
    const limit = Math.min(Number(call.query.limit ?? 20), pageSize);
    const start = call.query.after_id
      ? list.findIndex((model) => model.id === call.query.after_id) + 1
      : 0;
    const page = list.slice(start, start + limit);
    return {
      status: 200,
      json: {
        data: page.map((model) => ({
          type: 'model',
          id: model.id,
          display_name: model.displayName ?? model.id,
          created_at: model.createdAt ?? '2026-01-01T00:00:00Z',
          lifecycle: 'active',
          line: null,
          deprecated_at: null,
          retires_at: null,
          max_input_tokens: model.inputTokenLimit ?? null,
          max_tokens: model.outputTokenLimit ?? null,
          capabilities:
            typeof model.structuredOutput === 'boolean'
              ? { structured_outputs: { supported: model.structuredOutput } }
              : null,
        })),
        first_id: page[0]?.id ?? null,
        has_more: start + page.length < list.length,
        last_id: page.at(-1)?.id ?? null,
      },
      headers: { 'request-id': 'req_fake_models' },
    };
  },
};

/* --------------------------------------------------------------------- OpenAI */

const openaiError = (status, type, code, message, { param = null, retryAfter } = {}) => ({
  status,
  json: { error: { message, type, param, code } },
  headers: {
    'x-request-id': 'req_fake_error',
    ...optional('retry-after', retryAfter === undefined ? undefined : String(retryAfter)),
  },
});

const openai = {
  route: (method, path) =>
    method === 'POST' && path === '/v1/responses'
      ? 'generate'
      : method === 'GET' && path === '/v1/models'
        ? 'models'
        : null,
  key: (headers) => /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1] ?? null,
  model: (call) => call.json?.model,
  notFound: () => openaiError(404, 'invalid_request_error', null, 'Unknown request URL.'),
  rejected: (message) => openaiError(400, 'invalid_request_error', null, message),

  problem(call) {
    if (call.kind !== 'generate') return null;
    const body = call.json ?? {};
    if (typeof body.model !== 'string' || !body.model)
      return "Missing required parameter: 'model'.";
    if (body.input === undefined) return "Missing required parameter: 'input'.";
    if ('max_output_tokens' in body) {
      if (!Number.isInteger(body.max_output_tokens) || body.max_output_tokens < 16) {
        return "Invalid 'max_output_tokens': integer below minimum value. Expected a value >= 16.";
      }
    }
    for (const name of ['temperature', 'top_p', 'top_logprobs', 'stream']) {
      if (name in body) return `Unsupported parameter: '${name}'.`;
    }
    return null;
  },

  error(kind, { model, retryAfter, key }) {
    switch (kind) {
      case K.AUTH: {
        // The real message has echoed a masked copy of the key, which is why provider text is
        // sanitised before it is kept.
        const masked = key ? `${key.slice(0, 8)}${'*'.repeat(24)}${key.slice(-4)}` : 'sk-****';
        return openaiError(
          401,
          'invalid_request_error',
          'invalid_api_key',
          `Incorrect API key provided: ${masked}. You can find your API key at https://platform.openai.com/account/api-keys.`,
        );
      }
      case K.PERMISSION:
        return openaiError(
          403,
          'invalid_request_error',
          null,
          'You have insufficient permissions for this operation.',
        );
      case K.RATE_LIMITED:
        return openaiError(
          429,
          'rate_limit_error',
          'slow_down',
          'Your request rate increased too quickly. Reduce your request rate and increase it gradually.',
          { retryAfter },
        );
      case K.QUOTA_EXHAUSTED:
        // A 429 like a rate limit; only the code and the type say that a retry cannot help.
        return openaiError(
          429,
          'insufficient_quota',
          'credit_balance_exhausted',
          'Your organization has no prepaid credits remaining. Add credits to continue using the API.',
        );
      case K.OVERLOADED:
        return openaiError(
          503,
          'service_unavailable_error',
          'server_is_overloaded',
          'The requested model is temporarily overloaded. Please retry your request after a brief delay.',
          { retryAfter },
        );
      case K.TIMEOUT:
        return openaiError(504, 'server_error', null, 'The request timed out.');
      case K.INVALID_REQUEST:
        return openaiError(
          400,
          'invalid_request_error',
          null,
          'Invalid `service_tier` argument: The requested service tier is not allowed for this project.',
          { param: 'service_tier' },
        );
      case K.MODEL_NOT_FOUND:
        return openaiError(
          404,
          'invalid_request_error',
          'model_not_found',
          `The model \`${model ?? 'unknown'}\` does not exist or you do not have access to it.`,
        );
      case K.TRANSIENT:
        return openaiError(
          500,
          'server_error',
          null,
          'The server had an error while processing your request.',
          { retryAfter },
        );
      case K.CONTENT_BLOCKED:
        return this.generated(
          { finish: F.CONTENT_BLOCKED },
          { json: { model } },
          'req_fake_refusal',
        );
      default:
        return openaiError(418, 'teapot_error', null, UNDOCUMENTED);
    }
  },

  generated(answer, call, id) {
    const g = generation(answer, id);
    const message = {
      type: 'message',
      id: `msg_${id}`,
      status: 'completed',
      role: 'assistant',
      content: g.refused
        ? [{ type: 'refusal', refusal: "I'm sorry, I cannot assist with that request." }]
        : [{ type: 'output_text', text: g.text, annotations: [], logprobs: [] }],
    };
    const cut = g.finish === F.LENGTH || g.finish === F.OTHER;
    const json = {
      id: `resp_${id}`,
      object: 'response',
      created_at: 1796033000,
      // A refusal is a part of a response that is still "completed".
      status: cut ? 'incomplete' : 'completed',
      error: null,
      incomplete_details: cut
        ? { reason: g.finish === F.LENGTH ? 'max_output_tokens' : 'max_messages' }
        : null,
      instructions: call.json.instructions ?? null,
      max_output_tokens: call.json.max_output_tokens ?? null,
      model: g.model ?? call.json.model,
      output: [
        // Reasoning models put a reasoning item first; a cap spent on it leaves no message.
        ...(g.reasoningTokens ? [{ type: 'reasoning', id: `rs_${id}`, summary: [] }] : []),
        ...(g.text === '' && !g.refused ? [] : [message]),
      ],
      store: call.json.store ?? true,
    };
    if (g.withUsage) {
      // `input_tokens` already includes the cached tokens, `output_tokens` the reasoning.
      json.usage = {
        input_tokens: g.inputTokens,
        ...(g.cachedInputTokens === undefined
          ? {}
          : { input_tokens_details: { cached_tokens: g.cachedInputTokens } }),
        output_tokens: g.outputTokens,
        ...(g.reasoningTokens === undefined
          ? {}
          : { output_tokens_details: { reasoning_tokens: g.reasoningTokens } }),
        total_tokens: g.inputTokens + g.outputTokens,
      };
    }
    return { status: 200, json, headers: { 'x-request-id': g.requestId } };
  },

  /** One response with everything: the real list has no pages and says nothing but ids. */
  models(list) {
    return {
      status: 200,
      json: {
        object: 'list',
        data: list.map((model) => ({
          id: model.id,
          object: 'model',
          created: model.createdAt ? Math.floor(Date.parse(model.createdAt) / 1000) : 1686935002,
          owned_by: 'openai',
          shutdown_date: null,
        })),
      },
      headers: { 'x-request-id': 'req_fake_models' },
    };
  },
};

/* --------------------------------------------------------------------- Gemini */

const geminiError = (status, rpcStatus, message, { details, retryAfter } = {}) => ({
  status,
  json: { error: { code: status, message, status: rpcStatus, ...optional('details', details) } },
  headers: optional('retry-after', retryAfter === undefined ? undefined : String(retryAfter)),
});

const GEMINI_GENERATE = /^\/v1beta\/models\/([^/]+):generateContent$/;

const gemini = {
  route: (method, path) =>
    method === 'POST' && GEMINI_GENERATE.test(path)
      ? 'generate'
      : method === 'GET' && path === '/v1beta/models'
        ? 'models'
        : null,
  key: (headers) => headers['x-goog-api-key'] ?? null,
  model: (call) => GEMINI_GENERATE.exec(call.path)?.[1],
  notFound: () => geminiError(404, 'NOT_FOUND', 'Requested entity was not found.'),
  rejected: (message) => geminiError(400, 'INVALID_ARGUMENT', message),

  problem(call) {
    if (call.kind !== 'generate') return null;
    const body = call.json ?? {};
    if (!Array.isArray(body.contents) || body.contents.length === 0) {
      return 'GenerateContentRequest.contents: contents is not specified';
    }
    if (body.contents.at(-1).role === 'model') {
      return 'Please ensure that the last turn in the request is a user turn.';
    }
    for (const name of ['temperature', 'topP', 'topK', 'candidateCount']) {
      if (name in (body.generationConfig ?? {})) {
        return `Invalid JSON payload received. "${name}" is not supported by this model.`;
      }
    }
    return null;
  },

  error(kind, { model, retryAfter }) {
    switch (kind) {
      case K.AUTH:
        // An invalid key is an HTTP 400 here, told apart only by the reason in the details.
        return geminiError(
          400,
          'INVALID_ARGUMENT',
          'API key not valid. Please pass a valid API key.',
          {
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                reason: 'API_KEY_INVALID',
                domain: 'googleapis.com',
                metadata: { service: 'generativelanguage.googleapis.com' },
              },
              {
                '@type': 'type.googleapis.com/google.rpc.LocalizedMessage',
                locale: 'en-US',
                message: 'API key not valid. Please pass a valid API key.',
              },
            ],
          },
        );
      case K.PERMISSION:
        return geminiError(
          403,
          'PERMISSION_DENIED',
          'Your API key was reported as leaked. Please use another API key.',
        );
      case K.RATE_LIMITED:
        return geminiError(
          429,
          'RESOURCE_EXHAUSTED',
          'Resource has been exhausted (e.g. check quota).',
          { retryAfter },
        );
      case K.QUOTA_EXHAUSTED:
        return geminiError(402, 'RESOURCE_EXHAUSTED', 'Your Prepay credit balance is depleted.');
      case K.OVERLOADED:
        return geminiError(503, 'UNAVAILABLE', 'The model is overloaded. Please try again later.', {
          retryAfter,
        });
      case K.TIMEOUT:
        return geminiError(
          504,
          'DEADLINE_EXCEEDED',
          'Deadline expired before operation could complete.',
        );
      case K.INVALID_REQUEST:
        return geminiError(
          400,
          'INVALID_ARGUMENT',
          'Invalid JSON payload received. Unknown name "maxOutputToken" at \'generation_config\': Cannot find field.',
        );
      case K.MODEL_NOT_FOUND:
        return geminiError(
          404,
          'NOT_FOUND',
          `models/${model ?? 'unknown'} is not found for API version v1beta, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.`,
        );
      case K.TRANSIENT:
        return geminiError(500, 'INTERNAL', 'An internal error has occurred.', { retryAfter });
      case K.CONTENT_BLOCKED:
        return this.generated({ finish: F.CONTENT_BLOCKED, model }, {}, 'fake-response-blocked');
      default:
        return geminiError(418, 'UNDOCUMENTED', UNDOCUMENTED);
    }
  },

  generated(answer, call, id) {
    const g = generation(answer, id);
    // Google leaves out a counter that is zero.
    const counter = (name, value) => (value ? { [name]: value } : {});
    const json = g.refused
      ? { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }
      : {
          candidates: [
            {
              content: { role: 'model', parts: [{ text: g.text }] },
              finishReason: { [F.STOP]: 'STOP', [F.LENGTH]: 'MAX_TOKENS', [F.OTHER]: 'OTHER' }[
                g.finish
              ],
              index: 0,
            },
          ],
        };
    if (g.withUsage) {
      // The candidates count does not include the thoughts; the prompt count includes the cache.
      json.usageMetadata = {
        ...counter('promptTokenCount', g.inputTokens),
        ...counter('candidatesTokenCount', g.outputTokens - (g.reasoningTokens ?? 0)),
        ...counter('thoughtsTokenCount', g.reasoningTokens),
        ...counter('cachedContentTokenCount', g.cachedInputTokens),
        totalTokenCount: g.inputTokens + g.outputTokens,
      };
    }
    json.modelVersion = g.model ?? this.model(call);
    json.responseId = g.requestId;
    return { status: 200, json };
  },

  /** Pages like the real list: `pageSize` (default 50), then `pageToken` = `nextPageToken`. */
  models(list, call, pageSize) {
    const limit = Math.min(Number(call.query.pageSize ?? 50), pageSize);
    const start = call.query.pageToken ? fromBase64url(call.query.pageToken) : 0;
    const page = list.slice(start, start + limit);
    const next = start + page.length;
    return {
      status: 200,
      json: {
        models: page.map((model) => ({
          name: `models/${model.id}`,
          baseModelId: model.id,
          version: '1',
          displayName: model.displayName ?? model.id,
          description: 'A model of the fake provider.',
          ...optional('inputTokenLimit', model.inputTokenLimit ?? undefined),
          ...optional('outputTokenLimit', model.outputTokenLimit ?? undefined),
          supportedGenerationMethods: model.generationMethods ?? ['generateContent', 'countTokens'],
        })),
        ...(next < list.length ? { nextPageToken: base64url(next) } : {}),
      },
    };
  },
};

const SHAPES = Object.freeze({ [ANTHROPIC]: anthropic, [OPENAI]: openai, [GEMINI]: gemini });

const isRawAnswer = (answer) =>
  answer !== null &&
  typeof answer === 'object' &&
  !Array.isArray(answer) &&
  typeof answer.status === 'number';

/** A Response from `{ status, json, text, headers }`; `text` is for a body that is not JSON. */
function toResponse({ status, json, text, headers = {} }) {
  const body = text ?? (json === undefined ? null : JSON.stringify(json));
  return new Response(body, {
    status,
    headers: { ...(text === undefined ? { 'content-type': 'application/json' } : {}), ...headers },
  });
}

export class FakeAi {
  /** `pageSize` caps a page of the model lists that have pages (Anthropic, Gemini). */
  constructor({ pageSize = 1000 } = {}) {
    this.pageSize = pageSize;
    /**
     * Every request that reached the fake, in order:
     * { provider, kind: 'models' | 'generate' | null, method, host, path, query, headers
     *   (lower-case names), json, redirect }. `kind` is null for an endpoint the fake does
     * not know.
     */
    this.calls = [];
    this.scripts = { models: new Map(), generate: new Map() };
    this.failures = [];
  }

  install() {
    setAiTransportForTests((url, init) => this.handle(url, init));
    return this;
  }

  uninstall() {
    setAiTransportForTests();
  }

  /* ------------------------------------------------------------- scenario setup */

  /**
   * What the provider's model list answers from now on. `answer` is a list of models
   * ({ id, displayName, inputTokenLimit, outputTokenLimit, structuredOutput, createdAt }, or
   * just ids; Gemini also takes `generationMethods`), a raw `{ status, json, headers }`
   * (or `text` for a body that is not JSON), an Error (the network fails), or a function
   * `(call, n) => any of those`, where `n` counts this provider's model-list calls from 1.
   * Without a script the list holds test-model-a and test-model-b.
   */
  onModels(provider, answer) {
    this.scripts.models.set(provider, answer);
    return this;
  }

  /**
   * What a generation answers from now on. `answer` is
   * { text, inputTokens, outputTokens, finish (an AI_FINISH_REASONS value), requestId, model,
   *   cachedInputTokens, reasoningTokens, usage: null (to report no token counts) },
   * a raw `{ status, json, headers }`, an Error, or a function `(call, n) => any of those`.
   * Without a script the answer is the text OK, 5 tokens in and 2 out.
   */
  onGenerate(provider, answer) {
    this.scripts.generate.set(provider, answer);
    return this;
  }

  /**
   * Makes the next `times` calls (all of them by default) fail the way the provider reports
   * that kind of failure: its own status, error body and headers. CONTENT_BLOCKED is the
   * provider's HTTP 200 with a refused answer. `retryAfter` (seconds, or an HTTP date) adds a
   * Retry-After header. `message` replaces the text the provider's error body carries, to try
   * what happens when a provider writes something particular (a key, for example). After
   * `times` failures the script, or the default, answers again. Failures are used up in the
   * order they were asked for.
   */
  failWith(provider, kind, { on = 'generate', times = Infinity, retryAfter, message } = {}) {
    if (!Object.hasOwn(K, kind)) throw new Error(`FakeAi: ${kind} is not an AI error kind`);
    if (!Object.hasOwn(this.scripts, on)) throw new Error(`FakeAi: cannot fail "${on}"`);
    if (kind === K.CONTENT_BLOCKED && on !== 'generate') {
      throw new Error('FakeAi: only a generation can be blocked');
    }
    this.failures.push({ provider, kind, on, left: times, retryAfter, message });
    return this;
  }

  generateCalls(provider) {
    return this.calls.filter(
      (call) => call.kind === 'generate' && (!provider || call.provider === provider),
    );
  }

  modelCalls(provider) {
    return this.calls.filter(
      (call) => call.kind === 'models' && (!provider || call.provider === provider),
    );
  }

  /** Every key that arrived in a provider's key header. */
  keysSeen() {
    return new Set(
      this.calls.map((call) => SHAPES[call.provider].key(call.headers)).filter(Boolean),
    );
  }

  /* ------------------------------------------------------------------- handlers */

  async handle(rawUrl, init = {}) {
    const url = new URL(rawUrl);
    const provider = url.protocol === 'https:' ? PROVIDER_BY_HOST.get(url.host) : undefined;
    if (!provider) throw new Error(`FakeAi: ${url.origin} is not an AI provider`);
    const shape = SHAPES[provider];
    const method = (init.method ?? 'GET').toUpperCase();
    const call = {
      provider,
      kind: shape.route(method, url.pathname),
      method,
      host: url.host,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: Object.fromEntries(new Headers(init.headers)),
      json: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      redirect: init.redirect,
    };
    this.calls.push(call);
    const n = this.calls.filter((c) => c.provider === provider && c.kind === call.kind).length;
    return toResponse(await this.answer(shape, call, n));
  }

  async answer(shape, call, n) {
    const key = shape.key(call.headers);
    // Without the key header: what the provider answers to a key it does not know.
    if (!key) return shape.error(K.AUTH, { model: shape.model(call) });
    if (!call.kind) return shape.notFound();
    const problem = shape.problem(call);
    if (problem) return shape.rejected(problem);

    const failure = this.failures.find(
      (f) => f.provider === call.provider && f.on === call.kind && f.left > 0,
    );
    if (failure) {
      failure.left -= 1;
      const answer = shape.error(failure.kind, {
        model: shape.model(call),
        retryAfter: failure.retryAfter,
        key,
      });
      // Every provider's error body carries its text at `error.message`.
      if (failure.message !== undefined && answer.json?.error) {
        answer.json.error.message = failure.message;
      }
      return answer;
    }

    let scripted = this.scripts[call.kind].get(call.provider);
    if (typeof scripted === 'function') scripted = await scripted(call, n);
    if (scripted instanceof Error) throw scripted;
    if (isRawAnswer(scripted)) return scripted;
    if (call.kind === 'models') {
      const list = (scripted ?? DEFAULT_MODELS).map((model) =>
        typeof model === 'string' ? { id: model } : model,
      );
      return shape.models(list, call, this.pageSize);
    }
    return shape.generated(scripted ?? {}, call, `fake_${this.calls.length}`);
  }
}
