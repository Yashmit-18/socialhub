import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_ERROR_KINDS, AI_PROVIDER_LIST } from '@socialhub/shared';
import { AiProviderError } from '../src/integrations/ai/aiError.js';
import { anthropicAdapter } from '../src/integrations/ai/anthropic.js';
import {
  AI_AUTH_HEADERS,
  AI_HOSTS,
  AI_MAX_RESPONSE_BYTES,
  AI_MAX_RETRIES,
  AI_TIMEOUT_MAX_RETRIES,
  aiAuthHeader,
  aiHttp,
  retryAfterMs,
  setAiTransportForTests,
  withAiRetries,
} from '../src/integrations/ai/http.js';
import { aiGenerate, aiListModels } from '../src/integrations/ai/index.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { AI_TEST_KEYS, FakeAi } from './fakeAi.js';

/**
 * The one HTTP exchange every AI adapter goes through (integrations/ai/http.js), and the
 * retry rule around it. The provider is a stand-in (a function, or test/fakeAi.js): these
 * tests prove when a request may be sent, where it may go, where the key may be, and when a
 * call is repeated. They do NOT prove that a provider accepts the requests; nothing here has
 * met a real API.
 */

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const K = AI_ERROR_KINDS;
const KEY = AI_TEST_KEYS.ANTHROPIC;
const anthropicHeaders = () => aiAuthHeader('ANTHROPIC', KEY);
const askAnthropic = (extra = {}) =>
  aiHttp({ provider: 'ANTHROPIC', path: '/v1/models', headers: anthropicHeaders(), ...extra });

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/** Installs a transport that records every request and answers with `answer(url, init)`. */
function record(answer = () => json(200, { ok: true })) {
  const requests = [];
  setAiTransportForTests((url, init) => {
    requests.push({ url, init });
    return answer(url, init);
  });
  return requests;
}

const caught = (promise) =>
  promise.then(
    () => {
      throw new Error('Expected the call to fail');
    },
    (err) => err,
  );

/** What a generation needs besides the provider; the fake answers with the text OK. */
const generation = (provider, extra = {}) => ({
  provider,
  apiKey: AI_TEST_KEYS[provider],
  model: 'test-model-a',
  prompt: 'Reply with the single word OK.',
  maxOutputTokens: 256,
  ...extra,
});

/** An attempt that always fails with the given kind, and the calls it got. */
const failing = (kind, extra = {}) => {
  const calls = [];
  const attempt = async (n, signal) => {
    calls.push({ n, signal });
    throw new AiProviderError({ kind, provider: 'OPENAI', ...extra });
  };
  return { calls, attempt };
};

beforeEach(() => {
  // The server's AI mode is DISABLED in tests, and nothing is sent unless it is LIVE.
  setAiSettingsForTests({ mode: 'LIVE' });
});

afterEach(() => {
  setAiTransportForTests();
  setAiSettingsForTests();
});

