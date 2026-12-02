import mongoose from 'mongoose';
import { jsonPlugin } from './plugins.js';

/**
 * A saved caption that anyone composing posts in the workspace can reuse: its text and
 * hashtags (modules/captionTemplates). Deleted with the workspace.
 */
const captionTemplateSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    name: { type: String, required: true, trim: true },
    /** Lower-cased name: names are unique per workspace regardless of case. */
    nameKey: { type: String, required: true },
    caption: { type: String, required: true },
    hashtags: { type: [String], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /** How often it was put into a post, for ordering the list (most used first). */
    useCount: { type: Number, default: 0 },
    lastUsedAt: { type: Date },
  },
  { timestamps: true },
);

captionTemplateSchema.index(
  { workspace: 1, nameKey: 1 },
  { unique: true, name: 'one_caption_name_per_workspace' },
);

jsonPlugin(captionTemplateSchema, { hidden: ['nameKey'] });

export const CaptionTemplate =
  mongoose.models.CaptionTemplate ?? mongoose.model('CaptionTemplate', captionTemplateSchema);
