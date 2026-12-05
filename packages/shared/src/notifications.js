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
