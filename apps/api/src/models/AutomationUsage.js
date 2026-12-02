import mongoose from 'mongoose';
import { AI_PROVIDERS } from '@socialhub/shared';
import { jsonPlugin } from './plugins.js';

/**
 * AI usage of one workspace in one month, per provider: how many calls were made, how many
 * failed, the tokens they used and the estimated cost. Each call adds to its row with `$inc`,
 * so calls that finish at the same moment are all counted. Rows are kept (no expiry): a month
 * can still be read after its AIExecution records have expired.
 *
 * `simulated` is part of the key. Calls answered by the built-in simulated provider are
 * counted in rows of their own and can never be added to real usage.
 */
const counter = () => ({ type: Number, default: 0 });

const automationUsageSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    /** The month as YYYY-MM, always in UTC, whatever the workspace's time zone. */
    period: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    provider: { type: String, enum: Object.values(AI_PROVIDERS), required: true },
    simulated: { type: Boolean, required: true },
    executions: counter(),
    succeeded: counter(),
    failed: counter(),
    inputTokens: counter(),
    outputTokens: counter(),
    /** Millionths of a US dollar: an estimate from list prices, not the provider's invoice. */
    estimatedCostMicros: counter(),
    /** Calls that used tokens on a model with no price on record: missing from the estimate. */
    unpricedExecutions: counter(),
    lastExecutionAt: { type: Date },
  },
  { timestamps: true },
);

// One row per workspace, month, provider and mode: every call of that month adds to it.
automationUsageSchema.index(
  { workspace: 1, period: 1, provider: 1, simulated: 1 },
  { unique: true, name: 'one_ai_usage_rollup_per_period_provider_mode' },
);

jsonPlugin(automationUsageSchema);

export const AutomationUsage =
  mongoose.models.AutomationUsage ?? mongoose.model('AutomationUsage', automationUsageSchema);
