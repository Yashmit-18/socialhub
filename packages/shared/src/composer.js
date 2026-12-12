/**
 * Composer domain: limits and request schemas shared by the API (authoritative) and the web
 * composer (instant feedback). See docs/COMPOSER_API_CONTRACT.md.
 *
 * These validate shape and SocialHub's own limits only. A draft may be incomplete, so no
 * platform rule (Instagram needs media, caption lengths per platform, …) blocks saving.
 */
import { z } from 'zod';
import { audienceSchema } from './audience.js';
import { SOCIAL_PLATFORMS } from './enums.js';
import { objectIdSchema } from './schemas.js';

export const MEDIA_KINDS = Object.freeze({ IMAGE: 'IMAGE', VIDEO: 'VIDEO' });

/** Lifecycle of a stored media asset. Only READY means the bytes are verified in storage. */
export const MEDIA_STATUS = Object.freeze({
  PENDING_UPLOAD: 'PENDING_UPLOAD',
  PROCESSING: 'PROCESSING',
  READY: 'READY',
  FAILED: 'FAILED',
});

export const CONTENT_PACKAGE_STATUS = Object.freeze({ DRAFT: 'DRAFT' });

export const HASHTAG_PLACEMENTS = Object.freeze({
  CAPTION: 'CAPTION',
  FIRST_COMMENT: 'FIRST_COMMENT',
});

/** MIME types SocialHub stores, per kind. */
export const MEDIA_MIME_TYPES = Object.freeze({
  [MEDIA_KINDS.IMAGE]: Object.freeze(['image/jpeg', 'image/png', 'image/gif']),
  [MEDIA_KINDS.VIDEO]: Object.freeze(['video/mp4', 'video/quicktime']),
});

export const COMPOSER_LIMITS = Object.freeze({
  /** Unicode code points. The largest platform caption figure (Facebook). */
  CAPTION_MAX: 63206,
  FIRST_COMMENT_MAX: 8000,
  HASHTAG_MAX_LENGTH: 100,
  HASHTAGS_MAX: 60,
  KEYWORD_MAX_LENGTH: 60,
  KEYWORDS_MAX: 25,
  ALT_TEXT_MAX: 1000,
  MEDIA_MAX_ITEMS: 20,
  TARGET_ACCOUNTS_MAX: 500,
  FILE_NAME_MAX: 255,
  /** Decimal units (1 MB = 1,000,000 bytes), like Meta's documented limits. */
  IMAGE_MAX_BYTES: 30 * 1000 * 1000,
  VIDEO_MAX_BYTES: 1000 * 1000 * 1000,
  /** Sanity bound on either side of a stored image or video, in pixels. */
  DIMENSION_MAX: 20000,
  PRESET_NAME_MAX: 40,
  PRESET_ACCOUNTS_MAX: 500,
  DRAFTS_PAGE_MAX: 100,
});

const L = COMPOSER_LIMITS;
const codePoints = (value) => [...value].length;
const folded = (value) => value.toLowerCase();
const uniqueBy = (key) => (list) => new Set(list.map(key)).size === list.length;

const text = (max, label) =>
  z.string({ error: `${label} must be text` }).refine((v) => codePoints(v) <= max, {
    error: `${label} can be at most ${max.toLocaleString('en-US')} characters`,
  });

export const hashtagSchema = z
  .string()
  .regex(/^[\p{L}\p{M}\p{N}_]+$/u, {
    error: 'Hashtags can only contain letters, numbers and underscores (without #)',
  })
  .refine((v) => codePoints(v) <= L.HASHTAG_MAX_LENGTH, {
    error: `Hashtags can be at most ${L.HASHTAG_MAX_LENGTH} characters`,
  });

export const keywordSchema = z
  .string()
  .trim()
  .min(1, { error: 'Keywords cannot be empty' })
  .refine((v) => codePoints(v) <= L.KEYWORD_MAX_LENGTH, {
    error: `Keywords can be at most ${L.KEYWORD_MAX_LENGTH} characters`,
  });

