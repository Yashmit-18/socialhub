import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_ERROR_KINDS, AI_LIMITS, AI_PROVIDER_LIST } from '@socialhub/shared';
import {
  AI_ERROR_MESSAGES,
  AiProviderError,
  safeProviderToken,
  sanitizeAiText,
} from '../src/integrations/ai/aiError.js';
import { anthropicAdapter } from '../src/integrations/ai/anthropic.js';
import { GEMINI_FALLBACK_MODELS, geminiAdapter } from '../src/integrations/ai/gemini.js';
import { AI_HOSTS, setAiTransportForTests } from '../src/integrations/ai/http.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import * as registry from '../src/integrations/ai/index.js';
import { openaiAdapter } from '../src/integrations/ai/openai.js';
import { AI_TEST_KEYS, FakeAi } from './fakeAi.js';

/**
 * The REAL Anthropic, OpenAI and Gemini adapters, driven against a FAKE provider
 * (test/fakeAi.js) that answers in each provider's own JSON shape, as its published reference
 * described it on 2026-11-30.
 *
 * These tests prove how the adapters build requests and read answers. They do NOT prove that
 * a provider accepts those requests or answers in those shapes: nothing here has run against
 * a real API, and only a call with a real key can show that.
 */

const { aiGenerate, aiListModels } = registry;
const K = AI_ERROR_KINDS;
const MODEL = 'test-model-a';
const SYSTEM = 'You write short titles.';
const PROMPT = 'Write a title for a post about tea.';
const SCHEMA = Object.freeze({
  type: 'object',
  properties: { title: { type: 'string' }, count: { type: 'integer' } },
  required: ['title', 'count'],
  additionalProperties: false,
});
const NO_USAGE = {
  inputTokens: null,
  outputTokens: null,
  cachedInputTokens: null,
  reasoningTokens: null,
};
const usage = (inputTokens, outputTokens, cachedInputTokens = null, reasoningTokens = null) => ({
  inputTokens,
  outputTokens,
  cachedInputTokens,
  reasoningTokens,
});

/** The sentence each kind is reported with: the copy people see, pinned here word for word. */
const sentences = (name, model = MODEL) => ({
  [K.AUTH]: `${name} did not accept this API key.`,
  [K.PERMISSION]: `${name} refused this request. The key is not allowed to use this model or feature.`,
  [K.RATE_LIMITED]: `${name} is limiting requests for this key right now.`,
  [K.QUOTA_EXHAUSTED]: `${name} reports that this account has no credit left or has reached its spending limit.`,
  [K.OVERLOADED]: `${name} is overloaded right now.`,
  [K.TIMEOUT]: `${name} did not answer in time.`,
  [K.INVALID_REQUEST]: `${name} did not accept the request`,
  [K.MODEL_NOT_FOUND]: `${name} does not offer the model "${model}" to this key.`,
  [K.CONTENT_BLOCKED]: `${name} declined to answer this request.`,
  [K.TRANSIENT]: `${name} could not be reached or had a temporary problem.`,
  [K.UNKNOWN]: `${name} returned an unexpected answer`,
});

const caught = (promise) =>
  promise.then(
    () => {
      throw new Error('Expected the call to fail');
    },
    (err) => err,
  );

/** Everything a text can hide in an error: its message, its stack, its fields, its cause. */
const everythingIn = (err) =>
  [
    inspect(err, { depth: 8, showHidden: true }),
    JSON.stringify(err),
    JSON.stringify(err.toLog()),
    String(err),
    err.stack,
  ].join('\n');

const ANTHROPIC_THINKING = {
  id: 'msg_01Hq7ZkT3vXcU6m2pJwR8sYb',
  type: 'message',
  role: 'assistant',
  model: 'claude-haiku-5-5',
  content: [
    { type: 'thinking', thinking: '', signature: 'EosnCkYICxIMMb3LzNrMuQ9kT2hYc1pXb0ZqQ2xhdWRl' },
    { type: 'text', text: 'o', citations: null },
    { type: 'tool_use', id: 'toolu_1', name: 'unused', input: {} },
    { type: 'text', text: 'k', citations: null },
  ],
  stop_reason: 'end_turn',
  stop_sequence: null,
  stop_details: null,
  container: null,
  diagnostics: null,
  usage: {
    input_tokens: 24,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 },
    output_tokens: 41,
    output_tokens_details: { thinking_tokens: 33 },
    server_tool_use: null,
    service_tier: 'standard',
    speed: 'standard',
    inference_geo: 'global',
  },
};

const OPENAI_REASONING = {
  id: 'resp_0b6f1d2c9a8e7f6051d2c3b4a5968778695a4b3c2d1e0f90',
  object: 'response',
  created_at: 1796033000,
  status: 'completed',
  completed_at: 1796033002,
  error: null,
  incomplete_details: null,
  instructions: 'You are a concise assistant.',
  max_output_tokens: 1024,
  model: 'gpt-6-luna',
  output: [
    {
      type: 'reasoning',
      id: 'rs_0b6f1d2c9a8e7f6051d2c3b4a5968778695a4b3c2d1e0f91',
      summary: [],
      encrypted_content: 'gAAAAABpLk3Qm0Zr1cT8vXw2yN5bJ4hD7fS9',
    },
    {
      type: 'message',
      id: 'msg_0b6f1d2c9a8e7f6051d2c3b4a5968778695a4b3c2d1e0f92',
      status: 'completed',
      role: 'assistant',
      content: [
        { type: 'output_text', text: 'o', annotations: [], logprobs: [] },
        { type: 'output_text', text: 'k', annotations: [], logprobs: [] },
      ],
    },
  ],
  store: false,
  text: { format: { type: 'text' } },
  usage: {
    input_tokens: 27,
    input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    output_tokens: 38,
    output_tokens_details: { reasoning_tokens: 32 },
    total_tokens: 65,
  },
};

const OPENAI_CAP_REACHED = {
  id: 'resp_0c7a2e3d4b5f60718293a4b5c6d7e8f90a1b2c3d4e5f6071',
  object: 'response',
  created_at: 1796033100,
  status: 'incomplete',
  error: null,
  incomplete_details: { reason: 'max_output_tokens' },
  max_output_tokens: 64,
  model: 'gpt-6.2-sol',
  output: [
    { type: 'reasoning', id: 'rs_0c7a2e3d4b5f60718293a4b5c6d7e8f90a1b2c3d4e5f6072', summary: [] },
  ],
  usage: {
    input_tokens: 27,
    input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    output_tokens: 64,
    output_tokens_details: { reasoning_tokens: 64 },
    total_tokens: 91,
  },
};

const OPENAI_REFUSAL = {
  id: 'resp_1234567890',
  object: 'response',
  created_at: 1721596428,
  status: 'completed',
  completed_at: 1721596429,
  error: null,
  incomplete_details: null,
  input: [],
  instructions: null,
  max_output_tokens: null,
  model: 'gpt-4o-2024-08-06',
  output: [
    {
      id: 'msg_1234567890',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'refusal', refusal: "I'm sorry, I cannot assist with that request." }],
    },
  ],
  usage: {
    input_tokens: 81,
    output_tokens: 11,
    total_tokens: 92,
    output_tokens_details: { reasoning_tokens: 0 },
  },
};

