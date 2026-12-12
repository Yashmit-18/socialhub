import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AI_ERROR_KINDS,
  AI_FINISH_REASONS,
  AI_PROVIDER_LABELS,
  AI_PROVIDER_LIST,
} from '@socialhub/shared';
import { AiProviderError } from '../src/integrations/ai/aiError.js';
import { anthropicAdapter } from '../src/integrations/ai/anthropic.js';
import { geminiAdapter } from '../src/integrations/ai/gemini.js';
import { setAiTransportForTests } from '../src/integrations/ai/http.js';
import { aiAdapterFor, aiGenerate, aiListModels } from '../src/integrations/ai/index.js';
import { openaiAdapter } from '../src/integrations/ai/openai.js';
import { aiSettings, setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import {
  AI_SIMULATION_MODELS,
  AI_SIMULATION_PREFIXES,
  setSimulatedAiBehaviourForTests,
  simulatedAdapter,
} from '../src/integrations/ai/simulated.js';
import { AI_TEST_KEYS, FakeAi } from './fakeAi.js';

/**
 * The simulated adapter (integrations/ai/simulated.js): what AI_MODE=simulated answers with.
 * It contacts nobody, so everything it returns is made up, and these tests check that it says
 * so and that no request and no key is involved.
 */

const K = AI_ERROR_KINDS;
const PROMPT = 'Reply with the single word OK.';
const SYSTEM = 'Be brief.';

/** One generation in the server's mode, which is SIMULATED in these tests. */
const simulate = (provider, extra = {}) =>
  aiGenerate({ provider, model: 'sim-standard', prompt: PROMPT, maxOutputTokens: 256, ...extra });

const caught = (promise) =>
  promise.then(
    () => {
      throw new Error('Expected the call to fail');
    },
    (err) => err,
  );

/** A transport that fails the test if the simulation ever makes a request. */
function forbidHttp() {
  const requests = [];
  setAiTransportForTests((url) => {
    requests.push(url);
    throw new Error('The simulation made an HTTP request');
  });
  return requests;
}

beforeEach(() => {
  setAiSettingsForTests({ mode: 'SIMULATED' });
});

afterEach(() => {
  setSimulatedAiBehaviourForTests();
  setAiTransportForTests();
  setAiSettingsForTests();
});

describe('simulated AI', () => {
  it('answers deterministically and says no provider was contacted', async () => {
    for (const provider of AI_PROVIDER_LIST) {
      const first = await simulate(provider, { system: SYSTEM });
      const text = `Simulated response from ${AI_PROVIDER_LABELS[provider]} (sim-standard). No AI provider was contacted.`;
      const digest = createHash('sha256')
        .update(`${provider}|sim-standard|${PROMPT}`)
        .digest('hex');
      expect(first).toEqual({
        result: {
          text,
          usage: {
            // About four characters to a token, of the system text and the prompt together.
            inputTokens: Math.ceil((SYSTEM.length + PROMPT.length) / 4),
            outputTokens: Math.ceil(text.length / 4),
            cachedInputTokens: null,
            reasoningTokens: null,
          },
          finishReason: AI_FINISH_REASONS.STOP,
          model: 'sim-standard',
          requestId: `sim-${digest.slice(0, 16)}`,
        },
        attempts: 1,
        simulated: true,
      });
      expect(first.result.usage.inputTokens).toBe(10);
      // The same request gets the same answer, every time.
      expect(await simulate(provider, { system: SYSTEM })).toEqual(first);
      expect(
        await simulatedAdapter.generate({
          provider,
          model: 'sim-standard',
          system: SYSTEM,
          prompt: PROMPT,
          maxOutputTokens: 256,
        }),
      ).toEqual(first.result);
    }

    // The answer names its provider and model, so different requests differ.
    const [anthropic, openai] = [await simulate('ANTHROPIC'), await simulate('OPENAI')];
    expect(anthropic.result.text).toContain('Anthropic');
    expect(openai.result.text).toContain('OpenAI');
    expect(anthropic.result.requestId).not.toBe(openai.result.requestId);
    expect((await simulate('GEMINI', { model: 'sim-structured' })).result.text).toBe(
      'Simulated response from Google Gemini (sim-structured). No AI provider was contacted.',
    );
    expect((await simulate('OPENAI', { prompt: 'Another prompt.' })).result.requestId).not.toBe(
      openai.result.requestId,
    );
    // Without system text only the prompt is counted, and the output count respects the cap.
    expect(openai.result.usage.inputTokens).toBe(Math.ceil(PROMPT.length / 4));
    expect((await simulate('OPENAI', { maxOutputTokens: 3 })).result.usage.outputTokens).toBe(3);

    // With a JSON schema the answer is an object with every required top-level property.
    const jsonSchema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        count: { type: 'integer' },
        ratio: { type: 'number' },
        ok: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } },
        meta: { type: 'object', properties: { inner: { type: 'string' } }, required: ['inner'] },
        maybe: { type: ['null', 'string'] },
        anything: {},
        optional: { type: 'string' },
      },
      required: ['title', 'count', 'ratio', 'ok', 'tags', 'meta', 'maybe', 'anything', 'missing'],
    };
    const structured = await simulate('ANTHROPIC', { model: 'sim-structured', jsonSchema });
    const expected = {
      title: 'simulated',
      count: 0,
      ratio: 0,
      ok: false,
      tags: [],
      meta: {},
      maybe: 'simulated',
      anything: null,
      missing: null,
    };
    expect(structured.result.json).toEqual(expected);
    expect(JSON.parse(structured.result.text)).toEqual(expected);
    expect(structured.result.finishReason).toBe('STOP');
    expect(structured.simulated).toBe(true);
    expect((await simulate('GEMINI', { jsonSchema: { type: 'object' } })).result).toMatchObject({
      text: '{}',
      json: {},
    });
    // Without a schema there is no `json`, as with a real provider.
    expect(anthropic.result).not.toHaveProperty('json');
  });

  it('makes no HTTP request and ignores the key', async () => {
    const requests = forbidHttp();
    const seen = [];
    setSimulatedAiBehaviourForTests((request) => {
      seen.push(request);
    });
    for (const provider of AI_PROVIDER_LIST) {
      const apiKey = AI_TEST_KEYS[provider];
      const withKey = await simulate(provider, { apiKey });
      const { models, simulated } = await aiListModels({ provider, apiKey });
      expect(simulated).toBe(true);
      expect(models.length).toBeGreaterThan(0);
      // The key a caller passes does not reach the adapter, and nothing in the answer has it.
      expect(seen.at(-1)).toMatchObject({
        provider,
        model: 'sim-standard',
        prompt: PROMPT,
        attempt: 1,
      });
      expect(seen.at(-1).apiKey).toBeUndefined();
      expect(inspect([withKey, models, seen], { depth: 8 })).not.toContain(apiKey);
      // The answer does not depend on whether a key was given at all.
      expect(await simulate(provider)).toEqual(withKey);
    }
    expect(seen).toHaveLength(6);

    // The adapter itself never reads a key, even when it is handed one directly.
    setSimulatedAiBehaviourForTests();
    const request = {
      provider: 'OPENAI',
      model: 'sim-standard',
      prompt: PROMPT,
      maxOutputTokens: 64,
    };
    expect(await simulatedAdapter.generate({ ...request, apiKey: AI_TEST_KEYS.OPENAI })).toEqual(
      await simulatedAdapter.generate(request),
    );
    expect(
      await simulatedAdapter.listModels({ provider: 'OPENAI', apiKey: AI_TEST_KEYS.OPENAI }),
    ).toEqual(await simulatedAdapter.listModels({}));

    expect(requests).toEqual([]);
    expect(globalThis.__blockedAiRequests).toEqual([]);
  });

  it('rehearses every failure prefix', async () => {
    const requests = forbidHttp();
    const P = AI_SIMULATION_PREFIXES;
    // Model id prefix → the kind it fails with, and how often it is tried: a rate limit and
    // an overload use up both retries, a timeout is asked once more.
    const REHEARSALS = [
      [P.FAIL_AUTH, K.AUTH, 1, 'OpenAI did not accept this API key.'],
      [
        P.FAIL_PERMISSION,
        K.PERMISSION,
        1,
        'OpenAI refused this request. The key is not allowed to use this model or feature.',
      ],
      [
        P.FAIL_QUOTA,
        K.QUOTA_EXHAUSTED,
        1,
        'OpenAI reports that this account has no credit left or has reached its spending limit.',
      ],
      [
        P.FAIL_MODEL,
        K.MODEL_NOT_FOUND,
        1,
        'OpenAI does not offer the model "sim-fail-model" to this key.',
      ],
      [
        P.FAIL_INVALID,
        K.INVALID_REQUEST,
        1,
        'OpenAI did not accept the request: this is a simulated failure, no AI provider was contacted',
      ],
      [P.BLOCKED, K.CONTENT_BLOCKED, 1, 'OpenAI declined to answer this request.'],
      [P.RATE_LIMITED, K.RATE_LIMITED, 3, 'OpenAI is limiting requests for this key right now.'],
      [P.DOWN, K.OVERLOADED, 3, 'OpenAI is overloaded right now.'],
      [P.TIMEOUT, K.TIMEOUT, 2, 'OpenAI did not answer in time.'],
    ];
    // Every prefix is rehearsed here, except the one that recovers (the next test).
    expect([...REHEARSALS.map(([prefix]) => prefix), P.FLAKY].sort()).toEqual(
      Object.values(P).sort(),
    );
    expect(Object.isFrozen(P)).toBe(true);

    for (const [prefix, kind, attempts, message] of REHEARSALS) {
      const err = await caught(simulate('OPENAI', { model: prefix, system: SYSTEM }));
      expect(err, prefix).toBeInstanceOf(AiProviderError);
      expect(err, prefix).toMatchObject({
        kind,
        provider: 'OPENAI',
        attempts,
        message,
        // A rehearsed failure stands for a provider's answer, not for a refusal on this side.
        preflight: false,
        providerType: 'simulated',
        httpStatus: undefined,
      });
      // The prefix decides, so any id that starts with it behaves the same.
      expect(await caught(simulate('ANTHROPIC', { model: `${prefix}-again.2` }))).toMatchObject({
        kind,
        provider: 'ANTHROPIC',
        attempts,
      });
    }

    // A blocked answer still counts the input it was given, and no output.
    const blocked = await caught(simulate('GEMINI', { model: 'sim-blocked', system: SYSTEM }));
    expect(blocked.usage).toEqual({
      inputTokens: Math.ceil((SYSTEM.length + PROMPT.length) / 4),
      outputTokens: 0,
      cachedInputTokens: null,
      reasoningTokens: null,
    });
    expect((await caught(simulate('GEMINI', { model: 'sim-fail-auth' }))).usage).toBeUndefined();
    // In tests the rate-limited rehearsal asks for no wait, so its retries follow at once.
    expect(await caught(simulate('GEMINI', { model: 'sim-rate-limited' }))).toMatchObject({
      retryAfterMs: 0,
      retryable: true,
    });
    // A model that only looks similar is an ordinary simulated model.
    expect((await simulate('OPENAI', { model: 'simulated-fail-auth' })).result.text).toContain(
      'No AI provider was contacted.',
    );
    expect(requests).toEqual([]);
  });

  it('sim-flaky succeeds on the second attempt', async () => {
    const flaky = {
      provider: 'ANTHROPIC',
      model: 'sim-flaky',
      prompt: PROMPT,
      maxOutputTokens: 64,
    };
    const first = await caught(simulatedAdapter.generate({ ...flaky, attempt: 1 }));
    expect(first).toMatchObject({
      kind: K.TRANSIENT,
      retryable: true,
      message: 'Anthropic could not be reached or had a temporary problem.',
    });
    const second = await simulatedAdapter.generate({ ...flaky, attempt: 2 });
    expect(second.text).toBe(
      'Simulated response from Anthropic (sim-flaky). No AI provider was contacted.',
    );

    // Through the registry the failed attempt is retried, and the call says it took two.
    const { result, attempts, simulated } = await simulate('ANTHROPIC', { model: 'sim-flaky' });
    expect({ attempts, simulated, finishReason: result.finishReason }).toEqual({
      attempts: 2,
      simulated: true,
      finishReason: 'STOP',
    });
    expect(result).toEqual(second);

    // The test hook replaces the rehearsal: it can fail, answer, or leave the usual answer.
    const tried = [];
    setSimulatedAiBehaviourForTests((request) => {
      tried.push(request.attempt);
      if (request.attempt < 3) {
        throw new AiProviderError({ kind: K.OVERLOADED, provider: request.provider });
      }
      return undefined;
    });
    const recovered = await simulate('GEMINI', { model: 'sim-fail-auth' });
    expect(tried).toEqual([1, 2, 3]);
    expect(recovered).toMatchObject({ attempts: 3, simulated: true });
    expect(recovered.result.text).toContain('(sim-fail-auth). No AI provider was contacted.');
    const scripted = {
      text: 'scripted',
      usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: null, reasoningTokens: null },
      finishReason: 'LENGTH',
      model: 'sim-standard',
      requestId: null,
    };
    setSimulatedAiBehaviourForTests(async () => scripted);
    expect((await simulate('GEMINI')).result).toBe(scripted);
    // A failure that stands for a refusal before any call, and one that is no provider error.
    setSimulatedAiBehaviourForTests(() => {
      throw new AiProviderError({ kind: K.INVALID_REQUEST, provider: 'GEMINI', preflight: true });
    });
    expect(await caught(simulate('GEMINI'))).toMatchObject({ preflight: true, attempts: 1 });
    const bug = new RangeError('not a provider error');
    setSimulatedAiBehaviourForTests(() => {
      throw bug;
    });
    expect(await caught(simulate('GEMINI'))).toBe(bug);
    setSimulatedAiBehaviourForTests();
    expect((await simulate('GEMINI')).result.text).toContain(
      'Simulated response from Google Gemini',
    );
    // Like every adapter it refuses an output cap that is not a positive whole number.
    for (const maxOutputTokens of [undefined, 0, -1, 1.5, Number.NaN, '64']) {
      const err = await caught(simulatedAdapter.generate({ ...flaky, maxOutputTokens }));
      expect(err).toMatchObject({ kind: K.INVALID_REQUEST, preflight: true });
    }
  });

  it('lists the simulated models', async () => {
    const requests = forbidHttp();
    const expected = [...AI_SIMULATION_MODELS].sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const provider of AI_PROVIDER_LIST) {
      expect(await aiListModels({ provider })).toEqual({ models: expected, simulated: true });
    }
    expect(expected.map((model) => model.id)).toEqual([
      'sim-blocked',
      'sim-down',
      'sim-fail-auth',
      'sim-fail-invalid',
      'sim-fail-model',
      'sim-fail-permission',
      'sim-fail-quota',
      'sim-flaky',
      'sim-rate-limited',
      'sim-standard',
      'sim-structured',
      'sim-timeout',
    ]);

    // Two models that answer, one without and one with structured output, then one model per
    // rehearsed failure, which states nothing about structured output.
    const byId = Object.fromEntries(AI_SIMULATION_MODELS.map((model) => [model.id, model]));
    expect(byId['sim-standard']).toEqual({
      id: 'sim-standard',
      displayName: 'Simulated model',
      inputTokenLimit: null,
      outputTokenLimit: null,
      structuredOutput: false,
      createdAt: null,
    });
    expect(byId['sim-structured'].structuredOutput).toBe(true);
    for (const prefix of Object.values(AI_SIMULATION_PREFIXES)) {
      expect(byId[prefix], prefix).toMatchObject({ id: prefix, structuredOutput: null });
      expect(byId[prefix].displayName).toMatch(/^Simulated/);
    }
    expect(AI_SIMULATION_MODELS).toHaveLength(2 + Object.keys(AI_SIMULATION_PREFIXES).length);

    // The list is fixed: callers get copies, and the original cannot be changed.
    expect(Object.isFrozen(AI_SIMULATION_MODELS)).toBe(true);
    expect(AI_SIMULATION_MODELS.every(Object.isFrozen)).toBe(true);
    const { models } = await aiListModels({ provider: 'OPENAI' });
    models[0].id = 'changed';
    expect((await aiListModels({ provider: 'OPENAI' })).models[0].id).toBe('sim-blocked');
    expect(requests).toEqual([]);
  });

  it('only the simulated adapter is used in SIMULATED mode and none in DISABLED mode', async () => {
    const real = { ANTHROPIC: anthropicAdapter, OPENAI: openaiAdapter, GEMINI: geminiAdapter };
    for (const provider of AI_PROVIDER_LIST) {
      expect(aiAdapterFor('SIMULATED', provider)).toBe(simulatedAdapter);
      expect(aiAdapterFor('DISABLED', provider)).toBeNull();
      expect(aiAdapterFor('LIVE', provider)).toBe(real[provider]);
      // The mode is one of the three values, exactly: nothing else gets an adapter.
      for (const mode of [undefined, null, '', 'simulated', 'live', 'Live', 'ON', true]) {
        expect(aiAdapterFor(mode, provider), String(mode)).toBeNull();
      }
    }
    for (const provider of ['META', 'anthropic', '', undefined, 'constructor', '__proto__']) {
      expect(aiAdapterFor('LIVE', provider), String(provider)).toBeNull();
    }

    expect(simulatedAdapter).toMatchObject({ provider: null, name: 'simulated', simulated: true });
    expect(Object.entries(real).map(([provider, adapter]) => [provider, adapter.name])).toEqual([
      ['ANTHROPIC', 'anthropic'],
      ['OPENAI', 'openai'],
      ['GEMINI', 'gemini'],
    ]);
    // One interface for all four.
    for (const adapter of [simulatedAdapter, ...Object.values(real)]) {
      expect(Object.isFrozen(adapter), adapter.name).toBe(true);
      expect(Object.isFrozen(adapter.capabilities), adapter.name).toBe(true);
      // Only the simulated, the Gemini and the OpenAI adapters create images.
      const createsImages =
        adapter === simulatedAdapter || ['GEMINI', 'OPENAI'].includes(adapter.provider);
      expect(Object.keys(adapter).sort(), adapter.name).toEqual([
        'capabilities',
        'generate',
        ...(createsImages ? ['generateImage'] : []),
        'listModels',
        'name',
        'provider',
        'simulated',
      ]);
      if (adapter !== simulatedAdapter) {
        expect(adapter).toMatchObject({ simulated: false });
        expect(real[adapter.provider]).toBe(adapter);
      }
    }
    expect(anthropicAdapter.capabilities).toEqual({
      systemPrompt: true,
      structuredOutput: true,
      modelMetadata: 'FULL',
    });
    expect(openaiAdapter.capabilities).toEqual({
      systemPrompt: true,
      structuredOutput: true,
      modelMetadata: 'NONE',
    });
    expect(geminiAdapter.capabilities).toEqual({
      systemPrompt: true,
      structuredOutput: true,
      modelMetadata: 'PARTIAL',
    });
    expect(simulatedAdapter.capabilities).toEqual({
      systemPrompt: true,
      structuredOutput: true,
      modelMetadata: 'PARTIAL',
    });

    // With AI disabled there is no adapter, so a call fails before anything else happens: no
    // request, no simulated answer, and not a provider error either.
    const requests = forbidHttp();
    let simulatedCalls = 0;
    setSimulatedAiBehaviourForTests(() => {
      simulatedCalls += 1;
    });
    setAiSettingsForTests({ mode: 'DISABLED' });
    for (const call of [
      () => simulate('ANTHROPIC', { apiKey: AI_TEST_KEYS.ANTHROPIC }),
      () => aiListModels({ provider: 'ANTHROPIC', apiKey: AI_TEST_KEYS.ANTHROPIC }),
    ]) {
      const err = await caught(call());
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(AiProviderError);
      expect(err.message).toBe('No AI adapter is available: AI is off or the provider is unknown');
    }
    // An unknown provider gets no adapter either, not even the simulated one.
    for (const mode of ['SIMULATED', 'LIVE']) {
      setAiSettingsForTests({ mode });
      for (const provider of ['META', 'anthropic', undefined, 'constructor']) {
        await expect(simulate(provider)).rejects.toThrow('No AI adapter is available');
        await expect(aiListModels({ provider })).rejects.toThrow('No AI adapter is available');
      }
    }
    expect(simulatedCalls).toBe(0);
    expect(requests).toEqual([]);
  });

  it('aiGenerate and aiListModels take the mode from the server settings, not from the caller', async () => {
    const fake = new FakeAi().install();
    const seen = [];
    setSimulatedAiBehaviourForTests((request) => {
      seen.push(request);
    });
    const live = (provider, extra = {}) => ({
      provider,
      apiKey: AI_TEST_KEYS[provider],
      model: 'test-model-a',
      prompt: PROMPT,
      maxOutputTokens: 64,
      ...extra,
    });

    // A simulating server simulates, whatever mode a caller names and whatever key it has.
    for (const mode of ['LIVE', 'DISABLED', undefined]) {
      for (const provider of AI_PROVIDER_LIST) {
        const answer = await aiGenerate(live(provider, { mode }));
        expect(answer, `${mode} ${provider}`).toMatchObject({ simulated: true, attempts: 1 });
        expect(answer.result.text).toContain('No AI provider was contacted.');
        const listed = await aiListModels({ mode, provider, apiKey: AI_TEST_KEYS[provider] });
        expect(listed.simulated).toBe(true);
        expect(listed.models.map((model) => model.id)).toContain('sim-standard');
      }
    }
    expect(seen).toHaveLength(9);
    expect(seen.every((request) => request.apiKey === undefined)).toBe(true);
    expect(fake.calls).toHaveLength(0);

    // A disabled server calls nobody, although the caller asks for LIVE or for a simulation.
    setAiSettingsForTests({ mode: 'DISABLED' });
    for (const mode of ['LIVE', 'SIMULATED']) {
      await expect(aiGenerate(live('OPENAI', { mode }))).rejects.toThrow(
        'No AI adapter is available',
      );
      await expect(
        aiListModels({ mode, provider: 'OPENAI', apiKey: AI_TEST_KEYS.OPENAI }),
      ).rejects.toThrow('No AI adapter is available');
    }
    expect(seen).toHaveLength(9);
    expect(fake.calls).toHaveLength(0);

    // A live server calls the provider, although the caller asks for a simulation.
    setAiSettingsForTests({ mode: 'LIVE' });
    const real = await aiGenerate(live('OPENAI', { mode: 'SIMULATED' }));
    expect(real).toMatchObject({ simulated: false, result: { text: 'OK' } });
    const listed = await aiListModels({
      mode: 'SIMULATED',
      provider: 'OPENAI',
      apiKey: AI_TEST_KEYS.OPENAI,
    });
    expect(listed).toMatchObject({ simulated: false });
    expect(listed.models.map((model) => model.id)).toEqual(['test-model-a', 'test-model-b']);
    expect(fake.calls).toHaveLength(2);
    expect(seen).toHaveLength(9);
    // A call without a timeout of its own gets the server's.
    expect(aiSettings().requestTimeoutMs).toBe(60_000);
  });
});
