import mongoose from 'mongoose';
import { NOTIFICATION_KEEP_DAYS, NOTIFICATION_TYPES } from '@socialhub/shared';
import { jsonPlugin } from './plugins.js';

/**
 * One in-app notification for one person in one workspace (the bell in the top bar). It names
 * the draft or post it is about; the list hides it again when that draft or post is deleted
 * or the person may no longer see it (notifications.service.js). Removed after
 * NOTIFICATION_KEEP_DAYS by MongoDB's TTL monitor.
 */
const notificationSchema = new mongoose.Schema(
  {
    workspace: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: Object.values(NOTIFICATION_TYPES), required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    /** Snapshot so the text stays readable after the actor leaves. */
    actorName: { type: String, maxlength: 200 },
    draft: { type: mongoose.Schema.Types.ObjectId, ref: 'ContentPackage' },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'PublishJob' },
    /** The start of the caption, so the person knows which post it is. */
    preview: { type: String, maxlength: 200, default: '' },
    /** The review note or comment, when there is one. */
    message: { type: String, maxlength: 1000, default: '' },
    /** POST_FAILED: how many accounts failed and how many got the post. */
    failed: { type: Number },
    published: { type: Number },
    /** Approved by publishing it (REVIEW_APPROVED). */
    viaPublish: { type: Boolean },
    /** CLIENT_FEEDBACK: APPROVED or CHANGES_REQUESTED. */
    decision: { type: String },
    simulated: { type: Boolean },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// The bell: newest first, and the unread ones.
notificationSchema.index({ workspace: 1, user: 1, _id: -1 });
notificationSchema.index({ workspace: 1, user: 1, readAt: 1, _id: -1 });
notificationSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: NOTIFICATION_KEEP_DAYS * 24 * 60 * 60 },
);

jsonPlugin(notificationSchema);

export const Notification =
  mongoose.models.Notification ?? mongoose.model('Notification', notificationSchema);