const platformCaptionsSchema = z
  .strictObject({
    [SOCIAL_PLATFORMS.FACEBOOK_PAGE]: text(L.CAPTION_MAX, 'Caption').optional(),
    [SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT]: text(L.CAPTION_MAX, 'Caption').optional(),
  })
  .default({});

/** Destinations: unique social account ids. Access is checked by the API. */
export const destinationIdsSchema = (max) =>
  z
    .array(objectIdSchema)
    .max(max)
    .refine(uniqueBy(folded), { error: 'Each account can only be listed once' });

const hashtagListSchema = z
  .array(hashtagSchema)
  .max(L.HASHTAGS_MAX, { error: `Use at most ${L.HASHTAGS_MAX} hashtags` })
  .refine(uniqueBy(folded), { error: 'Each hashtag can only be listed once' })
  .default([]);
const hashtagPlacementSchema = z
  .enum(Object.values(HASHTAG_PLACEMENTS))
  .default(HASHTAG_PLACEMENTS.CAPTION);
const keywordListSchema = z
  .array(keywordSchema)
  .max(L.KEYWORDS_MAX, { error: `Use at most ${L.KEYWORDS_MAX} keywords` })
  .refine(uniqueBy(folded), { error: 'Each keyword can only be listed once' })
  .default([]);

/**
 * PUT /composer-defaults: one person's "remember my settings" for new posts in a workspace.
 * Same rules as the matching draft fields, so anything saved here can be put in a draft.
 */
export const composerDefaultsSchema = z.strictObject({
  hashtags: hashtagListSchema,
  hashtagPlacement: hashtagPlacementSchema,
  keywords: keywordListSchema,
});

/** Create / full-save body of a draft (contract §4.1). Every field may be empty. */
export const contentPackageInputSchema = z.strictObject({
  caption: text(L.CAPTION_MAX, 'Caption').default(''),
  platformCaptions: platformCaptionsSchema,
  hashtags: hashtagListSchema,
  hashtagPlacement: hashtagPlacementSchema,
  keywords: keywordListSchema,
  firstComment: text(L.FIRST_COMMENT_MAX, 'First comment').default(''),
  media: z
    .array(
      z.strictObject({
        mediaId: objectIdSchema,
        altText: text(L.ALT_TEXT_MAX, 'Alt text').default(''),
      }),
    )
    .max(L.MEDIA_MAX_ITEMS, { error: `Attach at most ${L.MEDIA_MAX_ITEMS} files` })
    .refine(
      uniqueBy((m) => folded(m.mediaId)),
      { error: 'Each file can only be attached once' },
    )
    .default([]),
  targetAccountIds: destinationIdsSchema(L.TARGET_ACCOUNTS_MAX).default([]),
  /** Facebook Pages only: the places the post is meant for. `null` = everyone. */
  audience: audienceSchema,
  /**
   * Facebook Pages only: publish the post's one video as a Reel instead of a video post.
   * Instagram is unaffected (its single videos are always reels).
   */
  facebookReel: z.boolean({ error: 'facebookReel must be true or false' }).default(false),
  /**
   * Facebook Pages and Instagram: publish the post's one photo or video as a story (shown for
   * 24 hours) instead of a post. A story takes no text.
   */
  story: z.boolean({ error: 'story must be true or false' }).default(false),
});

/** PATCH body: a full save plus the version the editor last saw (optimistic concurrency). */
export const contentPackageUpdateSchema = contentPackageInputSchema.extend({
  version: z
    .number({ error: 'version is required' })
    .int()
    .min(1, { error: 'version is required' }),
});

/**
 * Where a draft is in review. No `review` at all: never sent for review (or the review ended
 * because the approved draft was edited afterwards).
 */
