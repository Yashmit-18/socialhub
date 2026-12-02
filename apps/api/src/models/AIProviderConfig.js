import mongoose from 'mongoose';
import {
  AI_ERROR_KINDS,
  AI_LIMITS,
  AI_PROVIDERS,
  AI_PROVIDER_CONFIG_STATUS,
  AI_TEST_STAGES,
} from '@socialhub/shared';
import { SECRET_PURPOSES } from '../lib/crypto.js';
import { encryptedBoundSecretPlugin } from './encryptedSecret.js';
import { jsonPlugin } from './plugins.js';

/** The saved key is bound to this name, so the model is registered under the same constant. */
const MODEL_NAME = 'AIProviderConfig';

/**
 * A workspace's own API key for one AI provider (Anthropic, OpenAI or Google Gemini), with the
 * record of who saved it and who agreed to what is sent to that provider (docs/AI_PROVIDERS.md).
 * One document per workspace and provider; removing the key deletes the document.
 *
 * The key is stored only as an envelope that opens for this workspace and this provider
 * (encryptedBoundSecretPlugin). Its last four characters are the only part kept readable. The
 * API builds its answers from an explicit list of fields, never from toJSON.
 */
const lastTestSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    ok: { type: Boolean, required: true },
    /** true when the built-in simulated provider answered: no real provider saw the key. */
    simulated: { type: Boolean, required: true },
    /** How far the test got: listing the models, or the one small generation after it. */
    stage: { type: String, enum: Object.values(AI_TEST_STAGES), required: true },
    model: { type: String },
    /** Why it failed; absent when it passed. */
    kind: { type: String, enum: Object.values(AI_ERROR_KINDS) },
    /** Safe to show: sanitised, never a key and never a raw provider response. */
    message: { type: String, maxlength: AI_LIMITS.ERROR_MESSAGE_MAX },
    latencyMs: { type: Number },
    /** The recorded call, when the test got as far as the generation. */
    execution: { type: mongoose.Schema.Types.ObjectId, ref: 'AIExecution' },
  },
  { _id: false },
);

const consentSchema = new mongoose.Schema(
  {
    acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /** Snapshot, so the record stays readable after the person leaves or is deleted. */
    acceptedByName: { type: String },
    acceptedAt: { type: Date, required: true },
  },
  { _id: false },
);

const aiProviderConfigSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    provider: { type: String, enum: Object.values(AI_PROVIDERS), required: true },
    /** The end of the key, so people can tell saved keys apart. Never more than this. */
    keyLast4: { type: String, required: true, maxlength: AI_LIMITS.KEY_LAST4 },
    /** false: the key stays saved but AI features do not use it. A connection test still may. */
    enabled: { type: Boolean, default: true },
    /** A model id as the provider writes it; null until someone chooses one. */
    defaultModel: { type: String, default: null, maxlength: AI_LIMITS.MODEL_ID_MAX },
    /** What the last connection test said about this key. UNTESTED again after every save. */
    status: {
      type: String,
      enum: Object.values(AI_PROVIDER_CONFIG_STATUS),
      default: AI_PROVIDER_CONFIG_STATUS.UNTESTED,
    },
    lastTest: { type: lastTestSchema, default: undefined },
    /** Who accepted what is sent to the provider and who is billed, for the key saved now. */
    consent: { type: consentSchema, required: true },
    keySetBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /** Snapshot, so the record stays readable after the person leaves or is deleted. */
    keySetByName: { type: String },
    keySetAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// The key itself: bound to the workspace and the provider, so it cannot be moved to another.
encryptedBoundSecretPlugin(aiProviderConfigSchema, {
  path: 'apiKey',
  purpose: SECRET_PURPOSES.AI_PROVIDER_KEY,
  modelName: MODEL_NAME,
  scopeFields: ['provider'],
});

// One key per workspace and provider, enforced by the database: when two first saves race, the
// second fails with a duplicate key instead of leaving two documents.
aiProviderConfigSchema.index(
  { workspace: 1, provider: 1 },
  { unique: true, name: 'one_ai_provider_config_per_workspace' },
);

jsonPlugin(aiProviderConfigSchema, { hidden: ['apiKey'] });

export const AIProviderConfig =
  mongoose.models[MODEL_NAME] ?? mongoose.model(MODEL_NAME, aiProviderConfigSchema);
