import mongoose from 'mongoose';
import { jsonPlugin } from './plugins.js';

/**
 * A named group of hashtags that anyone composing posts in the workspace can add to a post in
 * one click (modules/hashtagSets). Deleted with the workspace.
 */
const hashtagSetSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    name: { type: String, required: true, trim: true },
    /** Lower-cased name: names are unique per workspace regardless of case. */
    nameKey: { type: String, required: true },
    hashtags: { type: [String], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /** How often it was added to a post, for ordering the list (most used first). */
    useCount: { type: Number, default: 0 },
    lastUsedAt: { type: Date },
  },
  { timestamps: true },
);

hashtagSetSchema.index(
  { workspace: 1, nameKey: 1 },
  { unique: true, name: 'one_hashtag_set_name_per_workspace' },
);

jsonPlugin(hashtagSetSchema, { hidden: ['nameKey'] });

export const HashtagSet =
  mongoose.models.HashtagSet ?? mongoose.model('HashtagSet', hashtagSetSchema);
