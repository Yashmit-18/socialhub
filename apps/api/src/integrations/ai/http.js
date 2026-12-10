import { AI_ERROR_KINDS, AI_MODES, AI_PROVIDERS, aiModelIdSchema } from '@socialhub/shared';
import { config } from '../../config/env.js';
import { AiProviderError, safeProviderToken } from './aiError.js';
import { aiSettings } from './settings.js';

/**
 * What the three provider adapters share: the hosts, one HTTP exchange, the retry rule and
 * the normalised shapes they answer in.
 *
 * The rules that keep a workspace's key safe live here, in one place, so that no adapter can
 * get them wrong:
 *  - nothing is sent unless the server's AI mode is LIVE, whatever the caller asked for;
 *  - a request goes to the provider's own host and nowhere else, and a redirect is refused;
 *  - the key travels in one request header and is never part of a URL;
 *  - nothing that carries the key (a header, the request options) is returned, logged or
 *    attached to an error.
 * The only way out of this folder is the global `fetch`, looked up when a request is made, so
 * that the test setup's guard around `fetch` always applies.
 */

const K = AI_ERROR_KINDS;

/** The official API host of each provider. Only these hosts are ever contacted. */
export const AI_HOSTS = Object.freeze({
  [AI_PROVIDERS.ANTHROPIC]: 'https://api.anthropic.com',
  [AI_PROVIDERS.OPENAI]: 'https://api.openai.com',
  [AI_PROVIDERS.GEMINI]: 'https://generativelanguage.googleapis.com',
});

/**
 * Retries of one generation after its first attempt, for a rate limit, an overload or a
 * temporary failure. Listing models retries once.
 */
export const AI_MAX_RETRIES = 2;

/**
 * A provider that answered "timed out" is asked once more at most: nobody can tell whether
 * the first attempt was carried out and charged, and every further attempt may be charged too.
 */
export const AI_TIMEOUT_MAX_RETRIES = 1;

/** No answer these APIs give is anywhere near this size; a larger body is not read. */
export const AI_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

/** The one request header each provider reads the key from. */
export const AI_AUTH_HEADERS = Object.freeze({
  [AI_PROVIDERS.ANTHROPIC]: 'x-api-key',
  [AI_PROVIDERS.OPENAI]: 'authorization',
  [AI_PROVIDERS.GEMINI]: 'x-goog-api-key',
});

const BEARER = 'Bearer ';
/** What a saved key may consist of (the same rule as aiApiKeySchema). */
const SENDABLE_KEY = /^[\x21-\x7E]+$/;
const HEADER_NAME = /^[a-z0-9-]+$/;
const HEADER_VALUE = /^[\x20-\x7E]*$/;
/** A path is written by an adapter from fixed parts and a checked model id, never by a person. */
const SAFE_PATH = /^\/[A-Za-z0-9._~:/-]*$/;
const METHODS = Object.freeze(['GET', 'POST']);

const defaultTransport = (url, init) => fetch(url, init);
let transport = defaultTransport;

/**
 * Tests inject a fake provider (test/fakeAi.js); this is refused outside NODE_ENV=test.
 * `fn(url, init)` answers with a Response; pass nothing to put the real `fetch` back.
 */
export function setAiTransportForTests(fn) {
  if (!config.isTest) throw new Error('AI transport can only be replaced in tests');
  transport = fn ?? defaultTransport;
}

/**
 * Network access for AI services that are not one of the three provider adapters (free image
 * creation with Cloudflare Workers AI). Only in LIVE mode, and through the same transport tests
 * replace, so this file stays the only way out.
 */
export function aiFetch(url, init) {
  if (aiSettings().mode !== AI_MODES.LIVE) {
    throw Object.assign(new Error('AI provider calls are only made when AI_MODE is live'), {
      code: 'AI_NOT_LIVE',
    });
  }
  return transport(url, init);
}