const GEMINI_THINKING = {
  candidates: [
    {
      content: {
        role: 'model',
        parts: [
          { text: 'A summary of the thinking, which is not the answer.', thought: true },
          { text: 'o' },
          { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
          { text: 'k', thoughtSignature: 'CiQBjz1rX0kq3mVtY2hhbmdlLW1lLXNpZ25hdHVyZQ==' },
        ],
      },
      finishReason: 'STOP',
      index: 0,
    },
  ],
  usageMetadata: {
    promptTokenCount: 19,
    candidatesTokenCount: 1,
    thoughtsTokenCount: 24,
    totalTokenCount: 44,
    promptTokensDetails: [{ modality: 'TEXT', tokenCount: 19 }],
  },
  modelVersion: 'gemini-3.5-flash-lite',
  responseId: 'mAitaLmkHPPlz7IPvtfUqQ4',
};

const GEMINI_CAP_REACHED = {
  candidates: [
    { content: { role: 'model', parts: [{ text: '' }] }, finishReason: 'MAX_TOKENS', index: 0 },
  ],
  usageMetadata: {
    promptTokenCount: 19,
    candidatesTokenCount: 0,
    thoughtsTokenCount: 64,
    totalTokenCount: 83,
  },
  modelVersion: 'gemini-4-hydrogen',
  responseId: 'nxitaKe2GdXlz7IPzNfUwQ1',
};

const anthropicBody = (type, message, code) => ({
  type: 'error',
  error: { type, message, ...(code ? { details: { error_code: code } } : {}) },
  request_id: 'req_011CSHoEeqs5C35K2UUqR7Fy',
});
const openaiBody = (type, code, message, param = null) => ({
  error: { message, type, param, code },
});
const geminiBody = (status, rpcStatus, message, details) => ({
  error: { code: status, message, status: rpcStatus, ...(details ? { details } : {}) },
});

/** What differs between the providers, in one place; the tests below are the same for all. */
const CASES = [
  {
    provider: 'ANTHROPIC',
    name: 'Anthropic',
    adapter: anthropicAdapter,
    adapterName: 'anthropic',
    key: AI_TEST_KEYS.ANTHROPIC,
    generatePath: '/v1/messages',
    modelsPath: '/v1/models',
    headers: (key) => ({
      accept: 'application/json',
      'anthropic-version': '2026-10-21',
      'content-type': 'application/json',
      'x-api-key': key,
    }),
    body: ({ system, schema } = {}) => ({
      model: MODEL,
      max_tokens: 256,
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: PROMPT }],
      ...(schema ? { output_config: { format: { type: 'json_schema', schema } } } : {}),
    }),
    statuses: {
      AUTH: 401,
      PERMISSION: 403,
      RATE_LIMITED: 429,
      QUOTA_EXHAUSTED: 429,
      OVERLOADED: 529,
      TIMEOUT: 504,
      INVALID_REQUEST: 400,
      MODEL_NOT_FOUND: 404,
      TRANSIENT: 500,
      UNKNOWN: 418,
    },
    thinking: {
      raw: {
        status: 200,
        json: ANTHROPIC_THINKING,
        headers: { 'request-id': 'req_018EeWyXxfu5pfWkrYcMdjWG' },
      },
      result: {
        text: 'ok',
        usage: usage(24, 41, 0, 33),
        finishReason: 'STOP',
        model: 'claude-haiku-5-5',
        requestId: 'req_018EeWyXxfu5pfWkrYcMdjWG',
      },
    },
    capReached: {
      raw: {
        status: 200,
        json: {
          ...ANTHROPIC_THINKING,
          content: [ANTHROPIC_THINKING.content[0]],
          stop_reason: 'max_tokens',
        },
        headers: { 'request-id': 'req_cap' },
      },
      result: {
        text: '',
        usage: usage(24, 41, 0, 33),
        finishReason: 'LENGTH',
        model: 'claude-haiku-5-5',
        requestId: 'req_cap',
      },
    },
    refused: [
      {
        raw: {
          status: 200,
          json: {
            id: 'msg_01XFUDYJgAACzvnptvVoYEL',
            type: 'message',
            role: 'assistant',
            model: 'claude-fable-5',
            content: [],
            stop_reason: 'refusal',
            stop_details: {
              type: 'refusal',
              category: 'cyber',
              explanation: 'This request was declined because it could enable cyber harm.',
            },
            usage: { input_tokens: 412, output_tokens: 0 },
          },
          headers: { 'request-id': 'req_refused' },
        },
        error: {
          usage: usage(412, 0),
          providerType: 'refusal',
          providerCode: 'cyber',
          requestId: 'req_refused',
        },
      },
    ],
    errorBody: (message, { type = 'invalid_request_error', code } = {}) =>
      anthropicBody(type, message, code),
    echoes: (key) => ({
      status: 400,
      json: {
        type: 'error',
        error: { type: key, message: `Rejected ${key}`, details: { error_code: key } },
        request_id: key,
      },
      headers: { 'request-id': key },
    }),
    listed: (model) => ({ ...model }),
    pageQueries: (ids) => [
      { limit: '1000' },
      { limit: '1000', after_id: ids[1] },
      { limit: '1000', after_id: ids[3] },
    ],
  },
  {
    provider: 'OPENAI',
    name: 'OpenAI',
    adapter: openaiAdapter,
    adapterName: 'openai',
    key: AI_TEST_KEYS.OPENAI,
    generatePath: '/v1/responses',
    modelsPath: '/v1/models',
    headers: (key) => ({
      accept: 'application/json',
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
    }),
    body: ({ system, schema } = {}) => ({
      model: MODEL,
      ...(system ? { instructions: system } : {}),
      input: PROMPT,
      max_output_tokens: 256,
      store: false,
      ...(schema
        ? { text: { format: { type: 'json_schema', name: 'response', strict: true, schema } } }
        : {}),
    }),
    statuses: {
      AUTH: 401,
      PERMISSION: 403,
      RATE_LIMITED: 429,
      QUOTA_EXHAUSTED: 429,
      OVERLOADED: 503,
      TIMEOUT: 504,
      INVALID_REQUEST: 400,
      MODEL_NOT_FOUND: 404,
      TRANSIENT: 500,
      UNKNOWN: 418,
    },
    thinking: {
      // The SDKs add a top-level `output_text`; the raw body has none, and it is never read.
      raw: {
        status: 200,
        json: { ...OPENAI_REASONING, output_text: 'never read' },
        headers: { 'x-request-id': 'req_openai_1' },
      },
      result: {
        text: 'ok',
        usage: usage(27, 38, 0, 32),
        finishReason: 'STOP',
        model: 'gpt-6-luna',
        requestId: 'req_openai_1',
      },
    },
    capReached: {
      raw: { status: 200, json: OPENAI_CAP_REACHED, headers: { 'x-request-id': 'req_cap' } },
      result: {
        text: '',
        usage: usage(27, 64, 0, 64),
        finishReason: 'LENGTH',
        model: 'gpt-6.2-sol',
        requestId: 'req_cap',
      },
    },
    refused: [
      {
        raw: { status: 200, json: OPENAI_REFUSAL, headers: { 'x-request-id': 'req_refused' } },
        error: { usage: usage(81, 11, null, 0), providerType: 'refusal', requestId: 'req_refused' },
      },
      {
        raw: {
          status: 200,
          json: { ...OPENAI_CAP_REACHED, incomplete_details: { reason: 'content_filter' } },
        },
        error: { usage: usage(27, 64, 0, 64), providerType: 'content_filter' },
      },
      {
        raw: {
          status: 200,
          json: {
            ...OPENAI_CAP_REACHED,
            status: 'failed',
            incomplete_details: null,
            output: [],
            error: {
              code: 'invalid_prompt',
              message: 'The prompt was flagged as violating the usage policy.',
            },
          },
        },
        error: { usage: usage(27, 64, 0, 64), providerCode: 'invalid_prompt' },
      },
    ],
    errorBody: (message, { type = 'invalid_request_error', code = null } = {}) =>
      openaiBody(type, code, message),
    echoes: (key) => ({
      status: 400,
      json: { error: { message: `Rejected ${key}`, type: key, param: key, code: key } },
      headers: { 'x-request-id': key },
    }),
    // The list states nothing but the id and when the model was created.
    listed: (model) => ({
      id: model.id,
      displayName: null,
      inputTokenLimit: null,
      outputTokenLimit: null,
      structuredOutput: null,
      createdAt: model.createdAt,
    }),
    pageQueries: () => [{}],
  },
  {
    provider: 'GEMINI',
    name: 'Google Gemini',
    adapter: geminiAdapter,
    adapterName: 'gemini',
    key: AI_TEST_KEYS.GEMINI,
    generatePath: `/v1beta/models/${MODEL}:generateContent`,
    modelsPath: '/v1beta/models',
    headers: (key) => ({
      accept: 'application/json',
      'content-type': 'application/json',
      'x-goog-api-key': key,
    }),
    body: ({ system, schema } = {}) => ({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: PROMPT }] }],
      generationConfig: {
        maxOutputTokens: 256,
        ...(schema ? { responseMimeType: 'application/json', responseJsonSchema: schema } : {}),
      },
    }),
    // An invalid key is a 400 here, and used-up credit a 402.
    statuses: {
      AUTH: 400,
      PERMISSION: 403,
      RATE_LIMITED: 429,
      QUOTA_EXHAUSTED: 402,
      OVERLOADED: 503,
      TIMEOUT: 504,
      INVALID_REQUEST: 400,
      MODEL_NOT_FOUND: 404,
      TRANSIENT: 500,
      UNKNOWN: 418,
    },
    thinking: {
      raw: { status: 200, json: GEMINI_THINKING },
      result: {
        text: 'ok',
        usage: usage(19, 25, null, 24),
        finishReason: 'STOP',
        model: 'gemini-3.5-flash-lite',
        requestId: 'mAitaLmkHPPlz7IPvtfUqQ4',
      },
    },
    capReached: {
      raw: { status: 200, json: GEMINI_CAP_REACHED },
      result: {
        text: '',
        usage: usage(19, 64, null, 64),
        finishReason: 'LENGTH',
        model: 'gemini-4-hydrogen',
        requestId: 'nxitaKe2GdXlz7IPzNfUwQ1',
      },
    },
    refused: [
      {
        // The prompt was blocked: no candidates at all.
        raw: {
          status: 200,
          json: {
            promptFeedback: { blockReason: 'PROHIBITED_CONTENT' },
            usageMetadata: { promptTokenCount: 12, totalTokenCount: 12 },
            modelVersion: 'gemini-3.5-flash-lite',
            responseId: 'nBitaPq3EvTlz7IP8tfUsQ5',
          },
        },
        error: {
          usage: usage(12, 0),
          providerType: 'blocked',
          providerCode: 'PROHIBITED_CONTENT',
          requestId: 'nBitaPq3EvTlz7IP8tfUsQ5',
        },
      },
      {
        // The answer was blocked: a candidate without content.
        raw: {
          status: 200,
          json: {
            candidates: [
              {
                finishReason: 'SAFETY',
                index: 0,
                safetyRatings: [
                  {
                    category: 'HARM_CATEGORY_DANGEROUS_CONTENT',
                    probability: 'HIGH',
                    blocked: true,
                  },
                ],
              },
            ],
            usageMetadata: { promptTokenCount: 12, totalTokenCount: 12 },
            modelVersion: 'gemini-3.5-flash-lite',
            responseId: 'nRitaJz0FcPlz7IPxdfUuA8',
          },
        },
        error: {
          usage: usage(12, 0),
          providerType: 'blocked',
          providerCode: 'SAFETY',
          requestId: 'nRitaJz0FcPlz7IPxdfUuA8',
        },
      },
    ],
    errorBody: (message, { type = 'INVALID_ARGUMENT', code } = {}) =>
      geminiBody(
        400,
        type,
        message,
        code ? [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: code }] : undefined,
      ),
    echoes: (key) => ({
      status: 400,
      json: {
        error: { code: 400, message: `Rejected ${key}`, status: key, details: [{ reason: key }] },
      },
      headers: { 'x-goog-request-id': key },
    }),
    // The list states no structured-output support and no creation date.
    listed: (model) => ({ ...model, structuredOutput: null, createdAt: null }),
    pageQueries: () => [
      { pageSize: '1000' },
      { pageSize: '1000', pageToken: 'Mg' },
      { pageSize: '1000', pageToken: 'NA' },
    ],
  },
];

let fake;

beforeEach(() => {
  // The server's AI mode is DISABLED in tests, and the adapters send nothing unless it is LIVE.
  setAiSettingsForTests({ mode: 'LIVE' });
  fake = new FakeAi().install();
});

afterEach(() => {
  fake.uninstall();
  setAiTransportForTests();
  setAiSettingsForTests();
});

