import mongoose from 'mongoose';
import { ANALYTICS_SOURCES, SOCIAL_PLATFORMS } from '@socialhub/shared';
import { metricsSchema } from './insightMetrics.js';
import { jsonPlugin } from './plugins.js';

/**
 * The history behind a post's numbers: the lifetime insights of one post (one
 * PublishDestination) as they stood on one calendar day, from one source.
 *
 * `PostInsight` holds only the latest reading; a sync also writes that reading here under the
 * day it was made (`day`, YYYY-MM-DD in the workspace time zone). A second sync on the same day
 * replaces the row, so there is at most one row per post, source and day. Comparing two rows
 * shows how a post grew; nothing is ever estimated for a day without a reading.
 */
const postInsightDaySchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    socialAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'SocialAccount', required: true },
    publishDestination: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PublishDestination',
      required: true,
    },
    platform: { type: String, enum: Object.values(SOCIAL_PLATFORMS), required: true },
    source: { type: String, enum: Object.values(ANALYTICS_SOURCES), required: true },
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    metrics: { type: metricsSchema, default: () => ({}) },
    fetchedAt: { type: Date, required: true },
    syncRun: { type: mongoose.Schema.Types.ObjectId, ref: 'AnalyticsSyncRun' },
  },
  { timestamps: true },
);

// One reading per post, source and day; also serves "the readings of these posts since a day".
postInsightDaySchema.index(
  { publishDestination: 1, source: 1, day: 1 },
  { unique: true, name: 'one_reading_per_post_source_day' },
);
// Removing an account's readings (detachAccounts) and a workspace's (deleteWorkspace).
postInsightDaySchema.index({ workspace: 1, socialAccount: 1 });

jsonPlugin(postInsightDaySchema);

export const PostInsightDay =
  mongoose.models.PostInsightDay ?? mongoose.model('PostInsightDay', postInsightDaySchema);
