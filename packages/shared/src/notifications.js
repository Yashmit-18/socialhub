import { z } from 'zod';
import { objectIdSchema } from './schemas.js';

/**
 * In-app notifications: the bell in the top bar. Each one is for one person in one workspace,
 * about one draft or one post, and is kept for NOTIFICATION_KEEP_DAYS.
 */
export const NOTIFICATION_TYPES = Object.freeze({
  /** A teammate sent a draft for review (to everyone who may approve it). */
  REVIEW_REQUESTED: 'REVIEW_REQUESTED',
  /** A reviewer approved the person's draft, or published it. */
  REVIEW_APPROVED: 'REVIEW_APPROVED',
  /** A reviewer asked the person for changes. */
  REVIEW_CHANGES_REQUESTED: 'REVIEW_CHANGES_REQUESTED',
  /** The person's post could not be posted to one or more accounts. */
  POST_FAILED: 'POST_FAILED',
  /** A teammate commented on a draft the person wrote, sent, reviewed or commented on. */
  COMMENT_ADDED: 'COMMENT_ADDED',
  /** A client approved a post, or asked for changes, through a client review link. */
  CLIENT_FEEDBACK: 'CLIENT_FEEDBACK',
});

export const NOTIFICATION_KEEP_DAYS = 60;
export const NOTIFICATION_LIST_MAX = 50;
/** Unread counts above this show as "50+". */
export const NOTIFICATION_UNREAD_MAX = 50;

export const notificationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(NOTIFICATION_LIST_MAX).default(20),
});

/** Mark some (`ids`) or all (`all: true`) of one's notifications in the workspace as read. */
export const markNotificationsReadSchema = z
  .object({
    ids: z.array(objectIdSchema).max(NOTIFICATION_LIST_MAX).optional(),
    all: z.boolean().optional(),
  })
  .strict()
  .refine((body) => body.all === true || (body.ids?.length ?? 0) > 0, {
    error: 'Name the notifications to mark, or send all: true',
  });

/**
 * Emails that copy some notifications. Each person turns each kind on or off on their account
 * page; all are on until they do. Failed posts are emailed only for real (not simulated) posts.
 */
export const EMAIL_PREFERENCE_KEYS = Object.freeze({
  REVIEWS: 'reviews',
  COMMENTS: 'comments',
  /** A real post that could not be posted (or was held back because it was late). */
  FAILURES: 'failures',
});

export const EMAIL_KIND_BY_NOTIFICATION = Object.freeze({
  [NOTIFICATION_TYPES.REVIEW_REQUESTED]: EMAIL_PREFERENCE_KEYS.REVIEWS,
  [NOTIFICATION_TYPES.REVIEW_APPROVED]: EMAIL_PREFERENCE_KEYS.REVIEWS,
  [NOTIFICATION_TYPES.REVIEW_CHANGES_REQUESTED]: EMAIL_PREFERENCE_KEYS.REVIEWS,
  [NOTIFICATION_TYPES.COMMENT_ADDED]: EMAIL_PREFERENCE_KEYS.COMMENTS,
  [NOTIFICATION_TYPES.POST_FAILED]: EMAIL_PREFERENCE_KEYS.FAILURES,
  [NOTIFICATION_TYPES.CLIENT_FEEDBACK]: EMAIL_PREFERENCE_KEYS.REVIEWS,
});

export const emailPreferencesSchema = z
  .strictObject({
    reviews: z.boolean().optional(),
    comments: z.boolean().optional(),
    failures: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'Nothing to change' });

/* ---------------------------------------------------------------- draft comments */

export const DRAFT_COMMENT_MAX = 2000;
/** A draft holds at most this many comments; more are refused. */
export const DRAFT_COMMENTS_PER_DRAFT_MAX = 500;

export const draftCommentInputSchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1, { error: 'Write a comment first' })
    .max(DRAFT_COMMENT_MAX, { error: `Comments can be up to ${DRAFT_COMMENT_MAX} characters` }),
});
