import {
  AI_ERROR_KINDS,
  AI_LIMITS,
  AI_PROVIDER_LABELS,
  AI_RETRYABLE_ERROR_KINDS,
} from '@socialhub/shared';

const K = AI_ERROR_KINDS;
const REMOVED = '[removed]';

/** A shorter string is too likely to be an ordinary word to be replaced wherever it occurs. */
const MIN_SECRET_LENGTH = 8;

/**
 * What a provider key looks like in text, and the places a key is usually written next to its
 * name. Key formats change, and Google's newer keys have no documented prefix at all, so these
 * patterns are the second line of defence: the first is the literal replacement of the key
 * that was actually used (`secrets`). `*` and `.` are in the first pattern because a provider
 * can echo a masked key (`sk-proj-****wXyZ`).
 */
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_*.-]{6,}/g,
  /AIza[0-9A-Za-z_-]{10,}/g,
  /\bBearer\s+\S+/gi,
  /(x-api-key|x-goog-api-key|api[_-]?key|authorization|key)["']?\s*[=:]\s*\S+/gi,
];
/** The query string of a link can carry a key, a project id or an account id. */
const URL_QUERY = /(https?:\/\/[^\s?#"'<>]+)\?[^\s"'<>]*/gi;
/**
 * A key that begins where a word begins. Identifiers are checked with this instead of the
 * patterns above, which would also hit a harmless name such as `task-router`.
 */
const KEY_AT_WORD_START = /(?<![A-Za-z0-9])(?:sk-[A-Za-z0-9_*.-]{6,}|AIza[0-9A-Za-z_-]{10,})/;

const usableSecrets = (secrets) =>
  (Array.isArray(secrets) ? secrets : []).filter(
    (secret) => typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH,
  );

/** Cuts text to a length without leaving half of a two-part character at the end. */
function clip(text, max) {
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * Makes text that came from a provider safe to store, log and show.
 *
 * It replaces every given secret wherever it occurs (the key the request was sent with),
 * then everything that looks like a key or is written next to a key's name, and drops the
 * query string of links. Line breaks and control characters become single spaces, and the
 * result is cut to the longest message that is stored or shown. Nothing a provider said may
 * reach a person, a log line or the database without passing through here.
 */
export function sanitizeAiText(text, { secrets = [] } = {}) {
  let out = String(text ?? '');
  for (const secret of usableSecrets(secrets)) {
    out = out.split(secret).join(REMOVED);
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) out = out.split(encoded).join(REMOVED);
  }
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, REMOVED);
  out = out
    .replace(URL_QUERY, '$1')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clip(out, AI_LIMITS.ERROR_MESSAGE_MAX);
}

/**
 * A short identifier a provider sent (an error code, an error type, a request id, the model
 * that answered), or undefined when it is not one. These values are logged and stored, so
 * only what is shaped like an identifier is kept: free text, anything that contains the key
 * and anything that looks like a key is dropped instead of trusted.
 */
export function safeProviderToken(value, { max = 64, secrets = [] } = {}) {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const raw = String(value).trim();
  if (!raw || raw.length > max) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/+=@-]*$/.test(raw)) return undefined;
  if (KEY_AT_WORD_START.test(raw)) return undefined;
  if (usableSecrets(secrets).some((secret) => raw.includes(secret))) return undefined;
  return raw;
}

/**
 * The sentence each kind of failure is reported with. `p` is the provider's name. These are
 * shown to people exactly as written here, so none of them contains anything the provider
 * said. INVALID_REQUEST and UNKNOWN have no full stop: they are completed with a detail.
 */
export const AI_ERROR_MESSAGES = Object.freeze({
  [K.AUTH]: (p) => `${p} did not accept this API key.`,
  [K.PERMISSION]: (p) =>
    `${p} refused this request. The key is not allowed to use this model or feature.`,
  [K.RATE_LIMITED]: (p) => `${p} is limiting requests for this key right now.`,
  [K.QUOTA_EXHAUSTED]: (p) =>
    `${p} reports that this account has no credit left or has reached its spending limit.`,
  [K.OVERLOADED]: (p) => `${p} is overloaded right now.`,
  [K.TIMEOUT]: (p) => `${p} did not answer in time.`,
  [K.INVALID_REQUEST]: (p) => `${p} did not accept the request`,
  [K.MODEL_NOT_FOUND]: (p, { model } = {}) =>
    model
      ? `${p} does not offer the model "${model}" to this key.`
      : `${p} does not offer this model to this key.`,
  [K.CONTENT_BLOCKED]: (p) => `${p} declined to answer this request.`,
  [K.TRANSIENT]: (p) => `${p} could not be reached or had a temporary problem.`,
  [K.UNKNOWN]: (p) => `${p} returned an unexpected answer`,
});

/** The only kinds whose message ends with what the provider said (sanitised). */
const KINDS_WITH_DETAIL = Object.freeze([K.INVALID_REQUEST, K.UNKNOWN]);

const UNNAMED_PROVIDER = 'The AI provider';

/**
 * The model id as it may be named in a message. It was typed by a person, who may have
 * pasted a key into the wrong field: an id that is, or holds, a key is not repeated.
 */