describe('one exchange with a provider', () => {
  it('refuses to contact a provider in DISABLED and in SIMULATED mode, even with a transport installed and a key given', async () => {
    const requests = [];
    const recording = (url, init) => {
      requests.push({ url, init });
      return json(200, { ok: true });
    };
    const fake = new FakeAi();
    const refusal = {
      message: 'AI provider calls are only made when AI_MODE is live',
      code: 'AI_NOT_LIVE',
    };

    for (const mode of ['DISABLED', 'SIMULATED', undefined]) {
      // `undefined` puts the test default back, which is DISABLED.
      setAiSettingsForTests(mode ? { mode } : undefined);
      setAiTransportForTests(recording);
      for (const provider of AI_PROVIDER_LIST) {
        const err = await caught(
          aiHttp({
            provider,
            path: '/v1/models',
            headers: aiAuthHeader(provider, AI_TEST_KEYS[provider]),
          }),
        );
        expect(err, `${mode} ${provider}`).toMatchObject(refusal);
        // A plain error: it is not a provider's failure, so it is never retried or recorded.
        expect(err).not.toBeInstanceOf(AiProviderError);
        expect(err.constructor).toBe(Error);
      }
      // The check comes before everything else, so nothing about the call matters.
      expect(await caught(aiHttp({ provider: 'NOBODY', path: 'not a path' }))).toMatchObject(
        refusal,
      );
      expect(await caught(aiHttp())).toMatchObject(refusal);

      // An adapter cannot get round it, with a fake provider installed or without.
      for (const install of [() => setAiTransportForTests(recording), () => fake.install()]) {
        install();
        const apiKey = AI_TEST_KEYS.ANTHROPIC;
        expect(await caught(anthropicAdapter.listModels({ apiKey }))).toMatchObject(refusal);
        expect(
          await caught(
            anthropicAdapter.generate({
              apiKey,
              model: 'test-model-a',
              prompt: 'Hello',
              maxOutputTokens: 64,
            }),
          ),
        ).toMatchObject(refusal);
      }
      // Nor is it tried again.
      let tries = 0;
      const once = await caught(
        withAiRetries(
          async () => {
            tries += 1;
            return askAnthropic();
          },
          { timeoutMs: 5000, maxRetries: 2 },
        ),
      );
      expect(once).toMatchObject(refusal);
      expect(once).not.toHaveProperty('attempts');
      expect(tries).toBe(1);
    }

    expect(requests).toHaveLength(0);
    expect(fake.calls).toHaveLength(0);
    expect(globalThis.__blockedAiRequests).toEqual([]);

    // In LIVE mode the same call is sent.
    setAiSettingsForTests({ mode: 'LIVE' });
    setAiTransportForTests(recording);
    expect(await askAnthropic()).toMatchObject({ status: 200, ok: true });
    expect(requests).toHaveLength(1);
  });

  it("sends requests only to the provider's own host and never follows redirects", async () => {
    for (const provider of AI_PROVIDER_LIST) {
      const requests = record();
      const res = await aiHttp({
        provider,
        path: '/v1/models',
        query: { limit: 5, skipped: undefined, also: null },
        headers: aiAuthHeader(provider, AI_TEST_KEYS[provider]),
      });
      expect(res).toMatchObject({ status: 200, ok: true, body: { ok: true } });
      expect(requests).toHaveLength(1);
      const url = new URL(requests[0].url);
      expect(url.origin, provider).toBe(AI_HOSTS[provider]);
      expect(url.pathname + url.search).toBe('/v1/models?limit=5');
      // A redirect is an error for `fetch`, so it can never be followed to another host.
      expect(requests[0].init.redirect).toBe('error');
      expect(requests[0].init.method).toBe('GET');
      expect(requests[0].init.signal).toBeInstanceOf(AbortSignal);
      expect(requests[0].init).not.toHaveProperty('body');
    }
    expect(AI_HOSTS).toEqual({
      ANTHROPIC: 'https://api.anthropic.com',
      OPENAI: 'https://api.openai.com',
      GEMINI: 'https://generativelanguage.googleapis.com',
    });
    expect(Object.isFrozen(AI_HOSTS)).toBe(true);

    // A provider that answers with a redirect is not followed: the answer comes back as it
    // is, one request was made, and an adapter reports it as an answer nobody expects.
    const redirected = record(
      () =>
        new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }),
    );
    expect(
      await aiHttp({
        provider: 'OPENAI',
        path: '/v1/models',
        headers: aiAuthHeader('OPENAI', KEY),
      }),
    ).toMatchObject({ status: 302, ok: false, body: null });
    expect(redirected).toHaveLength(1);
    for (const provider of AI_PROVIDER_LIST) {
      redirected.length = 0;
      const err = await caught(aiListModels({ provider, apiKey: AI_TEST_KEYS[provider] }));
      expect(err).toMatchObject({
        kind: K.UNKNOWN,
        httpStatus: 302,
        retryable: false,
        attempts: 1,
      });
      expect(redirected.map((request) => new URL(request.url).origin)).toEqual([
        AI_HOSTS[provider],
      ]);
    }

    // Whatever the adapters ask the fake provider, each request went to its provider's host.
    const fake = new FakeAi({ pageSize: 1 }).install();
    for (const provider of AI_PROVIDER_LIST) {
      await aiListModels({ provider, apiKey: AI_TEST_KEYS[provider] });
      await aiGenerate(generation(provider));
    }
    expect(fake.calls.length).toBeGreaterThanOrEqual(8);
    for (const call of fake.calls) {
      expect(`https://${call.host}`).toBe(AI_HOSTS[call.provider]);
      expect(call.redirect).toBe('error');
    }
  });

  it("refuses a path that is not a plain absolute path or that leaves the provider's host", async () => {
    const requests = record();
    for (const badPath of [
      '//evil.example/v1/models',
      '@evil.example/v1/models',
      '.evil.example/v1/models',
      ':443@evil.example/',
      'https://evil.example/v1/models',
      '/\\evil.example/v1/models',
      '/v1//models',
      '/v1/../../admin',
      '/v1/./models',
      '/..',
      '/v1/models?key=1',
      '/v1/models#x',
      '/v1/mod els',
      '/v1/models%2F..',
      '/v1/modèles',
      'v1/models',
      '',
      undefined,
      null,
      42,
      ['/v1/models'],
    ]) {
      const err = await caught(askAnthropic({ path: badPath }));
      expect(err, String(badPath)).toBeInstanceOf(TypeError);
      expect(err.message).toBe('An AI request path must be a plain absolute path');
    }
    // A provider this app does not know has no host to send to.
    for (const provider of ['META', 'anthropic', 'constructor', '__proto__', '', undefined]) {
      await expect(askAnthropic({ provider }), String(provider)).rejects.toThrow(
        'An AI request needs a known provider',
      );
    }
    for (const method of ['DELETE', 'PUT', 'PATCH', 'get', '']) {
      await expect(askAnthropic({ method }), method).rejects.toThrow(TypeError);
    }
    expect(requests).toHaveLength(0);

    // What a plain path is: fixed parts and a model id, as the adapters write them.
    for (const goodPath of [
      '/v1/models',
      '/v1/messages',
      '/v1beta/models/gemini-3.5-flash-lite:generateContent',
    ]) {
      await askAnthropic({ path: goodPath });
      expect(new URL(requests.at(-1).url).pathname).toBe(goodPath);
      expect(new URL(requests.at(-1).url).origin).toBe(AI_HOSTS.ANTHROPIC);
    }
  });

  it('never puts the key in the URL', async () => {
    const fake = new FakeAi({ pageSize: 1 });
    const urls = [];
    setAiTransportForTests((url, init) => {
      urls.push(url);
      return fake.handle(url, init);
    });
    for (const provider of AI_PROVIDER_LIST) {
      await aiListModels({ provider, apiKey: AI_TEST_KEYS[provider] });
      await aiGenerate(generation(provider, { system: 'Be brief.' }));
    }
    // Model lists with pages and generations, for all three providers.
    expect(urls.length).toBeGreaterThanOrEqual(8);
    for (const url of urls) {
      expect(url).not.toMatch(/SECRET|sk-|AIza|[?&]key=/i);
      expect(decodeURIComponent(url)).not.toMatch(/SECRET|sk-|AIza/);
    }
    // It travelled, in exactly one header per provider, and in no other header or body.
    expect(fake.keysSeen()).toEqual(new Set(Object.values(AI_TEST_KEYS)));
    for (const call of fake.calls) {
      const key = AI_TEST_KEYS[call.provider];
      const header = AI_AUTH_HEADERS[call.provider];
      expect(call.headers[header]).toBe(call.provider === 'OPENAI' ? `Bearer ${key}` : key);
      const rest = { ...call.headers, [header]: '' };
      expect(JSON.stringify([rest, call.query, call.path, call.json ?? null])).not.toContain(key);
    }

    // aiHttp itself refuses a key in the path or in the query, without quoting it, and sends
    // nothing.
    const requests = record();
    for (const [provider, key] of Object.entries(AI_TEST_KEYS)) {
      const headers = aiAuthHeader(provider, key);
      for (const request of [
        { path: `/v1/models/${key}` },
        { path: '/v1/models', query: { key } },
        { path: '/v1/models', query: { after_id: `x${key}y` } },
        { path: '/v1/models', query: { [key]: '1' } },
      ]) {
        const err = await caught(aiHttp({ provider, headers, ...request }));
        expect(err).toBeInstanceOf(TypeError);
        expect(err.message).toBe('An API key must never be part of an AI request URL');
        expect(inspect(err)).not.toContain(key);
      }
    }
    expect(requests).toHaveLength(0);
  });

  it('writes header names in lower case and refuses a header value that cannot be sent, without quoting it', async () => {
    const requests = record();
    await aiHttp({
      provider: 'ANTHROPIC',
      method: 'POST',
      path: '/v1/messages',
      headers: { 'X-Api-Key': KEY, 'Anthropic-Version': '2026-10-21' },
      json: { hello: 'world' },
    });
    // The log redaction matches lower-case names only, so these are the names that are sent.
    expect(requests[0].init.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      'x-api-key': KEY,
      'anthropic-version': '2026-10-21',
    });
    expect(requests[0].init.body).toBe('{"hello":"world"}');
    for (const provider of AI_PROVIDER_LIST) {
      expect(AI_AUTH_HEADERS[provider]).toBe(AI_AUTH_HEADERS[provider].toLowerCase());
      expect(Object.keys(aiAuthHeader(provider, AI_TEST_KEYS[provider]))).toEqual([
        AI_AUTH_HEADERS[provider],
      ]);
    }
    // Without a body there is no body type.
    await askAnthropic();
    expect(requests[1].init.headers).toEqual({ accept: 'application/json', 'x-api-key': KEY });

    // `fetch` would refuse these values too, and its error quotes the value in full. Here the
    // refusal comes first, with one fixed sentence, and nothing is sent.
    requests.length = 0;
    for (const extra of [
      { 'x-extra': 'line\nbreak-SECRET' },
      { 'x-extra': 'café-SECRET' },
      { 'x-extra': 'null\u0000byte-SECRET' },
      { 'x-extra': 12345 },
      { 'x-extra': undefined },
      { 'x-extra': ['SECRET'] },
      { 'bad name-SECRET': 'value' },
      { bad_name: 'value-SECRET' },
      { '': 'value-SECRET' },
    ]) {
      const err = await caught(askAnthropic({ headers: { ...anthropicHeaders(), ...extra } }));
      expect(err, JSON.stringify(extra)).toBeInstanceOf(TypeError);
      expect(err.message).toBe('An AI request header has a name or a value that cannot be sent');
      expect(inspect(err, { depth: 6 })).not.toContain('SECRET');
    }
    expect(requests).toHaveLength(0);
  });

  it('refuses a missing or unsendable key before any request', async () => {
    const requests = record();
    const fake = new FakeAi();
    const refusal = { kind: K.INVALID_REQUEST, preflight: true, retryable: false, attempts: 1 };

    // No request leaves without the provider's key header.
    for (const provider of AI_PROVIDER_LIST) {
      for (const headers of [undefined, {}, { [AI_AUTH_HEADERS[provider]]: '' }, { accept: 'x' }]) {
        const err = await caught(aiHttp({ provider, path: '/v1/models', headers }));
        expect(err).toBeInstanceOf(AiProviderError);
        expect(err).toMatchObject({ ...refusal, provider });
      }
    }
    expect((await caught(aiHttp({ provider: 'GEMINI', path: '/v1beta/models' }))).message).toBe(
      'Google Gemini did not accept the request: the saved API key is missing or cannot be sent',
    );
    // Another provider's key header is not this provider's.
    expect(
      await caught(aiHttp({ provider: 'OPENAI', path: '/v1/models', headers: anthropicHeaders() })),
    ).toMatchObject(refusal);

    // A key that a header cannot carry is refused the same way, and is not quoted.
    for (const unusable of [
      undefined,
      null,
      '',
      12345678,
      'two words-SECRET',
      'line\nbreak-SECRET',
      'tab\tSECRET-0123456789',
      'café-SECRET',
      ['sk-list-SECRET'],
    ]) {
      for (const provider of AI_PROVIDER_LIST) {
        let err;
        try {
          aiAuthHeader(provider, unusable);
        } catch (thrown) {
          err = thrown;
        }
        expect(err, String(unusable)).toBeInstanceOf(AiProviderError);
        expect(err).toMatchObject({ ...refusal, provider });
        expect(err.cause).toBeUndefined();
        expect(inspect(err, { depth: 6 })).not.toContain('SECRET');
      }
    }
    expect(() => aiAuthHeader('NOBODY', KEY)).toThrow(TypeError);

    // The same through the adapters and through the registry: refused, never sent.
    fake.install();
    for (const provider of AI_PROVIDER_LIST) {
      for (const apiKey of [undefined, 'two words 0123456789']) {
        expect(await caught(aiGenerate(generation(provider, { apiKey })))).toMatchObject({
          ...refusal,
          provider,
        });
        expect(await caught(aiListModels({ provider, apiKey }))).toMatchObject({
          ...refusal,
          provider,
        });
      }
    }
    expect(fake.calls).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  it('turns a network failure into TRANSIENT and an aborted request into TIMEOUT', async () => {
    const outage = new TypeError('fetch failed', {
      cause: new Error('getaddrinfo ENOTFOUND api.anthropic.com'),
    });
    record(() => Promise.reject(outage));
    const unreachable = await caught(askAnthropic());
    expect(unreachable).toBeInstanceOf(AiProviderError);
    expect(unreachable).toMatchObject({
      kind: K.TRANSIENT,
      provider: 'ANTHROPIC',
      retryable: true,
      preflight: false,
      httpStatus: undefined,
      message: 'Anthropic could not be reached or had a temporary problem.',
    });
    // The error `fetch` threw is kept as the cause, for whoever reads the log.
    expect(unreachable.cause).toBe(outage);
    // A transport that throws instead of rejecting is the same failure.
    record(() => {
      throw new Error('socket hang up');
    });
    expect(await caught(askAnthropic())).toMatchObject({ kind: K.TRANSIENT });

    // A transport that never answers and does not watch the signal: the deadline still holds.
    const hanging = record(() => new Promise(() => {}));
    const started = performance.now();
    const late = await caught(
      aiHttp({
        provider: 'OPENAI',
        path: '/v1/models',
        headers: aiAuthHeader('OPENAI', KEY),
        signal: AbortSignal.timeout(40),
      }),
    );
    expect(performance.now() - started).toBeLessThan(2000);
    expect(late).toMatchObject({
      kind: K.TIMEOUT,
      retryable: true,
      message: 'OpenAI did not answer in time.',
    });
    expect(late.cause.name).toBe('TimeoutError');
    expect(hanging).toHaveLength(1);

    // What `fetch` itself throws when its signal fires.
    record(() => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')));
    expect(
      await caught(
        aiHttp({
          provider: 'GEMINI',
          path: '/v1beta/models',
          headers: aiAuthHeader('GEMINI', KEY),
        }),
      ),
    ).toMatchObject({ kind: K.TIMEOUT, message: 'Google Gemini did not answer in time.' });

    // A deadline that has already passed: nothing is sent at all.
    const unsent = record();
    const expired = AbortSignal.abort(new DOMException('Too late', 'TimeoutError'));
    expect(await caught(askAnthropic({ signal: expired }))).toMatchObject({ kind: K.TIMEOUT });
    expect(unsent).toHaveLength(0);

    // An answer that stops arriving half way is a timeout as well.
    record(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"data":'));
            },
          }),
          { status: 200 },
        ),
    );
    expect(await caught(askAnthropic({ signal: AbortSignal.timeout(40) }))).toMatchObject({
      kind: K.TIMEOUT,
    });
  });

  it('keeps no cause that quotes the key', async () => {
    // What Node's `fetch` says about a header value it cannot send: it quotes the value.
    for (const failure of [
      new TypeError(`Headers.append: "${KEY}" is an invalid header value.`),
      new TypeError('fetch failed', { cause: new Error(`connect ECONNRESET with ${KEY}`) }),
      new TypeError('fetch failed', {
        cause: new Error('socket closed', { cause: new Error(`deep down: ${KEY}`) }),
      }),
      `a string that holds ${KEY}`,
    ]) {
      record(() => Promise.reject(failure));
      const err = await caught(askAnthropic());
      expect(err).toMatchObject({ kind: K.TRANSIENT, provider: 'ANTHROPIC' });
      expect(err.cause).toBeUndefined();
      expect(Object.hasOwn(err, 'cause')).toBe(false);
      expect(inspect(err, { depth: 8, showHidden: true })).not.toContain(KEY);
      expect(`${err.stack}\n${JSON.stringify(err)}\n${JSON.stringify(err.toLog())}`).not.toContain(
        KEY,
      );
    }
    // The same for OpenAI, whose header holds the key behind "Bearer ".
    record(() => Promise.reject(new Error(`bad value Bearer ${AI_TEST_KEYS.OPENAI}`)));
    const openai = await caught(
      aiHttp({
        provider: 'OPENAI',
        path: '/v1/models',
        headers: aiAuthHeader('OPENAI', AI_TEST_KEYS.OPENAI),
      }),
    );
    expect(openai.cause).toBeUndefined();
    expect(inspect(openai, { depth: 8 })).not.toContain('SECRET');

    // A cause that says nothing about the key stays.
    const harmless = new TypeError('fetch failed', { cause: new Error('read ECONNRESET') });
    record(() => Promise.reject(harmless));
    expect((await caught(askAnthropic())).cause).toBe(harmless);
  });

  it('treats an oversized or non-JSON success body as UNKNOWN', async () => {
    for (const body of [
      '<html>Bad gateway</html>',
      'OK',
      '',
      '"only a string"',
      '42',
      'null',
      'true',
    ]) {
      record(() => new Response(body, { status: 200 }));
      const err = await caught(askAnthropic());
      expect(err, body).toMatchObject({
        kind: K.UNKNOWN,
        httpStatus: 200,
        retryable: false,
        message: 'Anthropic returned an unexpected answer: the answer could not be read',
      });
    }
    // Nothing of an unreadable body is repeated: the two reasons are fixed sentences.
    record(() => new Response(`not json, but it quotes ${KEY}`, { status: 201 }));
    expect(inspect(await caught(askAnthropic()), { depth: 6 })).not.toContain(KEY);

    // Too large by its own announcement: not read at all.
    record(
      () =>
        new Response('{}', {
          status: 200,
          headers: { 'content-length': String(AI_MAX_RESPONSE_BYTES + 1) },
        }),
    );
    expect(await caught(askAnthropic())).toMatchObject({
      kind: K.UNKNOWN,
      httpStatus: 200,
      message:
        'Anthropic returned an unexpected answer: the answer was larger than this server accepts',
    });

    // Too large without saying so: reading stops soon after the limit, long before the end.
    let chunksRead = 0;
    const megabyte = new Uint8Array(1024 * 1024).fill(0x20);
    record(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              chunksRead += 1;
              if (chunksRead > 64) controller.close();
              else controller.enqueue(megabyte);
            },
          }),
          { status: 200 },
        ),
    );
    expect(await caught(askAnthropic())).toMatchObject({ kind: K.UNKNOWN, httpStatus: 200 });
    expect(chunksRead).toBeLessThan(10);
    expect(AI_MAX_RESPONSE_BYTES).toBe(4 * 1024 * 1024);

    // A body of exactly the limit is still read.
    const padded = `{"data":"${'x'.repeat(AI_MAX_RESPONSE_BYTES - 11)}"}`;
    expect(Buffer.byteLength(padded)).toBe(AI_MAX_RESPONSE_BYTES);
    record(() => new Response(padded, { status: 200 }));
    expect((await askAnthropic()).body.data).toHaveLength(AI_MAX_RESPONSE_BYTES - 11);

    // An HTTP error is never thrown from here, readable or not: the adapter classifies it.
    record(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    expect(await askAnthropic()).toMatchObject({ status: 502, ok: false, body: null });
    record(() => json(429, { error: { type: 'rate_limit_error' } }, { 'retry-after': '3' }));
    const limited = await askAnthropic();
    expect(limited).toMatchObject({
      status: 429,
      ok: false,
      body: { error: { type: 'rate_limit_error' } },
    });
    expect(limited.headers.get('retry-after')).toBe('3');
    // Nothing that carries the key comes back with the answer.
    expect(Object.keys(limited).sort()).toEqual(['body', 'headers', 'ok', 'status']);
    expect(inspect(limited, { depth: 6 })).not.toContain(KEY);
  });

  it('reads Retry-After in seconds and as a date, capped at five minutes', async () => {
    const wait = (value) =>
      retryAfterMs(new Headers(value === undefined ? {} : { 'retry-after': value }));
    expect(wait('17')).toBe(17_000);
    expect(wait('0')).toBe(0);
    expect(wait(' 2 ')).toBe(2000);
    expect(wait('1.5')).toBe(1500);
    expect(wait('300')).toBe(300_000);
    expect(wait('301')).toBe(300_000);
    expect(wait('86400')).toBe(300_000);

    // An HTTP date has whole seconds, so up to a second is lost when it is written.
    const inTenSeconds = wait(new Date(Date.now() + 10_000).toUTCString());
    expect(inTenSeconds).toBeGreaterThan(8000);
    expect(inTenSeconds).toBeLessThanOrEqual(10_000);
    expect(wait(new Date(Date.now() + 3_600_000).toUTCString())).toBe(300_000);
    expect(wait(new Date(Date.now() - 60_000).toUTCString())).toBe(0);
    expect(wait('Mon, 30 Nov 2060 10:15:30 GMT')).toBe(300_000);

    for (const unreadable of [
      undefined,
      '',
      'soon',
      '-5',
      '5 seconds',
      '2026-11-30',
      '1e3',
      'Infinity',
    ]) {
      expect(wait(unreadable), String(unreadable)).toBeUndefined();
    }
    expect(retryAfterMs(undefined)).toBeUndefined();
    expect(retryAfterMs(null)).toBeUndefined();
    expect(retryAfterMs({})).toBeUndefined();

    // Each provider's answer is read the same way, and the wait reaches the caller when it is
    // too long to sit out inside the call.
    for (const provider of AI_PROVIDER_LIST) {
      const fake = new FakeAi().install();
      fake.failWith(provider, K.RATE_LIMITED, { retryAfter: 120 });
      const err = await caught(aiGenerate(generation(provider, { timeoutMs: 5000 })));
      expect(err, provider).toMatchObject({
        kind: K.RATE_LIMITED,
        retryAfterMs: 120_000,
        attempts: 1,
      });
      expect(fake.generateCalls(provider)).toHaveLength(1);
    }
  });
});

