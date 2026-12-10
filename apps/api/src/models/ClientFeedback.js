import mongoose from 'mongoose';
import { CLIENT_REVIEW_DECISIONS } from '@socialhub/shared';
import { jsonPlugin } from './plugins.js';

/** One answer of a client about one post, given through a client review link. */
const clientFeedbackSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    link: { type: mongoose.Schema.Types.ObjectId, ref: 'ClientReviewLink', required: true },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'PublishJob', required: true },
    decision: { type: String, enum: Object.values(CLIENT_REVIEW_DECISIONS), required: true },
    comment: { type: String, default: '' },
    /** The name the client typed (they have no account). */
    name: { type: String, required: true },
  },
  { timestamps: true },
);

clientFeedbackSchema.index({ workspace: 1, job: 1, createdAt: -1 });
clientFeedbackSchema.index({ link: 1, job: 1, createdAt: -1 });

jsonPlugin(clientFeedbackSchema);

export const ClientFeedback =
  mongoose.models.ClientFeedback ?? mongoose.model('ClientFeedback', clientFeedbackSchema);
