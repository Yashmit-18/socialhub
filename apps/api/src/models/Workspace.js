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
    /**
     * Brand kit › Picture designs (modules/ai/pictureDesigns.service.js): who makes the
     * workspace's AI pictures (AI_PICTURE_MAKERS), how carefully (OpenAI quality), and up to
     * four media library pictures whose design ChatGPT pictures follow. Kept apart from
     * `brandKit`, which is saved as a whole by the workspace form.
     */
    pictureDesigns: {
      type: new mongoose.Schema(
        {
          maker: { type: String, default: 'SERVER' },
          quality: { type: String, default: 'medium' },
          designs: { type: [mongoose.Schema.Types.ObjectId], ref: 'MediaAsset', default: [] },
          note: { type: String, default: '' },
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
    /**
     * Saved details of the "Property poster" design (propertyPosterSchema in
     * @socialhub/shared): drawn in the browser only, never sent to an AI provider.
     */
    propertyPoster: {
      type: new mongoose.Schema(
        {
          headline: { type: String, default: '' },
          headlineAccent: { type: String, default: '' },
          tagline: { type: String, default: '' },
          projectName: { type: String, default: '' },
          projectTagline: { type: String, default: '' },
          registration: { type: String, default: '' },
          facts: {
            type: [
              new mongoose.Schema(
                { label: { type: String, default: '' }, value: { type: String, default: '' } },
                { _id: false },
              ),
            ],
            default: [],
          },
          amenitiesTitle: { type: String, default: '' },
          amenities: { type: [String], default: [] },
          badge: { type: String, default: '' },
          benefits: { type: [String], default: [] },
          marketedBy: { type: String, default: '' },
          phone: { type: String, default: '' },
          address: { type: String, default: '' },
          cta: { type: String, default: '' },
        },
        { _id: false },
      ),
      default: undefined,
    },
    /**
     * "WhatsApp enquiry link" (whatsappSchema in @socialhub/shared): the number and the message
     * already typed when a chat opens. Only added to a post's caption when someone presses
     * "Add WhatsApp link" (or chooses it in Plan my week).
     */
    whatsapp: {
      type: new mongoose.Schema(
        {
          number: { type: String, default: '' },
          message: { type: String, default: '' },
          label: { type: String, default: '' },
        },
        { _id: false },
      ),
      default: undefined,
    },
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
