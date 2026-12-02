import mongoose from 'mongoose';
import {
  AI_ERROR_KINDS,
  AI_EXECUTION_SOURCES,
  AI_EXECUTION_STATUS,
  AI_FINISH_REASONS,
  AI_LIMITS,
  AI_PROVIDERS,
} from '@socialhub/shared';
import { jsonPlugin } from './plugins.js';

/**
 * One AI call that reached a provider, or the built-in simulated one: who asked, which provider
 * and model, how it ended, the tokens it used and what that is estimated to cost. Operational
 * history (kept 90 days); the monthly totals are kept in AutomationUsage.
 *
 * Numbers and outcomes only. Never stored here: the prompt, the system text, the answer, the
 * API key, request headers or a raw provider response.
 */
const executionErrorSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: Object.values(AI_ERROR_KINDS), required: true },
    /** Safe to show: sanitised, never a key and never a raw provider response. */
    message: { type: String, required: true, maxlength: AI_LIMITS.ERROR_MESSAGE_MAX },
    httpStatus: { type: Number },
    retryable: { type: Boolean },
  },
  { _id: false },
);

const aiExecutionSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    provider: { type: String, enum: Object.values(AI_PROVIDERS), required: true },
    /** The model that was asked for. */
    model: { type: String, required: true, maxlength: AI_LIMITS.MODEL_ID_MAX },
    /** The model the provider says answered, which can be a more exact id than the one asked. */
    reportedModel: { type: String, maxlength: AI_LIMITS.MODEL_ID_MAX },
    source: { type: String, enum: Object.values(AI_EXECUTION_SOURCES), required: true },
    /** true: the built-in simulated provider answered. Nobody was contacted or billed. */
    simulated: { type: Boolean, required: true },
    status: { type: String, enum: Object.values(AI_EXECUTION_STATUS), required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /** Snapshot, so the history stays readable after the person leaves or is deleted. */
    requestedByName: { type: String },
    /** Reserved for saved prompts, which come with later AI features. Nothing sets it yet. */
    promptVersion: { type: mongoose.Schema.Types.ObjectId },
    /**
     * Token counts exactly as the provider reported them. null means the provider reported
     * none, which is not the same as zero.
     */
    inputTokens: { type: Number, default: null },
    outputTokens: { type: Number, default: null },
    cachedInputTokens: { type: Number, default: null },
    reasoningTokens: { type: Number, default: null },
    /** The output cap that was actually sent. */
    maxOutputTokens: { type: Number, required: true },
    /** Set when the call succeeded. */
    finishReason: { type: String, enum: Object.values(AI_FINISH_REASONS) },
    /** The first try plus at most two retries, all counted in this one record. */
    attempts: { type: Number, required: true, min: 1, max: 3 },
    /** Wall time of the whole call, retries included. */
    latencyMs: { type: Number, required: true },
    providerRequestId: { type: String, maxlength: 128 },
    /**
     * Millionths of a US dollar, estimated from the list price on record. null when there is
     * no price for the model or no token count: never a guess.
     */
    estimatedCostMicros: { type: Number, default: null },
    /** Date (YYYY-MM-DD) of the price the estimate was made with. */
    priceAsOf: { type: String, default: null },
    error: { type: executionErrorSchema, default: undefined },
    startedAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Lists: newest first, optionally for one provider.
aiExecutionSchema.index({ workspace: 1, _id: -1 });
aiExecutionSchema.index({ workspace: 1, provider: 1, _id: -1 });
export const AI_EXECUTION_RETENTION_SECONDS = 90 * 86_400;
aiExecutionSchema.index({ createdAt: 1 }, { expireAfterSeconds: AI_EXECUTION_RETENTION_SECONDS });

jsonPlugin(aiExecutionSchema);

export const AIExecution =
  mongoose.models.AIExecution ?? mongoose.model('AIExecution', aiExecutionSchema);