describe('retries', () => {
  it('retries a retryable error at most twice and reports the attempts', async () => {
    expect(AI_MAX_RETRIES).toBe(2);
    for (const kind of [K.RATE_LIMITED, K.OVERLOADED, K.TRANSIENT]) {
      const { calls, attempt } = failing(kind);
      const err = await caught(withAiRetries(attempt, { timeoutMs: 5000, maxRetries: 2 }));
      expect(err, kind).toMatchObject({ kind, attempts: 3 });
      expect(calls.map((call) => call.n)).toEqual([1, 2, 3]);
      expect(calls.every((call) => call.signal instanceof AbortSignal)).toBe(true);
    }

    // Fewer when asked, never more: two retries is the ceiling whatever a caller passes.
    for (const [maxRetries, tries] of [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 3],
      [50, 3],
      [Infinity, 3],
      [-1, 1],
      [Number.NaN, 1],
      ['many', 1],
      [null, 1],
    ]) {
      const { calls, attempt } = failing(K.TRANSIENT);
      const err = await caught(withAiRetries(attempt, { timeoutMs: 5000, maxRetries }));
      expect(err.attempts, String(maxRetries)).toBe(tries);
      expect(calls).toHaveLength(tries);
    }
    const byDefault = failing(K.OVERLOADED);
    await caught(withAiRetries(byDefault.attempt, { timeoutMs: 5000 }));
    expect(byDefault.calls).toHaveLength(3);

    // It stops as soon as an attempt succeeds, and says how many it took.
    let tries = 0;
    const recovered = await withAiRetries(
      async (n) => {
        tries += 1;
        if (n < 2) throw new AiProviderError({ kind: K.TRANSIENT, provider: 'GEMINI' });
        return 'answer';
      },
      { timeoutMs: 5000, maxRetries: 2 },
    );
    expect(recovered).toEqual({ value: 'answer', attempts: 2 });
    expect(tries).toBe(2);

    // Only an AiProviderError that says it is retryable is repeated. Anything else is thrown
    // on at once, as it is.
    let bugs = 0;
    const bug = new TypeError('a bug');
    const thrown = await caught(
      withAiRetries(
        async () => {
          bugs += 1;
          throw bug;
        },
        { timeoutMs: 5000 },
      ),
    );
    expect(thrown).toBe(bug);
    expect(thrown).not.toHaveProperty('attempts');
    expect(bugs).toBe(1);
    const vetoed = failing(K.TRANSIENT, { retryable: false });
    expect(await caught(withAiRetries(vetoed.attempt, { timeoutMs: 5000 }))).toMatchObject({
      attempts: 1,
    });
    expect(vetoed.calls).toHaveLength(1);
    for (const timeoutMs of [undefined, 0, -1, Number.NaN, Infinity, '5000']) {
      await expect(withAiRetries(async () => 'x', { timeoutMs })).rejects.toThrow(TypeError);
    }

    // The same rule through the registry, for every provider: a generation is tried three
    // times at most, the model list twice.
    for (const provider of AI_PROVIDER_LIST) {
      const fake = new FakeAi().install();
      fake.failWith(provider, K.OVERLOADED, { times: 2 });
      const { result, attempts, simulated } = await aiGenerate(generation(provider));
      expect({ text: result.text, attempts, simulated }, provider).toEqual({
        text: 'OK',
        attempts: 3,
        simulated: false,
      });
      expect(fake.generateCalls(provider)).toHaveLength(3);

      fake.failWith(provider, K.TRANSIENT);
      const down = await caught(aiGenerate(generation(provider)));
      expect(down).toMatchObject({ kind: K.TRANSIENT, attempts: 3, provider });
      expect(fake.generateCalls(provider)).toHaveLength(6);

      fake.failWith(provider, K.OVERLOADED, { on: 'models' });
      const noList = await caught(aiListModels({ provider, apiKey: AI_TEST_KEYS[provider] }));
      expect(noList).toMatchObject({ kind: K.OVERLOADED, attempts: 2 });
      expect(fake.modelCalls(provider)).toHaveLength(2);
    }
  });

  it('retries a timeout once at most', async () => {
    expect(AI_TIMEOUT_MAX_RETRIES).toBe(1);
    // Nobody can tell whether a request that timed out was carried out and charged, so it is
    // asked once more and no further, whatever the caller allows.
    for (const [maxRetries, tries] of [
      [2, 2],
      [1, 2],
      [0, 1],
      [50, 2],
    ]) {
      const { calls, attempt } = failing(K.TIMEOUT);
      const err = await caught(withAiRetries(attempt, { timeoutMs: 5000, maxRetries }));
      expect(err, String(maxRetries)).toMatchObject({ kind: K.TIMEOUT, attempts: tries });
      expect(calls).toHaveLength(tries);
    }
    // A timeout on the second attempt is not followed by a third one either.
    const kinds = [K.TRANSIENT, K.TIMEOUT, K.TRANSIENT];
    let tries = 0;
    const mixed = await caught(
      withAiRetries(
        async (n) => {
          tries += 1;
          throw new AiProviderError({ kind: kinds[n - 1], provider: 'OPENAI' });
        },
        { timeoutMs: 5000, maxRetries: 2 },
      ),
    );
    expect(mixed).toMatchObject({ kind: K.TIMEOUT, attempts: 2 });
    expect(tries).toBe(2);
    // Other failures after a timeout still have their own two retries.
    const later = [K.TIMEOUT, K.OVERLOADED, K.OVERLOADED];
    tries = 0;
    const overloaded = await caught(
      withAiRetries(
        async (n) => {
          tries += 1;
          throw new AiProviderError({ kind: later[n - 1], provider: 'OPENAI' });
        },
        { timeoutMs: 5000, maxRetries: 2 },
      ),
    );
    expect(overloaded).toMatchObject({ kind: K.OVERLOADED, attempts: 3 });
    expect(tries).toBe(3);

    // A provider's own "timed out" answer (a 504) is retried once, for every provider.
    for (const provider of AI_PROVIDER_LIST) {
      const fake = new FakeAi().install();
      fake.failWith(provider, K.TIMEOUT);
      const err = await caught(aiGenerate(generation(provider)));
      expect(err, provider).toMatchObject({
        kind: K.TIMEOUT,
        httpStatus: 504,
        attempts: 2,
        provider,
      });
      expect(fake.generateCalls(provider)).toHaveLength(2);

      // And one retry is enough when the second attempt is answered.
      const again = new FakeAi().install();
      again.failWith(provider, K.TIMEOUT, { times: 1 });
      expect(await aiGenerate(generation(provider))).toMatchObject({
        attempts: 2,
        result: { text: 'OK' },
      });
      expect(again.generateCalls(provider)).toHaveLength(2);
    }
  });

  it('does not retry AUTH, PERMISSION, QUOTA_EXHAUSTED, INVALID_REQUEST, MODEL_NOT_FOUND or CONTENT_BLOCKED', async () => {
    const FINAL = [
      K.AUTH,
      K.PERMISSION,
      K.QUOTA_EXHAUSTED,
      K.INVALID_REQUEST,
      K.MODEL_NOT_FOUND,
      K.CONTENT_BLOCKED,
      K.UNKNOWN,
    ];
    for (const kind of FINAL) {
      const { calls, attempt } = failing(kind, { retryAfterMs: 0 });
      const err = await caught(withAiRetries(attempt, { timeoutMs: 5000, maxRetries: 2 }));
      expect(err, kind).toMatchObject({ kind, retryable: false, attempts: 1 });
      expect(calls).toHaveLength(1);
    }

    // And as each provider reports them: one request, whatever the status code is. A used-up
    // quota is an HTTP 429 at Anthropic and OpenAI, like the rate limit that is retried.
    for (const provider of AI_PROVIDER_LIST) {
      for (const kind of FINAL) {
        const fake = new FakeAi().install();
        fake.failWith(provider, kind);
        const err = await caught(aiGenerate(generation(provider)));
        expect(err, `${provider} ${kind}`).toMatchObject({
          kind,
          provider,
          attempts: 1,
          retryable: false,
        });
        expect(fake.generateCalls(provider)).toHaveLength(1);
      }
    }
  });

  it('waits for Retry-After, and gives up when the wait would pass the overall timeout', async () => {
    // It waits as long as the provider asked before it tries again.
    let tries = 0;
    let started = performance.now();
    const waited = await withAiRetries(
      async (n) => {
        tries += 1;
        if (n === 1) {
          throw new AiProviderError({
            kind: K.RATE_LIMITED,
            provider: 'OPENAI',
            retryAfterMs: 150,
          });
        }
        return 'answer';
      },
      { timeoutMs: 5000, maxRetries: 2 },
    );
    expect(waited).toEqual({ value: 'answer', attempts: 2 });
    expect(performance.now() - started).toBeGreaterThanOrEqual(145);
    expect(tries).toBe(2);

    // Without a hint the pause grows from a base that is zero in tests.
    started = performance.now();
    const quick = failing(K.OVERLOADED);
    await caught(withAiRetries(quick.attempt, { timeoutMs: 5000 }));
    expect(performance.now() - started).toBeLessThan(1000);

    // A wait that would leave no time for another attempt is not sat out: the error comes
    // back at once, with the wait the provider asked for.
    for (const [asked, timeoutMs] of [
      [10_000, 5000],
      [300_000, 60_000],
      [4500, 5000],
      [1, 1000],
    ]) {
      const { calls, attempt } = failing(K.RATE_LIMITED, { retryAfterMs: asked });
      started = performance.now();
      const err = await caught(withAiRetries(attempt, { timeoutMs, maxRetries: 2 }));
      expect(performance.now() - started).toBeLessThan(1000);
      expect(err).toMatchObject({ kind: K.RATE_LIMITED, retryAfterMs: asked, attempts: 1 });
      expect(calls).toHaveLength(1);
    }

    // From a provider's header to the decision: zero seconds is retried at once, two minutes
    // is not waited for inside a call that has five seconds.
    const fake = new FakeAi().install();
    fake.failWith('OPENAI', K.RATE_LIMITED, { times: 1, retryAfter: 0 });
    expect((await aiGenerate(generation('OPENAI', { timeoutMs: 5000 }))).attempts).toBe(2);
    fake.failWith('ANTHROPIC', K.OVERLOADED, { retryAfter: 120 });
    started = performance.now();
    const err = await caught(aiGenerate(generation('ANTHROPIC', { timeoutMs: 5000 })));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(err).toMatchObject({ kind: K.OVERLOADED, retryAfterMs: 120_000, attempts: 1 });
    expect(fake.generateCalls('ANTHROPIC')).toHaveLength(1);
  });

  it('stops at the overall timeout across attempts', async () => {
    // The first attempt fails after half a second, the second never gets an answer. The
    // second attempt does not get a timeout of its own (the call would then last 2.5 s): it
    // ends when the one deadline of the whole call is reached, 2 s after the start.
    const fake = new FakeAi().install();
    fake.onGenerate('GEMINI', async (_call, n) => {
      if (n > 1) return new Promise(() => {});
      await new Promise((resolve) => setTimeout(resolve, 500));
      return {
        status: 500,
        json: { error: { code: 500, message: 'Internal', status: 'INTERNAL' } },
      };
    });
    const started = performance.now();
    const err = await caught(aiGenerate(generation('GEMINI', { timeoutMs: 2000 })));
    const elapsed = performance.now() - started;
    expect(err).toMatchObject({
      kind: K.TIMEOUT,
      attempts: 2,
      provider: 'GEMINI',
      message: 'Google Gemini did not answer in time.',
    });
    expect(elapsed).toBeGreaterThanOrEqual(1950);
    expect(elapsed).toBeLessThan(2400);
    // No third attempt: the deadline has passed.
    expect(fake.generateCalls('GEMINI')).toHaveLength(2);

    // What every attempt is handed is a signal that fires at that deadline.
    const signals = [];
    await withAiRetries(
      async (n, signal) => {
        signals.push(signal);
        if (n === 1) throw new AiProviderError({ kind: K.TRANSIENT, provider: 'OPENAI' });
        return 'answer';
      },
      { timeoutMs: 60_000, maxRetries: 2 },
    );
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal instanceof AbortSignal && !signal.aborted)).toBe(true);
  });
});