function modelName(model, secrets) {
  const raw = typeof model === 'string' ? model.trim() : '';
  if (!raw) return '';
  return (
    safeProviderToken(raw, { max: AI_LIMITS.MODEL_ID_MAX, secrets }) ??
    clip(sanitizeAiText(raw, { secrets }), AI_LIMITS.MODEL_ID_MAX)
  );
}

function messageFor({ kind, provider, model, message, detail, secrets }) {
  const label = Object.hasOwn(AI_PROVIDER_LABELS, provider ?? '')
    ? AI_PROVIDER_LABELS[provider]
    : UNNAMED_PROVIDER;
  const override = typeof message === 'string' ? sanitizeAiText(message, { secrets }) : '';
  const base = override || AI_ERROR_MESSAGES[kind](label, { model: modelName(model, secrets) });
  if (!KINDS_WITH_DETAIL.includes(kind)) return clip(base, AI_LIMITS.ERROR_MESSAGE_MAX);
  const stem = base.replace(/[\s.:]+$/, '');
  const extra = sanitizeAiText(detail ?? '', { secrets });
  return clip(extra ? `${stem}: ${extra}` : `${stem}.`, AI_LIMITS.ERROR_MESSAGE_MAX);
}

const tokenCount = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/**
 * Why a call to an AI provider failed, in one vocabulary for all providers.
 *
 * `message` is written for people and is stored and shown as it is. It is built here, from
 * the sentence for the `kind` (AI_ERROR_MESSAGES), and never repeats raw provider text: for
 * INVALID_REQUEST and UNKNOWN the provider's own words are added as `detail`, after
 * sanitizeAiText; for every other kind nothing the provider said is shown. The whole message
 * fits AI_LIMITS.ERROR_MESSAGE_MAX.
 *
 * No key, no header and no request object is kept on the error. `secrets` (the key the
 * request was sent with) is used to clean the texts and is then forgotten, and `cause` may
 * only be the error `fetch` itself threw.
 *
 *   kind          AI_ERROR_KINDS value; anything else counts as UNKNOWN
 *   provider      AI_PROVIDERS value, for the name in the message
 *   model         the model that was asked for, named by MODEL_NOT_FOUND (`context.model`
 *                 is read as well)
 *   message       replaces the sentence for the kind (sanitised); normally left out
 *   detail        the provider's own explanation; shown for INVALID_REQUEST and UNKNOWN only
 *   httpStatus, providerCode, providerType, requestId   diagnostics, for logs
 *   retryable     defaults to whether the kind is in AI_RETRYABLE_ERROR_KINDS
 *   retryAfterMs  how long the provider asked callers to wait, if it said so
 *   usage         the tokens the provider counted before it refused (a blocked answer)
 *   preflight     true when the call was refused here, before any request was sent
 */
export class AiProviderError extends Error {
  constructor({
    kind,
    provider,
    model,
    context,
    message,
    detail,
    httpStatus,
    providerCode,
    providerType,
    requestId,
    retryable,
    retryAfterMs,
    usage,
    preflight = false,
    secrets = [],
    cause,
  } = {}) {
    const known = Object.hasOwn(AI_ERROR_MESSAGES, kind ?? '') ? kind : K.UNKNOWN;
    super(
      messageFor({
        kind: known,
        provider,
        model: model ?? context?.model,
        message,
        detail,
        secrets,
      }),
      cause === undefined ? undefined : { cause },
    );
    this.name = 'AiProviderError';
    this.kind = known;
    this.provider = provider ?? null;
    this.httpStatus = Number.isInteger(httpStatus) ? httpStatus : undefined;
    this.providerCode = safeProviderToken(providerCode, { secrets });
    this.providerType = safeProviderToken(providerType, { secrets });
    this.requestId = safeProviderToken(requestId, { max: 128, secrets });
    this.retryable =
      typeof retryable === 'boolean' ? retryable : AI_RETRYABLE_ERROR_KINDS.includes(known);
    this.retryAfterMs =
      Number.isFinite(retryAfterMs) && retryAfterMs >= 0 ? retryAfterMs : undefined;
    /** Token counts in the normalised shape, when the provider counted any before failing. */
    this.usage = usage
      ? Object.freeze({
          inputTokens: tokenCount(usage.inputTokens),
          outputTokens: tokenCount(usage.outputTokens),
          cachedInputTokens: tokenCount(usage.cachedInputTokens),
          reasoningTokens: tokenCount(usage.reasoningTokens),
        })
      : undefined;
    this.preflight = preflight === true;
    /** How many times the call was tried; withAiRetries sets it on the error it gives up with. */
    this.attempts = 1;
  }

  /** Safe to log: no key and no header, only the kind and the provider's own identifiers. */
  toLog() {
    return {
      provider: this.provider,
      kind: this.kind,
      httpStatus: this.httpStatus,
      providerCode: this.providerCode,
      providerType: this.providerType,
      requestId: this.requestId,
      retryable: this.retryable,
      retryAfterMs: this.retryAfterMs,
      attempts: this.attempts,
      message: this.message,
    };
  }
}
