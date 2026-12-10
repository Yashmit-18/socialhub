import mongoose from 'mongoose';
import { jsonPlugin } from './plugins.js';

/**
 * A private link for a client (no SocialHub account) to review upcoming posts. Only a SHA-256
 * hash of the token is stored: the link itself is shown once, when it is made. `jobs` are the
 * posts it shows (fixed when it was made); each is checked again when the link is opened.
 */
const clientReviewLinkSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    tokenHash: { type: String, required: true },
    label: { type: String, required: true, trim: true },
    jobs: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PublishJob' }], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
    revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    lastViewedAt: { type: Date },
    views: { type: Number, default: 0 },
  },
  { timestamps: true },
);

clientReviewLinkSchema.index({ tokenHash: 1 }, { unique: true });
clientReviewLinkSchema.index({ workspace: 1, createdAt: -1 });

jsonPlugin(clientReviewLinkSchema, { hidden: ['tokenHash'] });

export const ClientReviewLink =
  mongoose.models.ClientReviewLink ?? mongoose.model('ClientReviewLink', clientReviewLinkSchema);
