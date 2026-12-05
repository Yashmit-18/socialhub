import mongoose from 'mongoose';
import { DRAFT_COMMENT_MAX } from '@socialhub/shared';
import { jsonPlugin } from './plugins.js';

/**
 * A teammate's comment on a draft ("use the other photo"). Visible to whoever may see the draft;
 * removed with the draft.
 */
const draftCommentSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    draft: { type: mongoose.Schema.Types.ObjectId, ref: 'ContentPackage', required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /** Snapshot so the comment stays readable after the author leaves. */
    authorName: { type: String, maxlength: 200 },
    body: { type: String, required: true, maxlength: DRAFT_COMMENT_MAX },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

draftCommentSchema.index({ workspace: 1, draft: 1, _id: 1 });

jsonPlugin(draftCommentSchema);

export const DraftComment =
  mongoose.models.DraftComment ?? mongoose.model('DraftComment', draftCommentSchema);
