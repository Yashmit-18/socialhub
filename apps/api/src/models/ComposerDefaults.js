import mongoose from 'mongoose';
import { HASHTAG_PLACEMENTS } from '@socialhub/shared';
import { jsonPlugin } from './plugins.js';

/**
 * One person's "remember my settings" for new posts in one workspace: the hashtags, where
 * they go, and the internal SEO keywords a new post starts with. Private to that person: only
 * they read or change it (modules/composerDefaults). Deleted with the workspace.
 */
const composerDefaultsSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    hashtags: { type: [String], default: [] },
    hashtagPlacement: {
      type: String,
      enum: Object.values(HASHTAG_PLACEMENTS),
      default: HASHTAG_PLACEMENTS.CAPTION,
    },
    keywords: { type: [String], default: [] },
  },
  { timestamps: true },
);

composerDefaultsSchema.index(
  { workspace: 1, user: 1 },
  { unique: true, name: 'one_set_of_defaults_per_person_and_workspace' },
);

jsonPlugin(composerDefaultsSchema);

export const ComposerDefaults =
  mongoose.models.ComposerDefaults ?? mongoose.model('ComposerDefaults', composerDefaultsSchema);
