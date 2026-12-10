import { z } from 'zod';
import { objectIdSchema } from './schemas.js';

/**
 * Client review links: a private link for someone without a SocialHub account (a client) to see
 * a workspace's upcoming posts and approve them or ask for changes. The link shows the posts
 * that were scheduled in the chosen period when it was made; it expires and can be revoked.
 * Feedback informs the team; it never publishes, cancels or changes a post by itself.
 */
export const CLIENT_REVIEW_DECISIONS = Object.freeze({
  APPROVED: 'APPROVED',
  CHANGES_REQUESTED: 'CHANGES_REQUESTED',
});

export const CLIENT_REVIEW_LIMITS = Object.freeze({
  /** Posts one link can show. */
  POSTS_MAX: 50,
  LABEL_MAX: 80,
  NAME_MAX: 80,
  COMMENT_MAX: 1000,
  /** Links of a workspace that may be active at once. */
  ACTIVE_LINKS_MAX: 20,
});

/** Which upcoming posts a link shows, and how long it works (days). */
export const CLIENT_REVIEW_PERIODS = Object.freeze([7, 14, 30]);

const days = z
  .number()
  .int()
  .refine((v) => CLIENT_REVIEW_PERIODS.includes(v), { error: 'Choose 7, 14 or 30 days' });

/** POST /client-review-links */
export const createClientReviewLinkSchema = z.strictObject({
  label: z
    .string()
    .trim()
    .min(1, { error: 'Say who the link is for' })
    .max(CLIENT_REVIEW_LIMITS.LABEL_MAX),
  /** Posts scheduled in the next this many days. */
  days: days.default(14),
  /** Only posts to these accounts. Without it: every account the person may use. */
  socialAccountIds: z.array(objectIdSchema).max(100).optional(),
  /** How long the link works. */
  expiresInDays: days.default(14),
});

/** POST /client-review/:token/feedback (public). */
export const clientFeedbackSchema = z
  .strictObject({
    jobId: objectIdSchema,
    decision: z.enum(Object.values(CLIENT_REVIEW_DECISIONS)),
    comment: z.string().trim().max(CLIENT_REVIEW_LIMITS.COMMENT_MAX).default(''),
    name: z.string().trim().min(1, { error: 'Write your name' }).max(CLIENT_REVIEW_LIMITS.NAME_MAX),
  })
  .refine((v) => v.decision !== CLIENT_REVIEW_DECISIONS.CHANGES_REQUESTED || v.comment, {
    error: 'Say what should change',
    path: ['comment'],
  });

/** A review link token in a URL: 43 URL-safe characters (32 random bytes). */
export const clientReviewTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,64}$/);