export const REVIEW_STATES = Object.freeze({
  PENDING: 'PENDING',
  CHANGES_REQUESTED: 'CHANGES_REQUESTED',
  APPROVED: 'APPROVED',
});
export const REVIEW_NOTE_MAX = 1000;

const reviewText = z
  .string()
  .trim()
  .max(REVIEW_NOTE_MAX, { error: `Write at most ${REVIEW_NOTE_MAX} characters` })
  .default('');

/** POST /content-packages/:id/review: send a draft for review, with an optional note. */
export const reviewRequestSchema = z.strictObject({ note: reviewText });

/** POST /content-packages/:id/review/decision: approve, or ask for changes (comment needed). */
export const reviewDecisionSchema = z
  .strictObject({
    decision: z.enum(['APPROVE', 'REQUEST_CHANGES'], {
      error: 'Choose approve or ask for changes',
    }),
    comment: reviewText,
    /** The draft version the reviewer read: a newer one answers 409, so nothing unread is approved. */
    version: z.number({ error: 'version is required' }).int().min(1),
  })
  .refine((v) => v.decision === 'APPROVE' || v.comment.length > 0, {
    error: 'Say what should change',
    path: ['comment'],
  });

export const contentPackageQuerySchema = z.strictObject({
  status: z.enum(Object.values(CONTENT_PACKAGE_STATUS)).default(CONTENT_PACKAGE_STATUS.DRAFT),
  /** Only drafts in this review state. */
  review: z.enum(Object.values(REVIEW_STATES)).optional(),
  /** Opaque value from a previous page's `nextCursor`. */
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(L.DRAFTS_PAGE_MAX).default(20),
});

/** Largest file SocialHub stores for a kind. */
export function mediaMaxBytes(kind) {
  return kind === MEDIA_KINDS.VIDEO ? L.VIDEO_MAX_BYTES : L.IMAGE_MAX_BYTES;
}

/** Request for an upload slot (contract §5.1). */
export const mediaUploadRequestSchema = z
  .strictObject({
    fileName: z
      .string()
      .trim()
      .min(1, { error: 'File name is required' })
      .max(L.FILE_NAME_MAX, { error: 'File name is too long' })
      // eslint-disable-next-line no-control-regex
      .refine((v) => !/[\u0000-\u001f\u007f/\\]/.test(v), { error: 'File name is not valid' }),
    kind: z.enum(Object.values(MEDIA_KINDS), { error: 'Choose an image or a video' }),
    mimeType: z.string().trim().toLowerCase().max(100),
    sizeBytes: z
      .number({ error: 'File size is required' })
      .int()
      .min(1, { error: 'The file is empty' }),
  })
  .superRefine((value, ctx) => {
    if (!MEDIA_MIME_TYPES[value.kind]?.includes(value.mimeType)) {
      ctx.addIssue({
        code: 'custom',
        path: ['mimeType'],
        message:
          value.kind === MEDIA_KINDS.VIDEO
            ? 'Videos must be MP4 or MOV'
            : 'Images must be JPEG, PNG or GIF',
      });
    }
    const max = mediaMaxBytes(value.kind);
    if (value.sizeBytes > max) {
      ctx.addIssue({
        code: 'custom',
        path: ['sizeBytes'],
        message: `${value.kind === MEDIA_KINDS.VIDEO ? 'Videos' : 'Images'} can be at most ${Math.round(max / 1e6).toLocaleString('en-US')} MB`,
      });
    }
  });

/* ---------------------------------------------------------------- media library */

/**
 * The media library: every picture and video of the workspace the member may see. A file no
 * draft uses is removed 24 hours after it was uploaded or created, unless someone keeps it
 * (`saved`).
 */
export const MEDIA_LIBRARY_PAGE_MAX = 60;
export const MEDIA_LIBRARY_SOURCES = Object.freeze({ AI: 'ai', UPLOAD: 'upload' });

