/**
 * AI providers (docs/AI_PROVIDERS.md): the vocabulary and request schemas shared by the API
 * (authoritative) and the web app.
 *
 * A workspace brings its own API key for Anthropic, OpenAI or Google Gemini, and that provider
 * bills the owner of the key. SocialHub stores the key encrypted and afterwards shows only its
 * last four characters. So far SocialHub saves keys, tests the connection, lists models and
 * counts usage; nothing a workspace wrote is sent to a provider yet.
 *
 * Every exported name says AI (`AI_…`, `ai…` or `…Ai…`), so nothing here can collide with the
 * other modules that index.js re-exports.
 */
import { z } from 'zod';
import { objectIdSchema } from './schemas.js';

/** The providers a workspace can save a key for. Stored on configs, executions and usage. */
export const AI_PROVIDERS = Object.freeze({
  ANTHROPIC: 'ANTHROPIC',
  OPENAI: 'OPENAI',
  GEMINI: 'GEMINI',
});

/** Every provider, in the order they are shown. */
export const AI_PROVIDER_LIST = Object.freeze([
  AI_PROVIDERS.ANTHROPIC,
  AI_PROVIDERS.OPENAI,
  AI_PROVIDERS.GEMINI,
]);

/** How a provider is written in a URL (`/ai/providers/anthropic`). */
export const AI_PROVIDER_SLUGS = Object.freeze({
  ANTHROPIC: 'anthropic',
  OPENAI: 'openai',
  GEMINI: 'gemini',
});

/** Provider names as shown to people. */
export const AI_PROVIDER_LABELS = Object.freeze({
  ANTHROPIC: 'Anthropic',
  OPENAI: 'OpenAI',
  GEMINI: 'Google Gemini',
});

// A Map, not an object lookup: "constructor" or "__proto__" in a URL must not resolve to anything.
const PROVIDER_BY_SLUG = new Map(
  Object.entries(AI_PROVIDER_SLUGS).map(([provider, slug]) => [slug, provider]),
);

/** The provider a URL slug stands for, or null for anything that is not exactly a known slug. */
export const aiProviderFromSlug = (slug) => PROVIDER_BY_SLUG.get(slug) ?? null;

/**
 * AI_MODE on the server: the operator's switch for every AI feature.
 *  - DISABLED: AI routes answer 503 AI_DISABLED and no provider is contacted (the default).
 *  - SIMULATED: development only. A built-in fake provider answers, every result is labelled
 *    simulated, no provider is contacted and saved keys are not used.
 *  - LIVE: workspaces can save their own keys, and those providers are called.
 */
export const AI_MODES = Object.freeze({
  DISABLED: 'DISABLED',
  SIMULATED: 'SIMULATED',
  LIVE: 'LIVE',
});

/**
 * What the last connection test says about a saved key. UNTESTED: saved or replaced and not
 * tested since. VALID: the last test passed. INVALID: the provider rejected the key or what it
 * may do. ERROR: the last test failed for another reason (a limit, an outage, the model).
 */
export const AI_PROVIDER_CONFIG_STATUS = Object.freeze({
  UNTESTED: 'UNTESTED',
  VALID: 'VALID',
  INVALID: 'INVALID',
  ERROR: 'ERROR',
});

/** Outcome of one recorded AI call. */
export const AI_EXECUTION_STATUS = Object.freeze({
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
});

/**
 * What asked for an AI call. Only CONNECTION_TEST is used so far; STUDIO and WORKFLOW are
 * reserved for the AI features that come next, so recorded calls keep one vocabulary.
 */
export const AI_EXECUTION_SOURCES = Object.freeze({
  CONNECTION_TEST: 'CONNECTION_TEST',
  STUDIO: 'STUDIO',
  WORKFLOW: 'WORKFLOW',
});

/** The two steps of a connection test: list the models, then one tiny generation. */
export const AI_TEST_STAGES = Object.freeze({
  MODELS: 'MODELS',
  GENERATION: 'GENERATION',
});

/** Why a provider stopped writing, in one vocabulary for all providers. */
export const AI_FINISH_REASONS = Object.freeze({
  STOP: 'STOP',
  /** The output-token cap was reached. */
  LENGTH: 'LENGTH',
  CONTENT_BLOCKED: 'CONTENT_BLOCKED',
  OTHER: 'OTHER',
});

/**
 * Why an AI call failed, in one vocabulary for all providers. Machine-readable; the sentences
 * shown to people are written by the API.
 */
export const AI_ERROR_KINDS = Object.freeze({
  /** The provider did not accept the key. */
  AUTH: 'AUTH',
  /** The key is not allowed to use this model or feature. */
  PERMISSION: 'PERMISSION',
  RATE_LIMITED: 'RATE_LIMITED',
  /** The provider account has no credit left or reached its spending limit. */
  QUOTA_EXHAUSTED: 'QUOTA_EXHAUSTED',
  OVERLOADED: 'OVERLOADED',
  TIMEOUT: 'TIMEOUT',
  INVALID_REQUEST: 'INVALID_REQUEST',
  MODEL_NOT_FOUND: 'MODEL_NOT_FOUND',
  /** The provider answered, but declined or blocked the content. */
  CONTENT_BLOCKED: 'CONTENT_BLOCKED',
  /** The network or the provider failed for a moment. */
  TRANSIENT: 'TRANSIENT',
  UNKNOWN: 'UNKNOWN',
});

/** Kinds where the same request may succeed a moment later. Nothing else is retried. */
export const AI_RETRYABLE_ERROR_KINDS = Object.freeze([
  AI_ERROR_KINDS.RATE_LIMITED,
  AI_ERROR_KINDS.OVERLOADED,
  AI_ERROR_KINDS.TIMEOUT,
  AI_ERROR_KINDS.TRANSIENT,
]);