/** Refused here, before any request: there is no key that could be sent. */
const unusableKey = (provider) =>
  new AiProviderError({
    kind: K.INVALID_REQUEST,
    provider,
    preflight: true,
    detail: 'the saved API key is missing or cannot be sent',
  });

/**
 * The header that carries a workspace's key to its provider.
 *
 * A key that is missing, or that holds a character an HTTP header cannot carry, is refused
 * here, before any request: `fetch` would refuse such a value too, and its error message
 * quotes the value.
 */
export function aiAuthHeader(provider, apiKey) {
  if (!Object.hasOwn(AI_AUTH_HEADERS, provider ?? '')) {
    throw new TypeError('An AI request needs a known provider');
  }
  if (typeof apiKey !== 'string' || !SENDABLE_KEY.test(apiKey)) throw unusableKey(provider);
  const value = provider === AI_PROVIDERS.OPENAI ? `${BEARER}${apiKey}` : apiKey;
  return { [AI_AUTH_HEADERS[provider]]: value };
}

function requestHeaders(headers, hasBody) {
  const sent = { accept: 'application/json' };
  if (hasBody) sent['content-type'] = 'application/json';
  for (const [name, value] of Object.entries(headers ?? {})) {
    const lower = name.toLowerCase();
    // The value is not quoted in the message: it may be the key.
    if (!HEADER_NAME.test(lower) || typeof value !== 'string' || !HEADER_VALUE.test(value)) {
      throw new TypeError('An AI request header has a name or a value that cannot be sent');
    }
    sent[lower] = value;
  }
  return sent;
}

/** The key values in a set of request headers, to keep them out of everything else. */
function keysIn(headers) {
  return Object.values(AI_AUTH_HEADERS)
    .map((name) => headers[name])
    .filter(Boolean)
    .map((value) => (value.startsWith(BEARER) ? value.slice(BEARER.length) : value));
}

function requestUrl(provider, path, query, keys) {
  const origin = AI_HOSTS[provider];
  const plain =
    typeof path === 'string' &&
    SAFE_PATH.test(path) &&
    !path.includes('//') &&
    !path.split('/').some((part) => part === '.' || part === '..');
  if (!plain) throw new TypeError('An AI request path must be a plain absolute path');

  const url = new URL(origin + path);
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
  }
  if (url.origin !== origin || url.pathname !== path || url.username || url.password) {
    throw new TypeError('An AI request must stay on the provider host');
  }
  const written = [url.pathname, ...[...url.searchParams].flat()];
  if (keys.some((key) => written.some((text) => text.includes(key)))) {
    throw new TypeError('An API key must never be part of an AI request URL');
  }
  return url.href;
}

/**
 * Settles with the promise, or rejects with the signal's reason as soon as it fires. The
 * deadline then holds even if the transport does not watch the signal itself.
 */