describe.each(CASES)('$provider adapter', (c) => {
  const generate = (extra = {}) =>
    aiGenerate({
      mode: 'LIVE',
      provider: c.provider,
      apiKey: c.key,
      model: MODEL,
      prompt: PROMPT,
      maxOutputTokens: 256,
      ...extra,
    });
  /** One exchange with no retry around it: the adapter itself. */
  const once = (extra = {}) =>
    c.adapter.generate({
      apiKey: c.key,
      model: MODEL,
      prompt: PROMPT,
      maxOutputTokens: 256,
      ...extra,
    });
  const list = () => aiListModels({ mode: 'LIVE', provider: c.provider, apiKey: c.key });

  it('builds the generate request: endpoint, auth header, model, system text, prompt and output cap', async () => {
    await generate({ system: SYSTEM });
    await generate();
    const [withSystem, plain] = fake.generateCalls(c.provider);
    expect(fake.calls).toHaveLength(2);

    expect(withSystem).toMatchObject({
      provider: c.provider,
      kind: 'generate',
      method: 'POST',
      host: new URL(AI_HOSTS[c.provider]).host,
      path: c.generatePath,
      query: {},
      redirect: 'error',
    });
    // The key is in the provider's own header; nothing is sent beside the headers listed here.
    expect(withSystem.headers).toEqual(c.headers(c.key));
    expect(plain.headers).toEqual(c.headers(c.key));
    // The whole body, to the letter: the model, the system text, the prompt and the cap, each
    // in the provider's own field, and nothing else.
    expect(withSystem.json).toEqual(c.body({ system: SYSTEM }));
    // Without system text the provider's system field is not sent at all.
    expect(plain.json).toEqual(c.body());
    expect(JSON.stringify(plain.json)).not.toMatch(/system|instructions/i);

    // The cap a caller asks for is the cap that is sent.
    await generate({ maxOutputTokens: 2048 });
    expect(JSON.stringify(fake.generateCalls(c.provider)[2].json)).toContain('2048');
    expect(c.adapter).toMatchObject({
      provider: c.provider,
      name: c.adapterName,
      simulated: false,
    });
    expect(registry.aiAdapterFor('LIVE', c.provider)).toBe(c.adapter);
    expect(c.adapter.capabilities).toMatchObject({ systemPrompt: true, structuredOutput: true });
  });

  it('sends no sampling parameters and no streaming flag', async () => {
    await generate();
    await generate({ system: SYSTEM, jsonSchema: SCHEMA, maxOutputTokens: 1024 });
    await list();
    const NEVER_SENT = [
      'temperature',
      'top_p',
      'top_k',
      'topP',
      'topK',
      'top_logprobs',
      'candidateCount',
      'stream',
      'thinking',
      'thinkingConfig',
      'reasoning',
      'service_tier',
      'serviceTier',
      'safetySettings',
      'cachedContent',
      'tools',
      'tool_choice',
      'user',
      'metadata',
    ];
    const keysOf = (value) =>
      value !== null && typeof value === 'object'
        ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
        : [];
    const bodies = fake.generateCalls(c.provider).map((call) => call.json);
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(keysOf(body).filter((key) => NEVER_SENT.includes(key))).toEqual([]);
    }
    // A model list is a plain GET: no body, and no body type.
    for (const call of fake.modelCalls(c.provider)) {
      expect(call.json).toBeUndefined();
      expect(call.headers).not.toHaveProperty('content-type');
      expect(call.method).toBe('GET');
    }
    // Nothing that would make a provider treat the request as a browser's.
    for (const call of fake.calls) expect(call.headers).not.toHaveProperty('origin');
  });

  it('returns text, token usage, finish reason, model and request id in the normalised shape', async () => {
    fake.onGenerate(c.provider, {
      text: 'A quiet cup',
      inputTokens: 21,
      outputTokens: 9,
      requestId: 'req_abc123',
      model: 'served-model-2',
    });
    expect(await generate()).toEqual({
      result: {
        text: 'A quiet cup',
        usage: usage(21, 9),
        finishReason: 'STOP',
        // The model the provider says answered, which need not be the one that was asked for.
        model: 'served-model-2',
        requestId: 'req_abc123',
      },
      attempts: 1,
      simulated: false,
    });

    // Cached and reasoning tokens are parts of the two totals, never added on top of them.
    fake.onGenerate(c.provider, {
      text: 'x',
      inputTokens: 1000,
      outputTokens: 300,
      cachedInputTokens: 400,
      reasoningTokens: 250,
    });
    const counted = (await generate()).result;
    expect(counted.usage).toEqual(usage(1000, 300, 400, 250));
    // Without an echo of the model the requested id stands.
    expect(counted.model).toBe(MODEL);

    // The provider's own example of an answer from a model that thinks first: the text is
    // joined from its parts in order, and whatever is not text is skipped.
    fake.onGenerate(c.provider, c.thinking.raw);
    expect((await generate()).result).toEqual(c.thinking.result);
    expect(await once()).toEqual(c.thinking.result);

    // An answer that is JSON but not an answer is not passed on as one.
    for (const json of [{}, { unexpected: true }, []]) {
      fake.onGenerate(c.provider, { status: 200, json });
      const odd = await caught(once());
      expect(odd, JSON.stringify(json)).toMatchObject({
        kind: K.UNKNOWN,
        httpStatus: 200,
        retryable: false,
      });
      expect(odd.message).toMatch(new RegExp(`^${c.name} returned an unexpected answer: `));
    }
  });

  it('reports missing token counts as null, not zero', async () => {
    fake.onGenerate(c.provider, { text: 'OK', usage: null });
    const { result } = await generate();
    expect(result.usage).toEqual(NO_USAGE);
    expect(result).toMatchObject({ text: 'OK', finishReason: 'STOP' });

    // The same when the provider sends null where the counts should be.
    const raw = JSON.parse(JSON.stringify(c.thinking.raw));
    for (const field of ['usage', 'usageMetadata']) if (field in raw.json) raw.json[field] = null;
    fake.onGenerate(c.provider, raw);
    expect((await generate()).result.usage).toEqual(NO_USAGE);

    // A plain answer has totals and no breakdown: the two parts stay unknown.
    fake.onGenerate(c.provider, { text: 'OK' });
    expect((await generate()).result.usage).toEqual(usage(5, 2, null, null));
  });

  it('maps a token-cap stop to LENGTH', async () => {
    fake.onGenerate(c.provider, { text: 'A quiet c', finish: 'LENGTH', outputTokens: 256 });
    expect((await generate()).result).toMatchObject({
      text: 'A quiet c',
      finishReason: 'LENGTH',
      usage: usage(5, 256),
    });

    // The provider's own example of a cap that was spent on thinking: no text at all, which
    // is an answer (it was counted and charged), not an error.
    fake.onGenerate(c.provider, c.capReached.raw);
    expect(await generate()).toEqual({
      result: c.capReached.result,
      attempts: 1,
      simulated: false,
    });

    // A stop for a reason this app has no name for is OTHER, and still an answer.
    fake.onGenerate(c.provider, { text: 'partly', finish: 'OTHER' });
    expect((await generate()).result).toMatchObject({ text: 'partly', finishReason: 'OTHER' });
  });

  it("sends a JSON schema in the provider's own field and parses the answer", async () => {
    fake.onGenerate(c.provider, { text: '{"title":"A quiet cup","count":2}' });
    const { result } = await generate({ system: SYSTEM, jsonSchema: SCHEMA });
    expect(fake.generateCalls(c.provider)[0].json).toEqual(
      c.body({ system: SYSTEM, schema: SCHEMA }),
    );
    expect(result.json).toEqual({ title: 'A quiet cup', count: 2 });
    expect(result.text).toBe('{"title":"A quiet cup","count":2}');

    // An answer that is not JSON (cut off at the cap, for example) is not an error: there is
    // no `json`, and the caller still has the text and the reason it stopped.
    fake.onGenerate(c.provider, { text: '{"title":"A qui', finish: 'LENGTH' });
    const cut = (await generate({ jsonSchema: SCHEMA })).result;
    expect(cut).toMatchObject({ text: '{"title":"A qui', finishReason: 'LENGTH' });
    expect(cut).not.toHaveProperty('json');
    for (const text of ['"just a string"', '42', 'null', '']) {
      fake.onGenerate(c.provider, { text });
      expect((await generate({ jsonSchema: SCHEMA })).result, text).not.toHaveProperty('json');
    }

    // Without a schema nothing is parsed, and nothing about a schema is sent.
    fake.onGenerate(c.provider, { text: '{"title":"A quiet cup","count":2}' });
    expect((await generate()).result).not.toHaveProperty('json');
    expect(fake.generateCalls(c.provider).at(-1).json).toEqual(c.body());
  });

  it('lists models in the normalised shape, following pagination', async () => {
    const MODELS = [
      {
        id: 'zeta-9',
        displayName: 'Zeta 9',
        inputTokenLimit: 1_000_000,
        outputTokenLimit: 128_000,
        structuredOutput: true,
        createdAt: '2026-09-21T00:00:00.000Z',
      },
      {
        id: 'alpha-1',
        displayName: 'Alpha 1',
        inputTokenLimit: 200_000,
        outputTokenLimit: 64_000,
        structuredOutput: false,
        createdAt: '2025-10-15T00:00:00.000Z',
      },
      {
        id: 'mid.model_5',
        displayName: 'Mid 5',
        inputTokenLimit: 128_000,
        outputTokenLimit: 16_384,
        structuredOutput: true,
        createdAt: '2026-03-17T00:00:00.000Z',
      },
      {
        id: 'beta-2',
        displayName: 'Beta 2',
        inputTokenLimit: 400_000,
        outputTokenLimit: 32_768,
        structuredOutput: false,
        createdAt: '2026-01-02T03:04:05.000Z',
      },
      {
        id: 'gamma-3',
        displayName: 'Gamma 3',
        inputTokenLimit: 8192,
        outputTokenLimit: 4096,
        structuredOutput: true,
        createdAt: '2026-06-30T00:00:00.000Z',
      },
    ];
    fake.pageSize = 2;
    fake.onModels(c.provider, MODELS);
    const { models, simulated } = await list();
    expect(simulated).toBe(false);
    // Sorted by id, whatever order the provider used, each with the same six fields.
    expect(models.map((model) => model.id)).toEqual([
      'alpha-1',
      'beta-2',
      'gamma-3',
      'mid.model_5',
      'zeta-9',
    ]);
    const sorted = [...MODELS].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(models).toEqual(sorted.map(c.listed));
    for (const model of models) {
      expect(Object.keys(model)).toEqual([
        'id',
        'displayName',
        'inputTokenLimit',
        'outputTokenLimit',
        'structuredOutput',
        'createdAt',
      ]);
    }

    // Every page was asked for, with the provider's own paging fields and the key in its header.
    const calls = fake.modelCalls(c.provider);
    expect(calls.map((call) => call.query)).toEqual(c.pageQueries(MODELS.map((model) => model.id)));
    for (const call of calls) {
      expect(call).toMatchObject({ method: 'GET', path: c.modelsPath, redirect: 'error' });
      const { 'content-type': _none, ...headers } = c.headers(c.key);
      expect(call.headers).toEqual(headers);
    }
    expect(fake.generateCalls(c.provider)).toHaveLength(0);

    // The unscripted list of the fake, and a key that can see no model.
    fake.pageSize = 1000;
    fake.onModels(c.provider, undefined);
    expect((await list()).models.map((model) => model.id)).toEqual([
      'test-model-a',
      'test-model-b',
    ]);
    fake.onModels(c.provider, []);
    expect(await list()).toEqual({ models: [], simulated: false });

    // A model that is listed twice is offered once, and an id this app could not store or
    // send back is not offered at all.
    fake.onModels(c.provider, [
      'dup-1',
      'ok-2',
      'dup-1',
      'not a model id',
      'has/slash',
      'x'.repeat(129),
    ]);
    expect((await list()).models.map((model) => model.id)).toEqual(['dup-1', 'ok-2']);

    // A list that is not a list is an answer nobody expects.
    fake.onModels(c.provider, { status: 200, json: { data: 'none', models: 'none' } });
    expect(await caught(c.adapter.listModels({ apiKey: c.key }))).toMatchObject({
      kind: K.UNKNOWN,
      httpStatus: 200,
    });
  });

  it('classifies each failure kind: AUTH, PERMISSION, RATE_LIMITED, QUOTA_EXHAUSTED, OVERLOADED, INVALID_REQUEST, MODEL_NOT_FOUND, TRANSIENT, UNKNOWN', async () => {
    const said = sentences(c.name);
    const RETRYABLE = [K.RATE_LIMITED, K.OVERLOADED, K.TIMEOUT, K.TRANSIENT];
    for (const [kind, httpStatus] of Object.entries(c.statuses)) {
      fake = new FakeAi().install();
      fake.failWith(c.provider, kind);
      const err = await caught(once());
      expect(err, kind).toBeInstanceOf(AiProviderError);
      expect(err, kind).toMatchObject({
        kind,
        provider: c.provider,
        httpStatus,
        retryable: RETRYABLE.includes(kind),
        preflight: false,
        attempts: 1,
        usage: undefined,
      });
      // One fixed sentence per kind. Only "did not accept the request" and "an unexpected
      // answer" end with what the provider said.
      if (kind === K.INVALID_REQUEST || kind === K.UNKNOWN) {
        expect(err.message.startsWith(`${said[kind]}: `), err.message).toBe(true);
      } else {
        expect(err.message).toBe(said[kind]);
      }
      expect(fake.generateCalls(c.provider)).toHaveLength(1);

      // The same answer to the model list means the same, except that "not found" cannot be
      // about a model there.
      fake.failWith(c.provider, kind, { on: 'models' });
      const listing = await caught(c.adapter.listModels({ apiKey: c.key }));
      expect(listing, `${kind} on the model list`).toMatchObject({
        kind: kind === K.MODEL_NOT_FOUND ? K.UNKNOWN : kind,
        provider: c.provider,
        httpStatus,
      });
    }

    // An error page that is not JSON is told by its status alone.
    fake = new FakeAi().install();
    for (const [status, kind] of [
      [401, K.AUTH],
      [403, K.PERMISSION],
      [429, K.RATE_LIMITED],
      [500, K.TRANSIENT],
      [502, K.TRANSIENT],
      [599, K.TRANSIENT],
      [504, K.TIMEOUT],
      [413, K.INVALID_REQUEST],
      [404, K.MODEL_NOT_FOUND],
      [409, K.UNKNOWN],
      [302, K.UNKNOWN],
    ]) {
      fake.onGenerate(c.provider, {
        status,
        text: '<html><body>Something else answered</body></html>',
        headers: { 'content-type': 'text/html' },
      });
      const err = await caught(once());
      expect(err, String(status)).toMatchObject({ kind, httpStatus: status, provider: c.provider });
      expect(err.message).not.toContain('html');
    }

    // Without a key nothing is sent, and the fake provider is never asked.
    fake = new FakeAi().install();
    for (const apiKey of [undefined, '', 'has a space-0123456789']) {
      for (const call of [() => once({ apiKey }), () => c.adapter.listModels({ apiKey })]) {
        expect(await caught(call())).toMatchObject({
          kind: K.INVALID_REQUEST,
          preflight: true,
          provider: c.provider,
        });
      }
    }
    expect(fake.calls).toHaveLength(0);
  });

  it('turns a refused or blocked answer into CONTENT_BLOCKED and keeps the usage', async () => {
    fake.onGenerate(c.provider, { finish: 'CONTENT_BLOCKED', inputTokens: 412 });
    const err = await caught(generate());
    expect(err).toBeInstanceOf(AiProviderError);
    expect(err).toMatchObject({
      kind: K.CONTENT_BLOCKED,
      provider: c.provider,
      // The provider answered with a success status: the refusal is in the body.
      httpStatus: 200,
      retryable: false,
      preflight: false,
      attempts: 1,
      message: `${c.name} declined to answer this request.`,
    });
    // What the provider counted before it declined, for the usage record.
    expect(err.usage).toEqual(usage(412, 0));
    expect(Object.isFrozen(err.usage)).toBe(true);
    expect(fake.generateCalls(c.provider)).toHaveLength(1);

    // Every shape the provider's reference gives for a declined answer.
    for (const { raw, error } of c.refused) {
      fake.onGenerate(c.provider, raw);
      const refused = await caught(once());
      expect(refused, JSON.stringify(error)).toMatchObject({
        kind: K.CONTENT_BLOCKED,
        httpStatus: 200,
        retryable: false,
        ...error,
      });
      expect(refused.usage).toEqual(error.usage);
      // What the provider wrote about the refusal is not repeated.
      expect(refused.message).toBe(`${c.name} declined to answer this request.`);
    }
  });

  it('removes the key and key-like text from error messages', async () => {
    const leaky = (key) =>
      `Rejected ${key}. Header was Authorization: Bearer ${key}; also x-api-key: ${key} and api_key=${key}. ` +
      `Masked: sk-proj-************wXyZ and AIzaSyD-0123456789abcdefghij. ` +
      `See https://example.test/docs?key=${key}&project=123456 for more.\r\n\tSecond line.`;
    // A key of the provider's usual shape, and one that no pattern could recognise.
    for (const key of [c.key, 'zz9-PLAIN-unprefixed-SECRET-000111222333']) {
      for (const [status, type, kind] of [
        [400, undefined, K.INVALID_REQUEST],
        [418, 'unheard_of', K.UNKNOWN],
      ]) {
        fake.onGenerate(c.provider, {
          status,
          json: c.errorBody(leaky(key), type ? { type } : {}),
        });
        const err = await caught(once({ apiKey: key }));
        expect(err.kind).toBe(kind);
        expect(err.message).toBe(
          `${sentences(c.name)[err.kind]}: Rejected [removed]. Header was [removed] also [removed] and [removed] ` +
            'Masked: [removed] and [removed]. See https://example.test/docs for more. Second line.',
        );
        expect(everythingIn(err)).not.toMatch(/SECRET|wXyZ|AIzaSyD|123456/);
        expect(err.message.length).toBeLessThanOrEqual(AI_LIMITS.ERROR_MESSAGE_MAX);
      }
    }

    // A long explanation is cut, so that the whole message fits where it is stored.
    fake.onGenerate(c.provider, {
      status: 400,
      json: c.errorBody(`${'Too long. '.repeat(200)}${c.key}`),
    });
    const long = await caught(once());
    expect(long.message).toHaveLength(AI_LIMITS.ERROR_MESSAGE_MAX);
    expect(
      long.message.startsWith(`${c.name} did not accept the request: Too long. Too long.`),
    ).toBe(true);

    // For every other kind nothing the provider wrote is shown at all.
    fake.onGenerate(c.provider, {
      status: 403,
      json: c.errorBody(leaky(c.key), { type: 'unheard_of' }),
    });
    expect((await caught(once())).message).toBe(sentences(c.name)[K.PERMISSION]);
    fake = new FakeAi().install();
    fake.failWith(c.provider, K.AUTH);
    expect((await caught(generate())).message).toBe(sentences(c.name)[K.AUTH]);

    // The same holds for the model list.
    fake.onModels(c.provider, { status: 400, json: c.errorBody(leaky(c.key)) });
    const listing = await caught(list());
    expect(listing.kind).toBe(K.INVALID_REQUEST);
    expect(everythingIn(listing)).not.toMatch(/SECRET|wXyZ|AIzaSyD|123456/);

    // A key pasted where the model belongs is not repeated in "does not offer the model".
    // Gemini's model id is part of the URL, so there such an id is refused before any request.
    fake = new FakeAi().install();
    fake.failWith(c.provider, K.MODEL_NOT_FOUND);
    for (const model of [c.key, `ft:${c.key}`]) {
      const pasted = await caught(once({ model }));
      expect(pasted).toMatchObject({ kind: K.MODEL_NOT_FOUND, preflight: c.provider === 'GEMINI' });
      expect(pasted.message).toMatch(/does not offer the model "(ft:)?\[removed\]" to this key\.$/);
      expect(everythingIn(pasted)).not.toContain(c.key);
    }
    expect(fake.generateCalls(c.provider)).toHaveLength(c.provider === 'GEMINI' ? 0 : 2);
  });

  it("toLog and the error's own properties never contain the key", async () => {
    const errors = [];
    for (const key of [c.key, 'zz9-PLAIN-unprefixed-SECRET-000111222333']) {
      const once2 = (extra) => caught(once({ apiKey: key, ...extra }));
      // The provider echoes the key wherever it can: the message, its codes, its request id.
      fake.onGenerate(c.provider, c.echoes(key));
      errors.push(await once2());
      fake.onModels(c.provider, c.echoes(key));
      errors.push(await caught(c.adapter.listModels({ apiKey: key })));
      // A refused answer, a network failure whose own error quotes the key, a timeout.
      fake.onGenerate(c.provider, { finish: 'CONTENT_BLOCKED' });
      errors.push(await once2());
      fake.onGenerate(
        c.provider,
        new TypeError(`Headers.append: "${key}" is an invalid header value.`),
      );
      errors.push(await once2());
      fake.onGenerate(
        c.provider,
        new TypeError('fetch failed', { cause: new Error(`connect ECONNRESET ${key}`) }),
      );
      errors.push(await once2());
      fake.onGenerate(c.provider, () => new Promise(() => {}));
      errors.push(await once2({ signal: AbortSignal.timeout(20) }));
      // Through the registry, with the retries.
      fake.onGenerate(c.provider, c.echoes(key));
      errors.push(
        await caught(
          aiGenerate({
            mode: 'LIVE',
            provider: c.provider,
            apiKey: key,
            model: MODEL,
            prompt: PROMPT,
            maxOutputTokens: 64,
          }),
        ),
      );
    }
    // Refused before any request: a key that cannot be sent.
    errors.push(await caught(once({ apiKey: 'has a space-SECRET-0123456789' })));

    expect(errors).toHaveLength(15);
    for (const err of errors) {
      expect(err).toBeInstanceOf(AiProviderError);
      expect(everythingIn(err)).not.toMatch(/SECRET|sk-ant|sk-test|AIzaTEST|zz9-PLAIN/);
      // No header, no request options and no key ride along on the error.
      expect(Object.getOwnPropertyNames(err).sort()).toEqual([
        'attempts',
        ...(Object.hasOwn(err, 'cause') ? ['cause'] : []),
        'httpStatus',
        'kind',
        'message',
        'name',
        'preflight',
        'provider',
        'providerCode',
        'providerType',
        'requestId',
        'retryAfterMs',
        'retryable',
        'stack',
        'usage',
      ]);
      expect(Object.keys(err.toLog())).toEqual([
        'provider',
        'kind',
        'httpStatus',
        'providerCode',
        'providerType',
        'requestId',
        'retryable',
        'retryAfterMs',
        'attempts',
        'message',
      ]);
      expect(err.toLog()).toMatchObject({
        provider: c.provider,
        kind: err.kind,
        message: err.message,
      });
    }
    // A key the provider echoed as a code or as a request id is dropped, not logged.
    expect(errors[0]).toMatchObject({
      providerCode: undefined,
      providerType: undefined,
      requestId: undefined,
    });
    // A cause that quotes the key is not kept; one that does not is.
    expect(errors[3].cause).toBeUndefined();
    expect(errors[4].cause).toBeUndefined();
    expect(errors[5].cause.name).toBe('TimeoutError');
    // The fake did receive the key, in its header: it was really sent, and only there.
    expect(fake.keysSeen()).toEqual(new Set([c.key, 'zz9-PLAIN-unprefixed-SECRET-000111222333']));
  });
});