/** API error codes added by AI (same envelope as every other error). */
export const AI_API_ERRORS = Object.freeze({
  /** 503: AI_MODE is off on this server. */
  AI_DISABLED: 'AI_DISABLED',
  /** 404: the workspace has no key saved for this provider. */
  AI_PROVIDER_NOT_CONFIGURED: 'AI_PROVIDER_NOT_CONFIGURED',
  /** 502: the provider refused the call or could not be reached. */
  AI_PROVIDER_ERROR: 'AI_PROVIDER_ERROR',
});

/** `error.details.reason` of a 409 from an AI route. */
export const AI_CONFLICT_REASONS = Object.freeze({
  /** The provider is switched off for this workspace. */
  PROVIDER_DISABLED: 'PROVIDER_DISABLED',
  /** The stored key can no longer be decrypted. It has to be saved again. */
  KEY_UNREADABLE: 'KEY_UNREADABLE',
});

export const AI_ACTIVITY_ACTIONS = Object.freeze({
  PROVIDER_KEY_SAVED: 'ai_provider.key_saved',
  PROVIDER_KEY_REPLACED: 'ai_provider.key_replaced',
  PROVIDER_KEY_REMOVED: 'ai_provider.key_removed',
  PROVIDER_DEFAULT_MODEL_CHANGED: 'ai_provider.default_model_changed',
  /** Recorded so that a provider is never switched off or on without a trace. */
  PROVIDER_ENABLED_CHANGED: 'ai_provider.enabled_changed',
});

export const AI_LIMITS = Object.freeze({
  API_KEY_MIN: 20,
  API_KEY_MAX: 512,
  /** How many characters from the end of a key stay readable, to tell saved keys apart. */
  KEY_LAST4: 4,
  MODEL_ID_MAX: 128,
  EXECUTIONS_PAGE_MAX: 100,
  /** Longest provider error message that is stored or shown. */
  ERROR_MESSAGE_MAX: 240,
  /** Output cap of the one generation a connection test makes. */
  CONNECTION_TEST_MAX_OUTPUT_TOKENS: 256,
});

const L = AI_LIMITS;

/**
 * The usage month a moment falls in, as `YYYY-MM`. Always the UTC month, whatever the
 * workspace's time zone, so the server and every browser count a call in the same month.
 */
export const aiCurrentPeriod = (now = new Date()) => now.toISOString().slice(0, 7);

/* ---------------------------------------------------------------- schemas */

/** A provider as written in a URL. */
export const aiProviderSlugSchema = z.enum(Object.values(AI_PROVIDER_SLUGS), {
  error: 'Unknown AI provider',
});

/**
 * Route params of `/ai/providers/:provider`. Not strict: the same params also carry the
 * workspace id, which the workspace router has already checked.
 */
export const aiProviderParamsSchema = z.object({ provider: aiProviderSlugSchema });

/** A model id as providers write them (letters, digits and `. _ : -`), never a path or a URL. */
export const aiModelIdSchema = z
  .string()
  .trim()
  .min(1, { error: 'Choose a model' })
  .max(L.MODEL_ID_MAX)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, { error: 'This model id is not valid' });

/**
 * A provider API key as pasted: white space around it is trimmed, and anything but printable
 * ASCII inside it is refused. Providers change their key formats, so no prefix is checked
 * here; whether a key works is for the connection test to say.
 */
export const aiApiKeySchema = z
  .string({ error: 'API key is required' })
  .trim()
  .min(L.API_KEY_MIN, { error: 'This does not look like an API key' })
  .max(L.API_KEY_MAX, { error: 'This key is too long' })
  .regex(/^[\x21-\x7E]+$/, { error: 'The key must not contain spaces or line breaks' });

const confirmPassword = z.string().min(1, { error: 'Password is required' }).max(1024);

/**
 * PUT /ai/providers/:provider: save or replace the workspace's key for that provider. Needs
 * the person's password and their explicit acknowledgement of what is sent to the provider
 * and who is billed; the acknowledgement is recorded with the key.
 */
export const saveAiProviderKeySchema = z.strictObject({
  apiKey: aiApiKeySchema,
  password: confirmPassword,
  acknowledgeDataSharing: z.literal(true, {
    error: 'Confirm that you understand what is sent to the provider',
  }),
});

/**
 * PATCH /ai/providers/:provider: the default model (null clears it) and the on/off switch.
 * There is no key field on purpose: a key in this body is refused, so a key can only arrive
 * through the password-confirmed save.
 */
export const updateAiProviderSchema = z
  .strictObject({
    defaultModel: aiModelIdSchema.nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Provide at least one field to update' });

/** DELETE /ai/providers/:provider: removing a key needs the person's password. */
export const removeAiProviderKeySchema = z.strictObject({
  password: confirmPassword,
});

/** POST /ai/providers/:provider/test. Without `model`, the provider's default model is tested. */
export const testAiProviderSchema = z.strictObject({
  model: aiModelIdSchema.optional(),
});

/** A usage month, `YYYY-MM` (UTC). */
export const aiPeriodSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: 'Use a month like 2026-11' });

/** GET /ai/usage (query string). Without `period`, the current month. */
export const aiUsageQuerySchema = z.strictObject({
  period: aiPeriodSchema.optional(),
});

/** GET /ai/executions (query string). Newest first; `cursor` is the last id of the page before. */
export const aiExecutionQuerySchema = z.strictObject({
  cursor: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(L.EXECUTIONS_PAGE_MAX).default(20),
  provider: z.enum(Object.values(AI_PROVIDERS)).optional(),
  status: z.enum(Object.values(AI_EXECUTION_STATUS)).optional(),
  /** Only simulated calls (true) or only real ones (false). Both when left out. */
  simulated: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
