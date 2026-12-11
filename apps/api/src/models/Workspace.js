import mongoose from 'mongoose';
import { DEFAULT_LATE_POST_LIMIT_MINUTES, WORKSPACE_PUBLISHING_MODES } from '@socialhub/shared';
import { jsonPlugin } from './plugins.js';

/**
 * The tenant boundary. Every workspace-scoped collection (memberships, invitations,
 * activity, social connections/accounts and — in later phases — content packages, posts,
 * publishing jobs and group-sharing data) carries a `workspace` reference.
 * Ownership lives on Membership (role OWNER), not here, so there is one source of truth.
 */
const workspaceSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 48 },
    timezone: { type: String, required: true, default: 'UTC' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /**
     * This workspace's publishing choice. SIMULATED (the default, also for workspaces created
     * before this field existed) or LIVE, set only by an owner or admin with their password, and
     * effective only while the server allows real publishing (PUBLISHING_MODE=live).
     */
    publishingMode: {
      type: String,
      enum: Object.values(WORKSPACE_PUBLISHING_MODES),
      default: WORKSPACE_PUBLISHING_MODES.SIMULATED,
    },
    publishingModeChangedAt: { type: Date },
    /**
     * Weekly posting times (workspace time zone), Monday = 0. Only a suggestion for people
     * scheduling posts ("Next free posting time"): nothing is ever published because of it.
     */
    /**
     * Brand kit (Settings › Brand kit): what every AI feature uses so posts and images look and
     * sound alike. `seed` is chosen by the server once, for "same look every time".
     */
    brandKit: {
      type: new mongoose.Schema(
        {
          description: { type: String, default: '' },
          voice: { type: String, default: '' },
          avoid: { type: String, default: '' },
          imageStyle: { type: String, default: '' },
          keywords: { type: String, default: '' },
          location: { type: String, default: '' },
          hashtags: { type: String, default: '' },
          examplePosts: { type: [String], default: [] },
          colors: { type: [String], default: [] },
          consistentLook: { type: Boolean, default: true },
          seed: { type: Number },
          logo: { type: String, default: '' },
          logoPosition: { type: String, default: 'bottom-right' },
          logoSize: { type: String, default: 'medium' },
          frame: { type: Boolean, default: false },
        },
        { _id: false },
      ),
      default: undefined,
    },
    postingSlots: {
      type: [
        new mongoose.Schema(
          {
            weekday: { type: Number, required: true, min: 0, max: 6 },
            time: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    publishingModeChangedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    /**
     * Editors send drafts for review instead of publishing; owners and admins review and
     * publish (memberCan in @socialhub/shared). Posts already scheduled are not affected.
     */
    approvalRequired: { type: Boolean, default: false },
    /**
     * A scheduled post that would go out more than this many minutes after its planned time
     * is held back (TOO_LATE) and its author is told. null: always post it, however late.
     */
    latePostLimitMinutes: { type: Number, default: DEFAULT_LATE_POST_LIMIT_MINUTES },
    /** What kind of post each weekday is for (Monday = 0); "Plan my week" follows it. */
    weeklyThemes: {
      type: [
        new mongoose.Schema(
          {
            weekday: { type: Number, required: true, min: 0, max: 6 },
            theme: { type: String, required: true, trim: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

workspaceSchema.index({ slug: 1 }, { unique: true });
// Operator console: workspaces by publishing mode, newest first.
workspaceSchema.index({ publishingMode: 1, _id: -1 });

jsonPlugin(workspaceSchema);

export const Workspace = mongoose.models.Workspace ?? mongoose.model('Workspace', workspaceSchema);