/** GET /media (query string). Newest first; `cursor` is the last id of the page before. */
export const mediaLibraryQuerySchema = z.strictObject({
  kind: z.enum(Object.values(MEDIA_KINDS)).optional(),
  source: z.enum(Object.values(MEDIA_LIBRARY_SOURCES)).optional(),
  saved: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  q: z.string().trim().max(100).optional(),
  cursor: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(MEDIA_LIBRARY_PAGE_MAX).default(30),
});

/** PUT /media/:mediaId/saved: keep a file in the library (true) or let it go (false). */
export const mediaSavedSchema = z.strictObject({ saved: z.boolean() });

export const accountPresetNameSchema = z
  .string({ error: 'Enter a name for the preset' })
  .transform((v) => v.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(1, { error: 'Enter a name for the preset' })
      .max(L.PRESET_NAME_MAX, { error: `Use ${L.PRESET_NAME_MAX} characters or fewer` }),
  );

/** A named set of social accounts (contract §6). */
export const accountPresetSchema = z.strictObject({
  name: accountPresetNameSchema,
  socialAccountIds: destinationIdsSchema(L.PRESET_ACCOUNTS_MAX).min(1, {
    error: 'Select at least one account',
  }),
});

/** Hashtag sets: named groups of hashtags, added to a post with one click (GET/POST /hashtag-sets). */
export const HASHTAG_SET_LIMITS = Object.freeze({ NAME_MAX: 40, TAGS_MAX: 30, MAX: 50 });

const hashtagSetFields = {
  name: z
    .string({ error: 'Give the set a name' })
    .trim()
    .min(1, { error: 'Give the set a name' })
    .refine((v) => codePoints(v) <= HASHTAG_SET_LIMITS.NAME_MAX, {
      error: `The name can be at most ${HASHTAG_SET_LIMITS.NAME_MAX} characters`,
    }),
  hashtags: z
    .array(hashtagSchema)
    .min(1, { error: 'Add at least one hashtag' })
    .max(HASHTAG_SET_LIMITS.TAGS_MAX, {
      error: `Use at most ${HASHTAG_SET_LIMITS.TAGS_MAX} hashtags`,
    })
    .refine(uniqueBy(folded), { error: 'Each hashtag can only be listed once' }),
};

export const hashtagSetSchema = z.strictObject(hashtagSetFields);

/** PATCH body: any of the fields, at least one. */
export const hashtagSetUpdateSchema = z
  .strictObject({
    name: hashtagSetFields.name.optional(),
    hashtags: hashtagSetFields.hashtags.optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    error: 'Nothing to change',
  });

/** Saved captions (GET/POST /caption-templates, PATCH/DELETE /caption-templates/:id). */
export const CAPTION_TEMPLATE_LIMITS = Object.freeze({
  NAME_MAX: 60,
  /** Long enough for any real caption; a saved caption is reused, not a whole article. */
  TEXT_MAX: 5000,
  /** Per workspace. */
  MAX: 200,
});

const T = CAPTION_TEMPLATE_LIMITS;

const captionTemplateFields = {
  name: z
    .string({ error: 'Give the caption a name' })
    .trim()
    .min(1, { error: 'Give the caption a name' })
    .refine((v) => codePoints(v) <= T.NAME_MAX, {
      error: `The name can be at most ${T.NAME_MAX} characters`,
    }),
  caption: text(T.TEXT_MAX, 'Caption').refine((v) => v.trim().length > 0, {
    error: 'Write the caption to save',
  }),
};

export const captionTemplateSchema = z.strictObject({
  ...captionTemplateFields,
  hashtags: hashtagListSchema,
});

/** PATCH body: any of the fields, at least one (no defaults: a missing field stays as it is). */
export const captionTemplateUpdateSchema = z
  .strictObject({
    name: captionTemplateFields.name.optional(),
    caption: captionTemplateFields.caption.optional(),
    hashtags: hashtagListSchema.unwrap().optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    error: 'Nothing to change',
  });