function untilAborted(promise, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

const TOO_LARGE = Symbol('response too large');

/** The response body as text, or TOO_LARGE; reading stops once the limit is passed. */
async function readBody(res) {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > AI_MAX_RESPONSE_BYTES) {
    await res.body?.cancel().catch(() => {});
    return TOO_LARGE;
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > AI_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {});
      return TOO_LARGE;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function exchange(url, init) {
  const res = await transport(url, init);
  if (!(res instanceof Response)) throw new TypeError('The AI transport must answer a Response');
  return { res, text: await readBody(res) };
}

/** True when an error, or anything in its chain of causes, quotes one of the keys. */
function quotesKey(err, keys) {
  for (let current = err, depth = 0; current && depth < 5; depth += 1) {
    const text =
      typeof current === 'object'
        ? `${current.message ?? ''}\n${current.stack ?? ''}`
        : String(current);
    if (keys.some((key) => text.includes(key))) return true;
    current = typeof current === 'object' ? current.cause : undefined;
  }
  return false;
}

/**
 * One HTTP exchange with a provider. It never throws on an HTTP status:
 *
 *   → { status, ok, headers (Headers), body (the parsed JSON object, or null) }
 *
 * `path` is a path on the provider's host, never a URL: the request goes to
 * AI_HOSTS[provider] + path and to nothing else, and a redirect is refused, not followed.
 * `headers` must hold the provider's key header (aiAuthHeader); the key may appear nowhere in
 * the path or the query. Without a `signal` the exchange still ends, after the server's AI
 * request timeout.
 *
 * Throws AiProviderError: TIMEOUT when `signal` fired, TRANSIENT when the provider could not
 * be reached, UNKNOWN when the body is larger than AI_MAX_RESPONSE_BYTES or a 2xx body is not
 * a JSON object. A mistake in the call itself (an unknown provider, a path that is not a
 * plain path, a key in the URL) is a TypeError, and nothing is sent.
 *
 * Unless the server's AI mode is LIVE it throws a plain Error with the code AI_NOT_LIVE and
 * sends nothing: this is the one place that keeps a disabled or simulating server from ever
 * contacting a provider, whoever calls and whatever they pass.
 */
export async function aiHttp({
  provider,
  method = 'GET',
  path,
  query,
  headers,
  json,
  signal,
} = {}) {
  if (aiSettings().mode !== AI_MODES.LIVE) {
    throw Object.assign(new Error('AI provider calls are only made when AI_MODE is live'), {
      code: 'AI_NOT_LIVE',
    });
  }
  if (!Object.hasOwn(AI_HOSTS, provider ?? '')) {
    throw new TypeError('An AI request needs a known provider');
  }
  if (!METHODS.includes(method)) throw new TypeError('An AI request is a GET or a POST');
  const sent = requestHeaders(headers, json !== undefined);
  if (!sent[AI_AUTH_HEADERS[provider]]) throw unusableKey(provider);
  const keys = keysIn(sent);
  const url = requestUrl(provider, path, query, keys);
  const deadline = signal ?? AbortSignal.timeout(aiSettings().requestTimeoutMs);

  // `init` holds the key. It is handed to the transport and to nothing else: it is not
  // returned, not logged and not attached to an error.
  const init = { method, headers: sent, redirect: 'error', signal: deadline };
  if (json !== undefined) init.body = JSON.stringify(json);

  let res;
  let text;
  try {
    deadline.throwIfAborted();
    ({ res, text } = await untilAborted(exchange(url, init), deadline));
  } catch (err) {
    const timedOut = deadline.aborted || err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new AiProviderError({
      kind: timedOut ? K.TIMEOUT : K.TRANSIENT,
      provider,
      // Only the error `fetch` threw, and not even that if it quotes the key.
      cause: quotesKey(err, keys) ? undefined : err,
    });
  }

  const status = res.status;
  if (text === TOO_LARGE) {
    throw new AiProviderError({
      kind: K.UNKNOWN,
      provider,
      httpStatus: status,
      detail: 'the answer was larger than this server accepts',
    });
  }
  let body = null;
  try {
    const parsed = text ? JSON.parse(text) : null;
    body = parsed !== null && typeof parsed === 'object' ? parsed : null;
  } catch {
    // An error page that is not JSON (a gateway, for example) is classified by its status.
  }
  const ok = status >= 200 && status < 300;
  if (ok && body === null) {
    throw new AiProviderError({
      kind: K.UNKNOWN,
      provider,
      httpStatus: status,
      detail: 'the answer could not be read',
    });
  }
  return { status, ok, headers: res.headers, body };
}

const RETRY_AFTER_MAX_MS = 5 * 60_000;
const HTTP_DATE = /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * How long a provider asked callers to wait, from its Retry-After header: a number of
 * seconds or an HTTP date. In milliseconds, never more than five minutes; undefined when the
 * header is absent or unreadable.
 */
export function retryAfterMs(headers) {
  const raw = typeof headers?.get === 'function' ? headers.get('retry-after') : undefined;
  const value = typeof raw === 'string' ? raw.trim() : '';
  let ms;
  if (/^\d+(\.\d+)?$/.test(value)) ms = Number(value) * 1000;
  else if (HTTP_DATE.test(value)) ms = Date.parse(value) - Date.now();
  if (!Number.isFinite(ms)) return undefined;
  return Math.min(Math.max(0, Math.round(ms)), RETRY_AFTER_MAX_MS);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRY_BASE_MS = config.isTest ? 0 : 500;
const RETRY_JITTER = 0.2;
/** A new attempt is not started with less time than this left. */
const MIN_ATTEMPT_MS = 1000;

/**
 * Runs `attempt(n, signal)` (n = 1, 2, ...) until it succeeds → { value, attempts }.
 *
 * `timeoutMs` is one deadline for the whole call, retries and waits included: every attempt
 * gets a signal that fires at that deadline, not a fresh timeout of its own.
 *
 * An attempt is repeated only when it failed with an AiProviderError that is `retryable`
 * (a rate limit, an overload, a temporary failure, a timeout), and at most `maxRetries`
 * times: never more than AI_MAX_RETRIES, and a timeout never more than
 * AI_TIMEOUT_MAX_RETRIES. Before a retry it waits as long as the provider asked
 * (`retryAfterMs`), or else for a short, growing pause; a little is added at random so that
 * callers do not all return at once. When that wait would leave no time for another attempt,
 * the error is thrown as it is, with its `retryAfterMs`, so the caller can say how long to
 * wait. The error it gives up with carries `attempts`. Anything that is not an
 * AiProviderError is rethrown at once, untouched.
 */
export async function withAiRetries(attempt, { timeoutMs, maxRetries = AI_MAX_RETRIES } = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('withAiRetries needs a timeout in milliseconds');
  }
  const deadline = Date.now() + timeoutMs;
  for (let n = 1; ; n += 1) {
    const signal = AbortSignal.timeout(Math.max(1, Math.ceil(deadline - Date.now())));
    try {
      return { value: await attempt(n, signal), attempts: n };
    } catch (err) {
      if (!(err instanceof AiProviderError)) throw err;
      err.attempts = n;
      const budget = Math.min(
        maxRetries,
        AI_MAX_RETRIES,
        err.kind === K.TIMEOUT ? AI_TIMEOUT_MAX_RETRIES : Infinity,
      );
      // Written this way round so that a budget that is not a number allows no retry.
      if (!err.retryable || !(n <= budget)) throw err;
      const pause = err.retryAfterMs ?? RETRY_BASE_MS * 2 ** (n - 1);
      const wait = Math.round(pause * (1 + Math.random() * RETRY_JITTER));
      if (Date.now() + wait + MIN_ATTEMPT_MS > deadline) throw err;
      await sleep(wait);
    }
  }
}

/* ------------------------------------------------------------ normalised shapes */

/**
 * The output cap of a generation, or a refusal before any request when it is not a positive
 * whole number. The cap is always sent: without one OpenAI and Gemini would let the model
 * write up to its own maximum, and at Anthropic a cap of 0 means "generate nothing".
 */
export function aiOutputCap(provider, maxOutputTokens) {
  if (Number.isSafeInteger(maxOutputTokens) && maxOutputTokens >= 1) return maxOutputTokens;
  throw new AiProviderError({
    kind: K.INVALID_REQUEST,
    provider,
    preflight: true,
    detail: 'the output limit must be a whole number of at least 1',
  });
}

/**
 * A copy of a JSON schema with `additionalProperties: false` on every object that lists its
 * properties (an explicit value is kept). Anthropic's structured outputs and OpenAI's strict
 * mode require it on every object; Gemini does not, so its requests are sent unchanged.
 */
export function strictJsonSchema(schema) {
  if (Array.isArray(schema)) return schema.map(strictJsonSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const copy = {};
  for (const [key, value] of Object.entries(schema)) {
    copy[key] =
      key === 'properties' || key === '$defs' || key === 'definitions'
        ? Object.fromEntries(Object.entries(value ?? {}).map(([k, v]) => [k, strictJsonSchema(v)]))
        : ['items', 'anyOf', 'oneOf', 'allOf', 'prefixItems'].includes(key)
          ? strictJsonSchema(value)
          : value;
  }
  if (copy.properties && typeof copy.properties === 'object' && !('additionalProperties' in copy)) {
    copy.additionalProperties = false;
  }
  return copy;
}

/**
 * A token count as the provider reported it, or null when it reported none. Only a whole,
 * non-negative number is a count: anything else is never stored and never added up.
 */
export const tokenCount = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/**
 * One part of a total that a provider reports in several fields: nothing when the provider
 * left the field out (no caching, no thinking), null when it sent something that is not a
 * count, which makes the whole total unknown.
 */
export const tokenPart = (value) => (value === undefined || value === null ? 0 : tokenCount(value));

/** The sum of such parts, or null when one of them is not a count. */
export const tokenSum = (...parts) =>
  parts.includes(null) ? null : parts.reduce((sum, part) => sum + part, 0);

/**
 * AiUsage: the token counts every adapter answers with.
 *   inputTokens        every input token of the call, cached ones included
 *   outputTokens       every output token, reasoning or thinking included
 *   cachedInputTokens  the part of the input that was read from a cache
 *   reasoningTokens    the part of the output that was reasoning or thinking
 * A count the provider did not report is null, never 0.
 */
export function aiUsage({ inputTokens, outputTokens, cachedInputTokens, reasoningTokens } = {}) {
  return {
    inputTokens: tokenCount(inputTokens),
    outputTokens: tokenCount(outputTokens),
    cachedInputTokens: tokenCount(cachedInputTokens),
    reasoningTokens: tokenCount(reasoningTokens),
  };
}

/**
 * AiResult: what a generation answers with, whatever the provider.
 *   text          all text parts joined in order ('' when there is none)
 *   json          the parsed text, only when a JSON schema was sent and the text is JSON; an
 *                 answer that is not JSON (cut off at the cap, for example) is not an error
 *   usage         AiUsage
 *   finishReason  AI_FINISH_REASONS value
 *   model         the model the provider says answered, else the one that was asked for
 *   requestId     the provider's id for the exchange, or null
 */
export function aiResult({ text, usage, finishReason, model, requestId, jsonSchema }) {
  const result = { text, usage, finishReason, model, requestId: requestId ?? null };
  if (jsonSchema) {
    try {
      const parsed = JSON.parse(text);
      if (parsed !== null && typeof parsed === 'object') result.json = parsed;
    } catch {
      // Not JSON: `json` stays undefined and the caller still has the text.
    }
  }
  return result;
}

/** A provider's own identifier (a request id, the model that answered) when it is one. */
export const providerToken = (value, secrets) =>
  safeProviderToken(value, { max: 128, secrets }) ?? null;

function isoDate(value) {
  const at = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toISOString() : null;
}

/**
 * AiModel: one entry of a provider's model list, or null when the provider's id is not one
 * this app can store and send back (aiModelIdSchema), so that every listed model can be
 * chosen. Whatever the provider does not state is null.
 */
export function aiModel({
  id,
  displayName,
  inputTokenLimit,
  outputTokenLimit,
  structuredOutput,
  createdAt,
}) {
  const parsed = aiModelIdSchema.safeParse(id);
  if (!parsed.success || parsed.data !== id) return null;
  const name = typeof displayName === 'string' ? displayName.replace(/\s+/g, ' ').trim() : '';
  return {
    id,
    displayName: name ? name.slice(0, 200) : null,
    inputTokenLimit: tokenCount(inputTokenLimit),
    outputTokenLimit: tokenCount(outputTokenLimit),
    structuredOutput: typeof structuredOutput === 'boolean' ? structuredOutput : null,
    createdAt: isoDate(createdAt),
  };
}