describe('test seams', () => {
  it('refuses the transport and simulated-behaviour overrides outside the test environment', () => {
    const script = `
      const http = await import('./src/integrations/ai/http.js');
      const simulated = await import('./src/integrations/ai/simulated.js');
      const answers = [];
      for (const attempt of [
        () => http.setAiTransportForTests(() => new Response('{}')),
        () => http.setAiTransportForTests(),
        () => simulated.setSimulatedAiBehaviourForTests(() => {}),
        () => simulated.setSimulatedAiBehaviourForTests(),
      ]) {
        try { attempt(); answers.push('accepted'); } catch (err) { answers.push(err.message); }
      }
      console.log(JSON.stringify(answers));
      process.exit(0);
    `;
    for (const NODE_ENV of ['development', 'production']) {
      const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: apiDir,
        env: { ...process.env, NODE_ENV, LOG_LEVEL: 'silent', AI_MODE: '' },
        encoding: 'utf8',
        timeout: 30_000,
      });
      expect(JSON.parse(out), NODE_ENV).toEqual([
        'AI transport can only be replaced in tests',
        'AI transport can only be replaced in tests',
        'Simulated AI behaviour can only be changed in tests',
        'Simulated AI behaviour can only be changed in tests',
      ]);
    }
  }, 60_000);

  it('a request to a real provider host is blocked by the test setup', async () => {
    const blocked = globalThis.__blockedAiRequests;
    try {
      expect(blocked).toEqual([]);
      await expect(fetch('https://api.anthropic.com/v1/models')).rejects.toThrow(
        'A test tried to reach a real AI provider: GET api.anthropic.com/v1/models',
      );
      await expect(
        fetch(new URL('https://api.openai.com/v1/responses'), { method: 'POST', body: '{}' }),
      ).rejects.toThrow(/real AI provider/);
      // The query string, where a Gemini key could be, is not kept.
      await expect(
        fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${AI_TEST_KEYS.GEMINI}`),
      ).rejects.toThrow(/real AI provider/);
      // OpenAI's regional hosts are covered as well.
      await expect(fetch('https://eu.api.openai.com/v1/models')).rejects.toThrow(
        /real AI provider/,
      );
      expect(blocked).toEqual([
        'GET api.anthropic.com/v1/models',
        'POST api.openai.com/v1/responses',
        'GET generativelanguage.googleapis.com/v1beta/models',
        'GET eu.api.openai.com/v1/models',
      ]);
      expect(JSON.stringify(blocked)).not.toContain('SECRET');
    } finally {
      // Emptied here, or the guard in test/setup.js fails this test, as it must for any other.
      blocked.length = 0;
    }
  });

  it('aiHttp with no transport installed is refused by the test setup', async () => {
    const blocked = globalThis.__blockedAiRequests;
    try {
      // The adapters' own transport is the global `fetch`, looked up when a request is made,
      // so the guard the test setup puts around `fetch` applies to it: without a fake
      // provider a call in LIVE mode gets no further than this computer.
      setAiTransportForTests();
      for (const provider of AI_PROVIDER_LIST) {
        const err = await caught(
          aiHttp({
            provider,
            path: '/v1/models',
            query: { limit: 1 },
            headers: aiAuthHeader(provider, AI_TEST_KEYS[provider]),
          }),
        );
        expect(err, provider).toMatchObject({ kind: K.TRANSIENT, provider });
        expect(err.cause.message).toMatch(/A test tried to reach a real AI provider/);
      }
      expect(blocked).toEqual([
        'GET api.anthropic.com/v1/models',
        'GET api.openai.com/v1/models',
        'GET generativelanguage.googleapis.com/v1/models',
      ]);

      // One entry per attempt: the model list is tried twice, a generation three times.
      blocked.length = 0;
      const list = await caught(aiListModels({ provider: 'GEMINI', apiKey: AI_TEST_KEYS.GEMINI }));
      expect(list).toMatchObject({ kind: K.TRANSIENT, attempts: 2 });
      const generated = await caught(aiGenerate(generation('ANTHROPIC')));
      expect(generated).toMatchObject({ kind: K.TRANSIENT, attempts: 3 });
      expect(blocked).toEqual([
        'GET generativelanguage.googleapis.com/v1beta/models',
        'GET generativelanguage.googleapis.com/v1beta/models',
        'POST api.anthropic.com/v1/messages',
        'POST api.anthropic.com/v1/messages',
        'POST api.anthropic.com/v1/messages',
      ]);
    } finally {
      blocked.length = 0;
    }
  });

  it('no file under apps/api/src/integrations/ai imports node:http, node:https, node:net, node:tls or undici', () => {
    const dir = path.join(apiDir, 'src', 'integrations', 'ai');
    const files = readdirSync(dir).filter((name) => name.endsWith('.js'));
    // The three adapters, what they share, the registry, the simulation, prices and settings.
    expect(files.length).toBeGreaterThanOrEqual(9);
    const NETWORK_MODULES =
      /^(node:)?(http|https|http2|net|tls|dgram|dns|undici|child_process|worker_threads)(\/|$)/;
    const fetchCalls = [];
    for (const name of files) {
      const source = readFileSync(path.join(dir, name), 'utf8');
      const imported = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
      expect(
        imported.filter((specifier) => NETWORK_MODULES.test(specifier)),
        name,
      ).toEqual([]);
      // No other way of loading a module, and no other way of talking to a network.
      expect(source, name).not.toMatch(
        /\brequire\s*\(|\bimport\s*\(|XMLHttpRequest|WebSocket|EventSource/,
      );
      for (const match of source.matchAll(/^.*\bfetch\s*\(.*$/gm)) {
        if (!/^\s*(\/\/|\*)/.test(match[0])) fetchCalls.push(`${name}: ${match[0].trim()}`);
      }
    }
    // The global `fetch`, looked up when a request is made, is the only way out.
    expect(fetchCalls).toEqual([
      'http.js: const defaultTransport = (url, init) => fetch(url, init);',
    ]);
  });
});