describe('provider-specific behaviour', () => {
  const ask = (adapter, apiKey, extra = {}) =>
    adapter.generate({ apiKey, model: MODEL, prompt: PROMPT, maxOutputTokens: 256, ...extra });
  const live = (provider, extra = {}) =>
    aiGenerate({
      mode: 'LIVE',
      provider,
      apiKey: AI_TEST_KEYS[provider],
      model: MODEL,
      prompt: PROMPT,
      maxOutputTokens: 256,
      ...extra,
    });

  it('Anthropic honours x-should-retry: false', async () => {
    const serverError = (headers) => ({
      status: 500,
      json: anthropicBody('api_error', 'Internal server error'),
      headers,
    });

    // An internal error is retried, unless the answer itself says not to.
    fake.onGenerate('ANTHROPIC', serverError({ 'x-should-retry': 'false' }));
    const final = await caught(live('ANTHROPIC'));
    expect(final).toMatchObject({
      kind: K.TRANSIENT,
      httpStatus: 500,
      retryable: false,
      attempts: 1,
    });
    expect(fake.generateCalls('ANTHROPIC')).toHaveLength(1);

    for (const headers of [{}, { 'x-should-retry': 'true' }, { 'x-should-retry': 'maybe' }]) {
      fake = new FakeAi().install();
      fake.onGenerate('ANTHROPIC', serverError(headers));
      expect(await caught(live('ANTHROPIC')), JSON.stringify(headers)).toMatchObject({
        kind: K.TRANSIENT,
        retryable: true,
        attempts: 3,
      });
      expect(fake.generateCalls('ANTHROPIC')).toHaveLength(3);
    }
    fake.onGenerate('ANTHROPIC', serverError({ 'x-should-retry': ' FALSE ' }));
    expect(await caught(ask(anthropicAdapter, AI_TEST_KEYS.ANTHROPIC))).toMatchObject({
      retryable: false,
    });

    // The header can take a retry away. It cannot grant one to a failure that is final.
    fake.onGenerate('ANTHROPIC', {
      status: 401,
      json: anthropicBody('authentication_error', 'invalid x-api-key'),
      headers: { 'x-should-retry': 'true' },
    });
    expect(await caught(live('ANTHROPIC'))).toMatchObject({
      kind: K.AUTH,
      retryable: false,
      attempts: 1,
    });
    // The same on the model list.
    fake.onModels('ANTHROPIC', serverError({ 'x-should-retry': 'false' }));
    expect(
      await caught(
        aiListModels({ mode: 'LIVE', provider: 'ANTHROPIC', apiKey: AI_TEST_KEYS.ANTHROPIC }),
      ),
    ).toMatchObject({ kind: K.TRANSIENT, retryable: false, attempts: 1 });
  });

  it('Anthropic counts cache tokens as input', async () => {
    const answerWith = (usageBlock) => ({
      status: 200,
      json: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        usage: usageBlock,
      },
      headers: { 'request-id': 'req_cache' },
    });
    const usageOf = async (usageBlock) => {
      fake.onGenerate('ANTHROPIC', answerWith(usageBlock));
      return (await ask(anthropicAdapter, AI_TEST_KEYS.ANTHROPIC)).usage;
    };
    // `input_tokens` is only the part that was not cached: the total is the sum of three.
    expect(
      await usageOf({
        input_tokens: 100,
        cache_creation_input_tokens: 20,
        cache_read_input_tokens: 300,
        output_tokens: 7,
      }),
    ).toEqual(usage(420, 7, 300, null));
    // Cache counts that are null or absent count as nothing; they do not make the total unknown.
    expect(
      await usageOf({
        input_tokens: 100,
        cache_creation_input_tokens: null,
        cache_read_input_tokens: null,
        output_tokens: 7,
      }),
    ).toEqual(usage(100, 7, null, null));
    expect(await usageOf({ input_tokens: 21, output_tokens: 305 })).toEqual(
      usage(21, 305, null, null),
    );
    expect(
      await usageOf({ input_tokens: 0, cache_read_input_tokens: 50, output_tokens: 1 }),
    ).toEqual(usage(50, 1, 50, null));
    // Thinking is inside the output count, and is reported beside it when the provider says.
    expect(
      await usageOf({
        input_tokens: 24,
        output_tokens: 41,
        output_tokens_details: { thinking_tokens: 33 },
      }),
    ).toEqual(usage(24, 41, null, 33));
    expect(
      await usageOf({ input_tokens: 24, output_tokens: 41, output_tokens_details: null }),
    ).toEqual(usage(24, 41, null, null));
    // Without the uncached count there is no total to give.
    expect(await usageOf({ cache_read_input_tokens: 300, output_tokens: 7 })).toEqual(
      usage(null, 7, 300, null),
    );
    expect(await usageOf({ input_tokens: '100', output_tokens: -1 })).toEqual(NO_USAGE);
  });

  it('Anthropic tells spend limits, overload and timeouts by their code and type', async () => {
    const kindOf = async (status, json, headers) => {
      fake.onGenerate('ANTHROPIC', {
        status,
        ...(typeof json === 'string' ? { text: json } : { json }),
        headers,
      });
      return caught(ask(anthropicAdapter, AI_TEST_KEYS.ANTHROPIC));
    };
    const limited = 'You have reached your API usage limits.';
    // A spend limit is an HTTP 429 like a rate limit. Only the code says a retry cannot help.
    for (const code of ['enforced_spend_limit_reached', 'contract_spend_limit_reached']) {
      expect(
        await kindOf(429, anthropicBody('rate_limit_error', limited, code)),
        code,
      ).toMatchObject({ kind: K.QUOTA_EXHAUSTED, retryable: false, providerCode: code });
    }
    expect(
      await kindOf(429, anthropicBody('rate_limit_error', limited, 'ramp_limit_exceeded'), {
        'retry-after': '17',
      }),
    ).toMatchObject({
      kind: K.RATE_LIMITED,
      retryable: true,
      retryAfterMs: 17_000,
      requestId: 'req_011CSHoEeqs5C35K2UUqR7Fy',
    });
    expect(await kindOf(429, anthropicBody('rate_limit_error', limited))).toMatchObject({
      kind: K.RATE_LIMITED,
      retryAfterMs: undefined,
    });
    expect(await kindOf(402, anthropicBody('billing_error', 'Payment required.'))).toMatchObject({
      kind: K.QUOTA_EXHAUSTED,
    });
    // A limit the customer set comes as a 400 without a code: its wording is the only sign.
    for (const message of [
      'You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.',
      'You have reached your specified workspace API usage limits.',
    ]) {
      expect(await kindOf(400, anthropicBody('invalid_request_error', message))).toMatchObject({
        kind: K.QUOTA_EXHAUSTED,
        retryable: false,
      });
    }
    expect(
      await kindOf(
        400,
        anthropicBody(
          'invalid_request_error',
          'max_tokens: 99999 > 64000, which is the maximum allowed number of output tokens.',
        ),
      ),
    ).toMatchObject({
      kind: K.INVALID_REQUEST,
      message:
        'Anthropic did not accept the request: max_tokens: 99999 > 64000, which is the maximum allowed number of output tokens.',
    });
    expect(
      await kindOf(
        400,
        anthropicBody(
          'invalid_request_error',
          'This organization has been disabled.',
          'organization_on_hold',
        ),
      ),
    ).toMatchObject({ kind: K.PERMISSION });

    // Overload and timeout are told by the type, whatever the status.
    expect(await kindOf(503, anthropicBody('overloaded_error', 'Overloaded'))).toMatchObject({
      kind: K.OVERLOADED,
      retryable: true,
    });
    expect(await kindOf(500, anthropicBody('timeout_error', 'Timed out'))).toMatchObject({
      kind: K.TIMEOUT,
      retryable: true,
    });
    expect(await kindOf(529, '<html>overloaded</html>')).toMatchObject({ kind: K.OVERLOADED });
    // A request that is too large is turned away before the API, with a page that is not JSON.
    expect(await kindOf(413, '<html><h1>413 Request Entity Too Large</h1></html>')).toMatchObject({
      kind: K.INVALID_REQUEST,
      message: 'Anthropic did not accept the request: HTTP 413',
    });
    expect(
      await kindOf(
        413,
        anthropicBody('request_too_large', 'Request exceeds the maximum allowed number of bytes.'),
      ),
    ).toMatchObject({ kind: K.INVALID_REQUEST });
    // An error envelope under a success status is still an error.
    expect(await kindOf(200, anthropicBody('overloaded_error', 'Overloaded'))).toMatchObject({
      kind: K.OVERLOADED,
      httpStatus: 200,
    });

    // A key that is not scoped to one workspace: the provider's explanation reaches the admin.
    const scope = await kindOf(
      400,
      anthropicBody(
        'invalid_request_error',
        'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use. Add the header, or use an API key that is scoped to a workspace.',
      ),
    );
    expect(scope.kind).toBe(K.INVALID_REQUEST);
    expect(scope.message).toContain('This API key is not scoped to a workspace');
    expect(fake.generateCalls('ANTHROPIC').at(-1).headers).not.toHaveProperty(
      'anthropic-workspace-id',
    );

    // The seventh stop reason means the answer was cut short; an unknown one is OTHER.
    const stopped = async (stopReason) => {
      fake.onGenerate('ANTHROPIC', {
        status: 200,
        json: { ...ANTHROPIC_THINKING, stop_reason: stopReason },
      });
      return (await ask(anthropicAdapter, AI_TEST_KEYS.ANTHROPIC)).finishReason;
    };
    expect(await stopped('model_context_window_exceeded')).toBe('LENGTH');
    expect(await stopped('stop_sequence')).toBe('STOP');
    for (const reason of ['tool_use', 'pause_turn', 'something_new', null, 'constructor']) {
      expect(await stopped(reason), String(reason)).toBe('OTHER');
    }

    // The whole model list is asked for at once: the default page of 20 would hide models.
    fake.pageSize = 1000;
    fake.onModels(
      'ANTHROPIC',
      Array.from({ length: 45 }, (_, i) => `model-${String(i).padStart(2, '0')}`),
    );
    const { models } = await aiListModels({
      mode: 'LIVE',
      provider: 'ANTHROPIC',
      apiKey: AI_TEST_KEYS.ANTHROPIC,
    });
    expect(models).toHaveLength(45);
    expect(fake.modelCalls('ANTHROPIC')).toHaveLength(1);
    // A list that never ends is not followed for ever: a repeated cursor stops it, and so does
    // the page limit.
    let pages = 0;
    fake.onModels('ANTHROPIC', () => {
      pages += 1;
      return {
        status: 200,
        json: {
          data: [{ type: 'model', id: 'loop-model' }],
          has_more: true,
          last_id: 'loop-model',
        },
      };
    });
    expect(
      (await anthropicAdapter.listModels({ apiKey: AI_TEST_KEYS.ANTHROPIC })).map((m) => m.id),
    ).toEqual(['loop-model', 'loop-model']);
    expect(pages).toBe(2);
    pages = 0;
    fake.onModels('ANTHROPIC', () => {
      pages += 1;
      return {
        status: 200,
        json: {
          data: [{ type: 'model', id: `page-${pages}` }],
          has_more: true,
          last_id: `page-${pages}`,
        },
      };
    });
    expect(await anthropicAdapter.listModels({ apiKey: AI_TEST_KEYS.ANTHROPIC })).toHaveLength(10);
    expect(pages).toBe(10);
    // What the list does not state is null, including a capabilities object that is null.
    fake.onModels('ANTHROPIC', {
      status: 200,
      json: {
        data: [{ type: 'model', id: 'bare-model', capabilities: null, max_tokens: null }],
        has_more: false,
      },
    });
    expect(await anthropicAdapter.listModels({ apiKey: AI_TEST_KEYS.ANTHROPIC })).toEqual([
      {
        id: 'bare-model',
        displayName: null,
        inputTokenLimit: null,
        outputTokenLimit: null,
        structuredOutput: null,
        createdAt: null,
      },
    ]);
  });

  it('OpenAI sends store: false and treats insufficient_quota as QUOTA_EXHAUSTED', async () => {
    // Without `store: false` OpenAI keeps the response for 30 days or more.
    await live('OPENAI');
    await live('OPENAI', { system: SYSTEM, jsonSchema: SCHEMA });
    for (const call of fake.generateCalls('OPENAI')) expect(call.json.store).toBe(false);

    // Used-up credit and a spend limit arrive as an HTTP 429, like a rate limit. The code or
    // the type says that a retry cannot help.
    const BILLING = [
      'insufficient_quota',
      'billing_hard_limit_reached',
      'credit_balance_exhausted',
      'organization_spend_limit_exceeded',
      'project_spend_limit_exceeded',
      'organization_usage_limit_exceeded',
    ];
    for (const code of BILLING) {
      fake = new FakeAi().install();
      fake.onGenerate('OPENAI', {
        status: 429,
        json: openaiBody('rate_limit_error', code, 'You exceeded your current quota.'),
        headers: { 'retry-after': '1' },
      });
      const err = await caught(live('OPENAI'));
      expect(err, code).toMatchObject({
        kind: K.QUOTA_EXHAUSTED,
        httpStatus: 429,
        retryable: false,
        attempts: 1,
        providerCode: code,
        message: sentences('OpenAI')[K.QUOTA_EXHAUSTED],
      });
      expect(fake.generateCalls('OPENAI')).toHaveLength(1);
    }
    fake.onGenerate('OPENAI', {
      status: 429,
      json: openaiBody('insufficient_quota', null, 'You exceeded your current quota.'),
    });
    expect(await caught(ask(openaiAdapter, AI_TEST_KEYS.OPENAI))).toMatchObject({
      kind: K.QUOTA_EXHAUSTED,
      providerType: 'insufficient_quota',
    });

    // Every other 429 is a limit that passes, and is retried.
    for (const [type, code] of [
      ['rate_limit_error', 'slow_down'],
      ['rate_limit_error', 'rate_limit_exceeded'],
      ['requests', null],
      [undefined, undefined],
    ]) {
      fake = new FakeAi().install();
      fake.onGenerate('OPENAI', {
        status: 429,
        json: openaiBody(type, code, 'Rate limit reached for requests'),
      });
      expect(await caught(live('OPENAI')), String(code)).toMatchObject({
        kind: K.RATE_LIMITED,
        retryable: true,
        attempts: 3,
      });
    }
    fake.onGenerate('OPENAI', {
      status: 429,
      json: openaiBody('rate_limit_error', 'slow_down', 'Slow down'),
      headers: { 'retry-after': 'Mon, 30 Nov 2060 10:15:30 GMT' },
    });
    expect(await caught(ask(openaiAdapter, AI_TEST_KEYS.OPENAI))).toMatchObject({
      kind: K.RATE_LIMITED,
      retryAfterMs: 300_000,
    });
  });

  it('OpenAI reads refusals, content filters and failed responses, and keeps the output cap valid', async () => {
    const outcome = async (status, json, headers) => {
      fake.onGenerate('OPENAI', { status, json, headers });
      return caught(ask(openaiAdapter, AI_TEST_KEYS.OPENAI));
    };
    // A failed response is an HTTP 200 whose `error` says why; its output is not read.
    const failed = (code, message = 'It failed.') => ({
      ...OPENAI_CAP_REACHED,
      status: 'failed',
      incomplete_details: null,
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'never read' }] }],
      error: { code, message },
    });
    for (const code of [
      'invalid_prompt',
      'bio_policy',
      'misalignment_policy_violation',
      'cyber_policy',
    ]) {
      expect(await outcome(200, failed(code)), code).toMatchObject({
        kind: K.CONTENT_BLOCKED,
        httpStatus: 200,
        providerCode: code,
        usage: usage(27, 64, 0, 64),
      });
    }
    expect(await outcome(200, failed('server_error'))).toMatchObject({
      kind: K.TRANSIENT,
      retryable: true,
      usage: undefined,
    });
    expect(await outcome(200, failed('rate_limit_exceeded'))).toMatchObject({
      kind: K.RATE_LIMITED,
      retryable: true,
    });
    expect(
      await outcome(
        200,
        failed('data_residency_mismatch', 'The project requires regional processing.'),
      ),
    ).toMatchObject({
      kind: K.UNKNOWN,
      retryable: false,
      message: 'OpenAI returned an unexpected answer: The project requires regional processing.',
    });
    // The same block as an HTTP error: the code decides, not the status.
    expect(
      await outcome(
        400,
        openaiBody('invalid_request_error', 'cyber_policy', 'This request was blocked.'),
      ),
    ).toMatchObject({ kind: K.CONTENT_BLOCKED, httpStatus: 400, usage: undefined });
    // A model that does not exist is told by its code, whatever status carries it.
    for (const status of [404, 400, 403]) {
      expect(
        await outcome(
          status,
          openaiBody(
            'invalid_request_error',
            'model_not_found',
            'The model `x` does not exist or you do not have access to it.',
          ),
        ),
      ).toMatchObject({ kind: K.MODEL_NOT_FOUND, message: sentences('OpenAI')[K.MODEL_NOT_FOUND] });
    }
    expect(
      await outcome(
        503,
        openaiBody('service_unavailable_error', 'server_is_overloaded', 'Overloaded'),
        { 'retry-after': '5' },
      ),
    ).toMatchObject({ kind: K.OVERLOADED, retryAfterMs: 5000, requestId: undefined });
    expect(await outcome(408, openaiBody('server_error', null, 'Request timeout'))).toMatchObject({
      kind: K.TIMEOUT,
      retryable: true,
    });
    expect(await outcome(502, openaiBody('server_error', null, 'Bad gateway'))).toMatchObject({
      kind: K.TRANSIENT,
    });
    expect(
      await outcome(
        400,
        openaiBody(
          'invalid_request_error',
          null,
          'Invalid `service_tier` argument: The requested service tier is not allowed for this project.',
        ),
      ),
    ).toMatchObject({
      kind: K.INVALID_REQUEST,
      message:
        'OpenAI did not accept the request: Invalid `service_tier` argument: The requested service tier is not allowed for this project.',
    });

    // The status of the response is read first; one this call cannot end in is OTHER.
    const finish = async (extra) => {
      fake.onGenerate('OPENAI', { status: 200, json: { ...OPENAI_REASONING, ...extra } });
      return (await ask(openaiAdapter, AI_TEST_KEYS.OPENAI)).finishReason;
    };
    expect(await finish({})).toBe('STOP');
    expect(
      await finish({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }),
    ).toBe('LENGTH');
    for (const extra of [
      { status: 'incomplete', incomplete_details: { reason: 'max_messages' } },
      { status: 'incomplete', incomplete_details: null },
      { status: 'cancelled' },
      { status: 'in_progress' },
      { status: undefined },
    ]) {
      expect(await finish(extra), JSON.stringify(extra)).toBe('OTHER');
    }
    // The raw body has no top-level `output_text`; only the output items are read.
    fake.onGenerate('OPENAI', {
      status: 200,
      json: { ...OPENAI_REASONING, output: [], output_text: 'never read' },
    });
    expect((await ask(openaiAdapter, AI_TEST_KEYS.OPENAI)).text).toBe('');

    // The API refuses a cap under 16, so a smaller one is raised to it; nothing else is changed.
    for (const [asked, sent] of [
      [1, 16],
      [15, 16],
      [16, 16],
      [17, 17],
      [32_000, 32_000],
    ]) {
      fake.onGenerate('OPENAI', { text: 'OK' });
      await ask(openaiAdapter, AI_TEST_KEYS.OPENAI, { maxOutputTokens: asked });
      expect(fake.generateCalls('OPENAI').at(-1).json.max_output_tokens).toBe(sent);
    }
    // The model list is returned whole: nothing in it tells a text model from another kind.
    fake.onModels('OPENAI', {
      status: 200,
      json: {
        object: 'list',
        data: [
          {
            id: 'gpt-6-luna',
            object: 'model',
            created: 1789000000,
            owned_by: 'openai',
            shutdown_date: null,
          },
          {
            id: 'text-embedding-3-small',
            object: 'model',
            created: 1705948997,
            owned_by: 'openai',
            shutdown_date: null,
          },
          {
            id: 'ft:gpt-4o-mini:acme:task-router:9xYz',
            object: 'model',
            created: 0,
            owned_by: 'acme',
          },
          { object: 'model' },
          null,
        ],
      },
    });
    expect(await openaiAdapter.listModels({ apiKey: AI_TEST_KEYS.OPENAI })).toEqual([
      {
        id: 'gpt-6-luna',
        displayName: null,
        inputTokenLimit: null,
        outputTokenLimit: null,
        structuredOutput: null,
        createdAt: '2026-09-10T00:26:40.000Z',
      },
      {
        id: 'text-embedding-3-small',
        displayName: null,
        inputTokenLimit: null,
        outputTokenLimit: null,
        structuredOutput: null,
        createdAt: '2024-01-22T18:43:17.000Z',
      },
      {
        id: 'ft:gpt-4o-mini:acme:task-router:9xYz',
        displayName: null,
        inputTokenLimit: null,
        outputTokenLimit: null,
        structuredOutput: null,
        createdAt: null,
      },
    ]);
  });

  it('Gemini strips the models/ prefix and lists only generateContent models', async () => {
    fake.onModels('GEMINI', {
      status: 200,
      json: {
        models: [
          {
            name: 'models/gemini-3.5-flash-lite',
            baseModelId: 'gemini-3.5-flash-lite',
            version: '3.5',
            displayName: 'Gemini 3.5 Flash-Lite',
            description: 'A cost-efficient model.',
            inputTokenLimit: 1048576,
            outputTokenLimit: 65536,
            supportedGenerationMethods: ['generateContent', 'countTokens', 'batchGenerateContent'],
            thinking: true,
          },
          {
            name: 'models/gemini-embedding-2',
            baseModelId: 'gemini-embedding-2',
            version: '2',
            displayName: 'Gemini Embedding 2',
            description: 'Embedding model.',
            inputTokenLimit: 8192,
            outputTokenLimit: 1,
            supportedGenerationMethods: ['embedContent', 'countTokens'],
          },
          { name: 'models/no-methods-listed', displayName: 'No methods' },
          {
            name: 'gemini-4-hydrogen',
            displayName: 'Gemini 4 Hydrogen',
            supportedGenerationMethods: ['generateContent'],
          },
          { name: 'tunedModels/my-tuned-model', supportedGenerationMethods: ['generateContent'] },
        ],
      },
    });
    const { models } = await aiListModels({
      mode: 'LIVE',
      provider: 'GEMINI',
      apiKey: AI_TEST_KEYS.GEMINI,
    });
    // The id is the bare one that is stored and sent back; the embedding model, the entry
    // without methods and the id with a slash are not offered.
    expect(models).toEqual([
      {
        id: 'gemini-3.5-flash-lite',
        displayName: 'Gemini 3.5 Flash-Lite',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        structuredOutput: null,
        createdAt: null,
      },
      {
        id: 'gemini-4-hydrogen',
        displayName: 'Gemini 4 Hydrogen',
        inputTokenLimit: null,
        outputTokenLimit: null,
        structuredOutput: null,
        createdAt: null,
      },
    ]);
    fake.onModels('GEMINI', [
      { id: 'text-model' },
      { id: 'embedding-model', generationMethods: ['embedContent'] },
    ]);
    expect(
      (await geminiAdapter.listModels({ apiKey: AI_TEST_KEYS.GEMINI })).map((m) => m.id),
    ).toEqual(['text-model']);

    // On the way out the bare id is the one path segment before the method name, and the
    // answering model's name loses the same prefix.
    for (const model of ['gemini-3.5-flash-lite', 'models/gemini-3.5-flash-lite']) {
      fake.onGenerate('GEMINI', { text: 'OK', model: 'models/gemini-3.6-flash' });
      const result = await geminiAdapter.generate({
        apiKey: AI_TEST_KEYS.GEMINI,
        model,
        prompt: PROMPT,
        maxOutputTokens: 64,
      });
      expect(fake.generateCalls('GEMINI').at(-1).path).toBe(
        '/v1beta/models/gemini-3.5-flash-lite:generateContent',
      );
      expect(result.model).toBe('gemini-3.6-flash');
    }
    // The key is in its header on both endpoints, never in the query.
    for (const call of fake.calls) {
      expect(call.query).not.toHaveProperty('key');
      expect(call.headers['x-goog-api-key']).toBe(AI_TEST_KEYS.GEMINI);
    }
    // A list that never ends is not followed for ever.
    let pages = 0;
    fake.onModels('GEMINI', () => {
      pages += 1;
      return {
        status: 200,
        json: {
          models: [
            { name: `models/page-${pages}`, supportedGenerationMethods: ['generateContent'] },
          ],
          nextPageToken: `token-${pages}`,
        },
      };
    });
    expect(await geminiAdapter.listModels({ apiKey: AI_TEST_KEYS.GEMINI })).toHaveLength(10);
    expect(pages).toBe(10);
  });

  it('Gemini 3 models are asked to think at the low level; older models are not', async () => {
    const thinkingOf = async (model) => {
      fake.onGenerate('GEMINI', { text: 'OK' });
      await geminiAdapter.generate({
        apiKey: AI_TEST_KEYS.GEMINI,
        model,
        prompt: PROMPT,
        maxOutputTokens: 64,
      });
      return fake.generateCalls('GEMINI').at(-1).json.generationConfig.thinkingConfig;
    };
    for (const model of ['gemini-3.6-flash', 'models/gemini-3.5-flash', 'gemini-3.1-pro-preview']) {
      expect(await thinkingOf(model)).toEqual({ thinkingLevel: 'low' });
    }
    for (const model of ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-30-test', MODEL]) {
      expect(await thinkingOf(model)).toBeUndefined();
    }
  });

  it('Gemini asks the other free models at once when the chosen one is overloaded', async () => {
    const busy = 'gemini-3.5-flash-lite';
    fake.onGenerate('GEMINI', (call) =>
      call.path.includes(`/${busy}:`) || call.path.includes('/gemini-3.6-flash:')
        ? {
            status: 503,
            json: geminiBody(
              503,
              'UNAVAILABLE',
              'This model is currently experiencing high demand.',
            ),
          }
        : { text: 'From the next free model' },
    );
    const result = await geminiAdapter.generate({
      apiKey: AI_TEST_KEYS.GEMINI,
      model: busy,
      prompt: PROMPT,
      maxOutputTokens: 64,
    });
    expect(result.text).toBe('From the next free model');
    expect(result.model).toBe('gemini-3.1-flash-lite');
    const calls = fake.generateCalls('GEMINI');
    expect(calls.map((call) => call.path.split('/').at(-1))).toEqual([
      `${busy}:generateContent`,
      'gemini-3.6-flash:generateContent',
      'gemini-3.1-flash-lite:generateContent',
    ]);
    // Every Gemini 3 model is still asked to think at the low level.
    for (const call of calls) {
      expect(call.json.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    }
    expect(GEMINI_FALLBACK_MODELS).not.toContain(MODEL);

    // When every model is overloaded, the chosen model's own overload is reported.
    fake.failWith('GEMINI', K.OVERLOADED);
    const before = fake.generateCalls('GEMINI').length;
    const error = await caught(
      geminiAdapter.generate({
        apiKey: AI_TEST_KEYS.GEMINI,
        model: 'gemini-3.6-flash',
        prompt: PROMPT,
        maxOutputTokens: 64,
      }),
    );
    expect(error).toMatchObject({ kind: K.OVERLOADED });
    const tried = fake
      .generateCalls('GEMINI')
      .slice(before)
      .map((call) => call.path.split('/').at(-1).split(':')[0]);
    expect(tried).toEqual(['gemini-3.6-flash', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']);
  });

  it('Gemini does not try other models for a failure that is not an overload', async () => {
    fake.failWith('GEMINI', K.RATE_LIMITED, { times: 1 });
    const error = await caught(
      geminiAdapter.generate({
        apiKey: AI_TEST_KEYS.GEMINI,
        model: 'gemini-3.5-flash-lite',
        prompt: PROMPT,
        maxOutputTokens: 64,
      }),
    );
    expect(error).toMatchObject({ kind: K.RATE_LIMITED });
    expect(fake.generateCalls('GEMINI')).toHaveLength(1);

    // Nor for an overloaded model that is not a Gemini 3 model.
    fake.failWith('GEMINI', K.OVERLOADED);
    const busy = await caught(
      geminiAdapter.generate({
        apiKey: AI_TEST_KEYS.GEMINI,
        model: 'gemini-2.0-flash',
        prompt: PROMPT,
        maxOutputTokens: 64,
      }),
    );
    expect(busy).toMatchObject({ kind: K.OVERLOADED });
    expect(fake.generateCalls('GEMINI')).toHaveLength(2);
  });

  it('Gemini asks once more without the thinking setting when the model refuses it', async () => {
    fake.onGenerate('GEMINI', (call) =>
      call.json.generationConfig.thinkingConfig
        ? {
            status: 400,
            json: geminiBody(
              400,
              'INVALID_ARGUMENT',
              'Thinking level is not supported for this model.',
            ),
          }
        : { text: 'Without thinking' },
    );
    const result = await geminiAdapter.generate({
      apiKey: AI_TEST_KEYS.GEMINI,
      model: 'gemini-3-test',
      prompt: PROMPT,
      maxOutputTokens: 64,
    });
    expect(result.text).toBe('Without thinking');
    const [first, second] = fake.generateCalls('GEMINI').map((call) => call.json.generationConfig);
    expect(first.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect(second).toEqual({ maxOutputTokens: 64 });

    // Any other bad request is reported at once, without a second call.
    const before = fake.generateCalls('GEMINI').length;
    fake.onGenerate('GEMINI', {
      status: 400,
      json: geminiBody(400, 'INVALID_ARGUMENT', 'Request contains an invalid argument.'),
    });
    const error = await caught(
      geminiAdapter.generate({
        apiKey: AI_TEST_KEYS.GEMINI,
        model: 'gemini-3-test',
        prompt: PROMPT,
        maxOutputTokens: 64,
      }),
    );
    expect(error).toMatchObject({ kind: K.INVALID_REQUEST });
    expect(fake.generateCalls('GEMINI').length - before).toBe(1);
  });

  it('Gemini tells an invalid key, used-up credit and a blocked answer from a bad request', async () => {
    const key = AI_TEST_KEYS.GEMINI;
    const outcome = async (status, json) => {
      fake.onGenerate('GEMINI', { status, json });
      return caught(ask(geminiAdapter, key));
    };
    const invalidKey = [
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
    ];
    // An invalid key is an HTTP 400 here. Only the reason in the details tells it from a
    // request that is wrong, which is a 400 as well.
    expect(
      await outcome(
        400,
        geminiBody(
          400,
          'INVALID_ARGUMENT',
          'API key not valid. Please pass a valid API key.',
          invalidKey,
        ),
      ),
    ).toMatchObject({
      kind: K.AUTH,
      httpStatus: 400,
      providerCode: 'API_KEY_INVALID',
      providerType: 'INVALID_ARGUMENT',
      message: sentences('Google Gemini')[K.AUTH],
    });
    expect(
      await outcome(
        400,
        geminiBody(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.'),
      ),
    ).toMatchObject({ kind: K.INVALID_REQUEST });
    expect(
      await outcome(
        401,
        geminiBody(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.'),
      ),
    ).toMatchObject({ kind: K.AUTH });
    // Prepaid credit that is used up has a status of its own, and so has a project that must
    // enable billing first. Neither is retried, unlike a rate limit.
    expect(
      await outcome(
        402,
        geminiBody(402, 'RESOURCE_EXHAUSTED', 'Your Prepay credit balance is depleted.'),
      ),
    ).toMatchObject({ kind: K.QUOTA_EXHAUSTED, retryable: false });
    expect(
      await outcome(
        400,
        geminiBody(
          400,
          'FAILED_PRECONDITION',
          'Gemini API free tier is not available in your country. Please enable billing on your project in Google AI Studio.',
        ),
      ),
    ).toMatchObject({ kind: K.QUOTA_EXHAUSTED, retryable: false });
    expect(
      await outcome(
        429,
        geminiBody(429, 'RESOURCE_EXHAUSTED', 'Resource has been exhausted (e.g. check quota).'),
      ),
    ).toMatchObject({ kind: K.RATE_LIMITED, retryable: true, retryAfterMs: undefined });
    expect(
      await outcome(
        403,
        geminiBody(
          403,
          'PERMISSION_DENIED',
          'Your API key was reported as leaked. Please use another API key.',
        ),
      ),
    ).toMatchObject({ kind: K.PERMISSION });
    expect(await outcome(408, geminiBody(408, 'DEADLINE_EXCEEDED', 'Timeout'))).toMatchObject({
      kind: K.TIMEOUT,
    });
    // An error envelope under a success status is still an error.
    expect(
      await outcome(200, geminiBody(503, 'UNAVAILABLE', 'The model is overloaded.')),
    ).toMatchObject({ kind: K.OVERLOADED, httpStatus: 200 });

    // Reasons an answer stops for: cut short, blocked, or something this app has no name for.
    const candidate = (finishReason, parts = [{ text: 'partly' }]) => ({
      ...GEMINI_THINKING,
      candidates: [{ content: { role: 'model', parts }, finishReason, index: 0 }],
    });
    const finish = async (finishReason) => {
      fake.onGenerate('GEMINI', { status: 200, json: candidate(finishReason) });
      return ask(geminiAdapter, key).then(
        (result) => result.finishReason,
        (err) => err.kind,
      );
    };
    expect(await finish('STOP')).toBe('STOP');
    expect(await finish('MAX_TOKENS')).toBe('LENGTH');
    expect(await finish('CONTINUATION')).toBe('LENGTH');
    for (const reason of [
      'SAFETY',
      'PROHIBITED_CONTENT',
      'BLOCKLIST',
      'SPII',
      'RECITATION',
      'LANGUAGE',
      'ESCALATION',
    ]) {
      expect(await finish(reason), reason).toBe(K.CONTENT_BLOCKED);
    }
    // A structural problem is not a refusal of the content.
    for (const reason of [
      'OTHER',
      'MALFORMED_RESPONSE',
      'MALFORMED_FUNCTION_CALL',
      'FINISH_REASON_UNSPECIFIED',
      'SOMETHING_NEW',
      undefined,
      'constructor',
    ]) {
      expect(await finish(reason), String(reason)).toBe('OTHER');
    }
    // The account, not the content: Google limited or disabled it.
    fake.onGenerate('GEMINI', { status: 200, json: candidate('PUP_LIMITED_DISABLED') });
    expect(await caught(ask(geminiAdapter, key))).toMatchObject({
      kind: K.PERMISSION,
      httpStatus: 200,
      providerCode: 'PUP_LIMITED_DISABLED',
      usage: undefined,
    });
    // An answer with neither a candidate nor a block reason is no answer.
    for (const json of [
      { usageMetadata: { promptTokenCount: 3 } },
      { candidates: [] },
      { candidates: [null] },
      { promptFeedback: {} },
    ]) {
      expect(await outcome(200, json), JSON.stringify(json)).toMatchObject({
        kind: K.UNKNOWN,
        httpStatus: 200,
      });
    }

    // Google leaves out a counter that is zero: with usage present, an absent count is not
    // "unknown". Thoughts are added to the output, since the candidates count leaves them out.
    const usageOf = async (usageMetadata) => {
      fake.onGenerate('GEMINI', { status: 200, json: { ...candidate('STOP'), usageMetadata } });
      return (await ask(geminiAdapter, key)).usage;
    };
    expect(
      await usageOf({ promptTokenCount: 4, candidatesTokenCount: 12, totalTokenCount: 16 }),
    ).toEqual(usage(4, 12, null, null));
    expect(
      await usageOf({
        promptTokenCount: 19,
        candidatesTokenCount: 1,
        thoughtsTokenCount: 24,
        cachedContentTokenCount: 8,
        totalTokenCount: 44,
      }),
    ).toEqual(usage(19, 25, 8, 24));
    expect(
      await usageOf({ promptTokenCount: 19, thoughtsTokenCount: 64, totalTokenCount: 83 }),
    ).toEqual(usage(19, 64, null, 64));
    expect(await usageOf({ promptTokenCount: 12, totalTokenCount: 12 })).toEqual(
      usage(12, 0, null, null),
    );
    expect(await usageOf({})).toEqual(usage(0, 0, null, null));
    expect(await usageOf(undefined)).toEqual(NO_USAGE);

    // The model id becomes part of the URL, so one that could change the path is refused
    // before any request, whatever the caller checked.
    const sent = fake.generateCalls('GEMINI').length;
    for (const model of [
      'gemini:generateContent',
      'a:b',
      'models/a/b',
      '../v1/secret',
      'a?key=1',
      'a b',
      '',
      'x'.repeat(129),
      undefined,
      42,
    ]) {
      const err = await caught(
        geminiAdapter.generate({ apiKey: key, model, prompt: PROMPT, maxOutputTokens: 64 }),
      );
      expect(err, String(model)).toMatchObject({
        kind: K.MODEL_NOT_FOUND,
        preflight: true,
        provider: 'GEMINI',
        retryable: false,
      });
    }
    expect(fake.generateCalls('GEMINI')).toHaveLength(sent);
    expect(
      (
        await caught(
          geminiAdapter.generate({
            apiKey: key,
            model: 'a:b',
            prompt: PROMPT,
            maxOutputTokens: 64,
          }),
        )
      ).message,
    ).toBe('Google Gemini does not offer the model "a:b" to this key.');
  });
});

describe('AI adapter registry', () => {
  it('refuses a request that cannot be sent before any provider is called', async () => {
    const good = {
      mode: 'LIVE',
      provider: 'OPENAI',
      apiKey: AI_TEST_KEYS.OPENAI,
      model: MODEL,
      prompt: PROMPT,
      maxOutputTokens: 256,
    };
    const REFUSED = [
      [{ model: undefined }, 'the model id is missing or not valid'],
      [{ model: '' }, 'the model id is missing or not valid'],
      [{ model: ' test-model-a ' }, 'the model id is missing or not valid'],
      [{ model: 'models/test-model-a' }, 'the model id is missing or not valid'],
      [{ model: 'x'.repeat(129) }, 'the model id is missing or not valid'],
      [{ model: 42 }, 'the model id is missing or not valid'],
      [{ prompt: undefined }, 'the prompt is empty'],
      [{ prompt: '   ' }, 'the prompt is empty'],
      [{ prompt: ['a prompt'] }, 'the prompt is empty'],
      [{ system: { text: 'no' } }, 'the system text is not text'],
      [{ maxOutputTokens: undefined }, 'the output limit must be a whole number of at least 1'],
      [{ maxOutputTokens: 0 }, 'the output limit must be a whole number of at least 1'],
      [{ maxOutputTokens: -5 }, 'the output limit must be a whole number of at least 1'],
      [{ maxOutputTokens: 12.5 }, 'the output limit must be a whole number of at least 1'],
      [{ maxOutputTokens: '256' }, 'the output limit must be a whole number of at least 1'],
      [{ jsonSchema: 'a schema' }, 'the JSON schema is not an object'],
      [{ jsonSchema: [SCHEMA] }, 'the JSON schema is not an object'],
      [{ apiKey: undefined }, 'the saved API key is missing or cannot be sent'],
      [{ apiKey: 'two words 0123456789' }, 'the saved API key is missing or cannot be sent'],
    ];
    for (const mode of ['LIVE', 'SIMULATED']) {
      for (const [change, detail] of REFUSED) {
        // The simulation never looks at a key, so a missing one is no reason to refuse there.
        if (mode === 'SIMULATED' && 'apiKey' in change) continue;
        const err = await caught(aiGenerate({ ...good, mode, ...change }));
        expect(err, JSON.stringify(change)).toBeInstanceOf(AiProviderError);
        expect(err).toMatchObject({
          kind: K.INVALID_REQUEST,
          provider: 'OPENAI',
          // `preflight` tells the caller that no provider was called and nothing was spent.
          preflight: true,
          retryable: false,
          attempts: 1,
          message: `OpenAI did not accept the request: ${detail}`,
        });
      }
    }
    expect(fake.calls).toHaveLength(0);
    for (const provider of AI_PROVIDER_LIST) {
      expect(await caught(aiListModels({ mode: 'LIVE', provider }))).toMatchObject({
        kind: K.INVALID_REQUEST,
        preflight: true,
        provider,
      });
    }
    expect(fake.calls).toHaveLength(0);

    // What is allowed: empty system text and a null schema are simply not sent.
    await aiGenerate({ ...good, system: '', jsonSchema: null });
    await aiGenerate({ ...good, system: null });
    expect(fake.generateCalls('OPENAI').map((call) => call.json)).toEqual([
      { model: MODEL, input: PROMPT, max_output_tokens: 256, store: false },
      { model: MODEL, input: PROMPT, max_output_tokens: 256, store: false },
    ]);
    // Without a timeout of its own a call gets the server's AI request timeout.
    expect(await aiGenerate(good)).toMatchObject({ attempts: 1, simulated: false });

    // What the module layer imports from here, and nothing it has to reach past.
    expect(Object.keys(registry).sort()).toEqual([
      'AI_PRICES',
      'AiProviderError',
      'aiAdapterFor',
      'aiGenerate',
      'aiGenerateImage',
      'aiListModels',
      'estimateCostMicros',
      'priceFor',
      'sanitizeAiText',
    ]);
    expect(registry.AiProviderError).toBe(AiProviderError);
    expect(registry.sanitizeAiText).toBe(sanitizeAiText);
  });
});

describe('AiProviderError', () => {
  it('says each kind of failure in one fixed sentence', () => {
    expect(Object.keys(AI_ERROR_MESSAGES).sort()).toEqual(Object.values(K).sort());
    for (const provider of AI_PROVIDER_LIST) {
      const name = { ANTHROPIC: 'Anthropic', OPENAI: 'OpenAI', GEMINI: 'Google Gemini' }[provider];
      const said = sentences(name, 'model-x');
      for (const kind of Object.values(K)) {
        const err = new AiProviderError({
          kind,
          provider,
          model: 'model-x',
          detail: 'the detail',
          secrets: ['unused-secret'],
        });
        const detailed = kind === K.INVALID_REQUEST || kind === K.UNKNOWN;
        expect(err.message, kind).toBe(detailed ? `${said[kind]}: the detail` : said[kind]);
        // Without a detail the two open sentences are closed with a full stop.
        expect(new AiProviderError({ kind, provider, model: 'model-x' }).message).toBe(
          detailed ? `${said[kind]}.` : said[kind],
        );
        expect(err).toMatchObject({
          name: 'AiProviderError',
          kind,
          provider,
          retryable: [K.RATE_LIMITED, K.OVERLOADED, K.TIMEOUT, K.TRANSIENT].includes(kind),
          preflight: false,
          attempts: 1,
          usage: undefined,
        });
        expect(err).toBeInstanceOf(Error);
      }
    }

    // A kind nobody defined is UNKNOWN, and a provider nobody named still gets a sentence.
    expect(new AiProviderError({ kind: 'NOT_A_KIND', provider: 'OPENAI' })).toMatchObject({
      kind: K.UNKNOWN,
      message: 'OpenAI returned an unexpected answer.',
    });
    expect(new AiProviderError().message).toBe('The AI provider returned an unexpected answer.');
    expect(new AiProviderError({ kind: K.TIMEOUT, provider: 'constructor' }).message).toBe(
      'The AI provider did not answer in time.',
    );

    // The model named by MODEL_NOT_FOUND: as given, also under the specification's own name
    // for it, and never a key.
    const notFound = (extra) =>
      new AiProviderError({ kind: K.MODEL_NOT_FOUND, provider: 'OPENAI', ...extra }).message;
    expect(notFound({ model: 'ft:gpt-4o-mini:acme:task-router:9xYz' })).toBe(
      'OpenAI does not offer the model "ft:gpt-4o-mini:acme:task-router:9xYz" to this key.',
    );
    expect(notFound({ context: { model: 'gpt-x' } })).toBe(
      'OpenAI does not offer the model "gpt-x" to this key.',
    );
    expect(notFound({})).toBe('OpenAI does not offer this model to this key.');
    expect(notFound({ model: AI_TEST_KEYS.OPENAI })).toBe(
      'OpenAI does not offer the model "[removed]" to this key.',
    );
    expect(
      notFound({
        model: 'plain-but-SECRET-key-0123456789',
        secrets: ['plain-but-SECRET-key-0123456789'],
      }),
    ).toBe('OpenAI does not offer the model "[removed]" to this key.');

    // A message of the caller's own replaces the sentence, and is cleaned like everything else.
    expect(
      new AiProviderError({
        kind: K.AUTH,
        provider: 'OPENAI',
        message: `Rejected: ${AI_TEST_KEYS.OPENAI}`,
      }).message,
    ).toBe('Rejected: [removed]');
    expect(
      new AiProviderError({
        kind: K.UNKNOWN,
        provider: 'OPENAI',
        message: 'Something else.',
        detail: 'why',
      }).message,
    ).toBe('Something else: why');

    // Whatever is given, the message fits where it is stored.
    const long = new AiProviderError({
      kind: K.MODEL_NOT_FOUND,
      provider: 'GEMINI',
      model: 'm'.repeat(128),
    });
    expect(long.message.length).toBeLessThanOrEqual(AI_LIMITS.ERROR_MESSAGE_MAX);
    expect(
      new AiProviderError({ kind: K.INVALID_REQUEST, provider: 'GEMINI', detail: 'd'.repeat(5000) })
        .message,
    ).toHaveLength(AI_LIMITS.ERROR_MESSAGE_MAX);

    // The other fields are diagnostics: only what is shaped like one is kept.
    const err = new AiProviderError({
      kind: K.RATE_LIMITED,
      provider: 'ANTHROPIC',
      httpStatus: 429,
      providerCode: 'ramp_limit_exceeded',
      providerType: 'rate_limit_error',
      requestId: 'req_011CSHoEeqs5C35K2UUqR7Fy',
      retryAfterMs: 17_000,
      usage: { inputTokens: 5, outputTokens: 0 },
      preflight: 'yes',
    });
    expect(err.toLog()).toEqual({
      provider: 'ANTHROPIC',
      kind: 'RATE_LIMITED',
      httpStatus: 429,
      providerCode: 'ramp_limit_exceeded',
      providerType: 'rate_limit_error',
      requestId: 'req_011CSHoEeqs5C35K2UUqR7Fy',
      retryable: true,
      retryAfterMs: 17_000,
      attempts: 1,
      message: 'Anthropic is limiting requests for this key right now.',
    });
    expect(err.usage).toEqual(usage(5, 0));
    expect(err.preflight).toBe(false);
    expect(
      new AiProviderError({
        kind: K.TRANSIENT,
        httpStatus: '500',
        providerCode: 'two words',
        providerType: { a: 1 },
        requestId: 'r'.repeat(129),
        retryAfterMs: -1,
        retryable: 'no',
      }),
    ).toMatchObject({
      httpStatus: undefined,
      providerCode: undefined,
      providerType: undefined,
      requestId: undefined,
      retryAfterMs: undefined,
      retryable: true,
    });
    expect(safeProviderToken('req_abc-123.X:y/z+w=@', { max: 64 })).toBe('req_abc-123.X:y/z+w=@');
    expect(safeProviderToken(404)).toBe('404');
    for (const value of [
      AI_TEST_KEYS.ANTHROPIC,
      AI_TEST_KEYS.GEMINI,
      `id-${AI_TEST_KEYS.OPENAI}`,
      'two words',
      '',
      ' ',
      null,
      undefined,
      {},
      'x'.repeat(65),
    ]) {
      expect(safeProviderToken(value), String(value)).toBeUndefined();
    }
    expect(
      safeProviderToken('holds-my-own-secret-value', { secrets: ['my-own-secret'] }),
    ).toBeUndefined();
    // The cause is kept only when one was given.
    expect(Object.hasOwn(new AiProviderError({ kind: K.TRANSIENT }), 'cause')).toBe(false);
    const cause = new Error('socket hang up');
    expect(new AiProviderError({ kind: K.TRANSIENT, cause }).cause).toBe(cause);
  });

  it('cleans provider text of keys before it is kept', () => {
    const key = AI_TEST_KEYS.ANTHROPIC;
    // The key that was used is removed wherever it is, whatever it looks like.
    expect(sanitizeAiText(`a ${key} b`, { secrets: [key] })).toBe('a [removed] b');
    expect(
      sanitizeAiText('a plainsecretvalue b plainsecretvalue', { secrets: ['plainsecretvalue'] }),
    ).toBe('a [removed] b [removed]');
    // Also where it was written into a URL.
    expect(sanitizeAiText('a pp%2Fqq%20rr%3Dss b', { secrets: ['pp/qq rr=ss'] })).toBe(
      'a [removed] b',
    );
    // Too short to be a key: left alone, or ordinary words would vanish.
    expect(sanitizeAiText('the model is the model', { secrets: ['model', '', null, 42] })).toBe(
      'the model is the model',
    );

    // Without knowing the key: what looks like one, and what is written next to a key's name.
    for (const [text, clean] of [
      [
        'Incorrect API key provided: sk-proj-********************************wXyZ. Find it online.',
        'Incorrect API key provided: [removed] Find it online.',
      ],
      ['key sk-ant-api03-AbCdEf_123456 was revoked', 'key [removed] was revoked'],
      ['key AIzaSyD-0123456789abcdefghijklmnopqrstu was revoked', 'key [removed] was revoked'],
      ['sent Authorization: Bearer abc.def.ghi to the API', 'sent [removed] to the API'],
      ['sent bearer abc123 twice', 'sent [removed] twice'],
      ['x-api-key: abc123456 and x-goog-api-key=def123456', '[removed] and [removed]'],
      [
        'api_key=abc apikey: def api-key = ghi "key": "jkl"',
        '[removed] [removed] [removed] "[removed]',
      ],
      [
        'see https://example.test/a/b?token=abc&x=1#frag for help',
        'see https://example.test/a/b for help',
      ],
      ['line one\r\nline\ttwo\u0000\u001b[31m   three', 'line one line two [31m three'],
      ['  padded  ', 'padded'],
    ]) {
      expect(sanitizeAiText(text), text).toBe(clean);
    }
    // What is not a secret stays readable.
    for (const text of [
      'This model does not support assistant message prefill. The conversation must end with a user message.',
      'max_tokens: 99999 > 64000, which is the maximum allowed number of output tokens.',
      'Invalid `service_tier` argument: The requested service tier is not allowed for this project.',
      'Invalid JSON payload received. Unknown name "maxOutputToken" at \'generation_config\': Cannot find field.',
      'API key not valid. Please pass a valid API key.',
      'See https://example.test/docs/errors for help.',
    ]) {
      expect(sanitizeAiText(text), text).toBe(text);
    }
    expect(sanitizeAiText(undefined)).toBe('');
    expect(sanitizeAiText(null)).toBe('');
    expect(sanitizeAiText(12345)).toBe('12345');
    expect(sanitizeAiText('x'.repeat(1000))).toHaveLength(AI_LIMITS.ERROR_MESSAGE_MAX);
    // A character made of two parts is not cut in half at the limit.
    const cut = sanitizeAiText(`${'x'.repeat(AI_LIMITS.ERROR_MESSAGE_MAX - 1)}😀 tail`);
    expect(cut).toBe('x'.repeat(AI_LIMITS.ERROR_MESSAGE_MAX - 1));
    // A key that straddles the limit is removed before the text is cut.
    expect(
      sanitizeAiText(`${'y'.repeat(AI_LIMITS.ERROR_MESSAGE_MAX - 10)} ${key}`, { secrets: [key] }),
    ).not.toMatch(/SECRET|sk-ant/);
  });
});
