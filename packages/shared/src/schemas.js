/**
 * Request validation schemas shared by the API (authoritative) and the web
 * app (instant form feedback). All object schemas are strict: unknown keys
 * are rejected, which also blocks MongoDB operator injection via bodies.
 */
import { z } from 'zod';
import { ASSIGNABLE_ROLES } from './roles.js';
import { whatsappSchema } from './whatsapp.js';
import {
  ACCOUNT_ACCESS_MODES,
  ACCOUNT_SORTS,
  CONNECTION_STATUS,
  PUBLISHING_STATUS,
  SOCIAL_PLATFORMS,
  SOCIAL_PROVIDERS,
} from './enums.js';

export const LIMITS = Object.freeze({
  NAME_MAX: 80,
  PASSWORD_MIN: 8,
  /** bcrypt only uses the first 72 bytes of input, so longer secrets are rejected rather than silently truncated. */
  PASSWORD_MAX_BYTES: 72,
  WORKSPACE_NAME_MIN: 2,
  WORKSPACE_NAME_MAX: 60,
  SLUG_MIN: 3,
  SLUG_MAX: 48,
  PAGE_SIZE_MAX: 100,
  ACCOUNT_ACCESS_MAX: 500,
  /** Maximum items in one bulk request (accounts, members, connections). */
  BULK_MAX: 200,
  /** Posting schedule: at most this many weekly posting times (8 a day). */
  POSTING_SLOTS_MAX: 56,
});

export const RESERVED_SLUGS = Object.freeze([
  'api',
  'app',
  'admin',
  'auth',
  'login',
  'logout',
  'register',
  'signup',
  'invite',
  'invitations',
  'onboarding',
  'settings',
  'account',
  'new',
  'w',
  'www',
  'help',
  'support',
  'static',
  'assets',
]);

const byteLength = (value) => new TextEncoder().encode(value).length;

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, { error: 'Invalid identifier' });

export const emailSchema = z
  .string({ error: 'Email is required' })
  .trim()
  .toLowerCase()
  .max(254, { error: 'Email is too long' })
  .pipe(z.email({ error: 'Enter a valid email address' }));

export const passwordSchema = z
  .string({ error: 'Password is required' })
  .min(LIMITS.PASSWORD_MIN, { error: `Use at least ${LIMITS.PASSWORD_MIN} characters` })
  .refine((v) => byteLength(v) <= LIMITS.PASSWORD_MAX_BYTES, {
    error: `Use at most ${LIMITS.PASSWORD_MAX_BYTES} characters`,
  })
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), {
    error: 'Include at least one letter and one number',
  });

export const personNameSchema = z
  .string({ error: 'Name is required' })
  .trim()
  .min(1, { error: 'Name is required' })
  .max(LIMITS.NAME_MAX, { error: `Use at most ${LIMITS.NAME_MAX} characters` });

/* ------------------------------------------------------------------ auth */

export const registerSchema = z.strictObject({
  name: personNameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.strictObject({
  email: emailSchema,
  // Do not apply the password policy on login: legacy/other policies must still be able to sign in.
  password: z
    .string({ error: 'Password is required' })
    .min(1, { error: 'Password is required' })
    .max(1024),
});

export const forgotPasswordSchema = z.strictObject({
  email: emailSchema,
});

export const resetPasswordSchema = z.strictObject({
  token: z.string().min(20).max(256),
  password: passwordSchema,
});

export const updateProfileSchema = z.strictObject({
  name: personNameSchema,
});

export const changePasswordSchema = z
  .strictObject({
    currentPassword: z.string().min(1, { error: 'Current password is required' }).max(1024),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    error: 'New password must be different from the current password',
    path: ['newPassword'],
  });

/* ------------------------------------------------------------- workspaces */

export function isValidTimeZone(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(LIMITS.SLUG_MIN, { error: `Use at least ${LIMITS.SLUG_MIN} characters` })
  .max(LIMITS.SLUG_MAX, { error: `Use at most ${LIMITS.SLUG_MAX} characters` })
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    error: 'Use lowercase letters, numbers and single hyphens',
  })
  .refine((v) => !RESERVED_SLUGS.includes(v), { error: 'This URL is reserved' });

export const workspaceNameSchema = z
  .string({ error: 'Workspace name is required' })
  .trim()
  .min(LIMITS.WORKSPACE_NAME_MIN, { error: `Use at least ${LIMITS.WORKSPACE_NAME_MIN} characters` })
  .max(LIMITS.WORKSPACE_NAME_MAX, { error: `Use at most ${LIMITS.WORKSPACE_NAME_MAX} characters` });

export const timeZoneSchema = z
  .string()
  .trim()
  .refine(isValidTimeZone, { error: 'Choose a valid time zone' });

export const createWorkspaceSchema = z.strictObject({
  name: workspaceNameSchema,
  slug: slugSchema.optional(),
  timezone: timeZoneSchema.optional(),
});

/** Monday = 0 … Sunday = 6, as everywhere in SocialHub's calendar and best-time code. */
export const POSTING_WEEKDAYS = Object.freeze([0, 1, 2, 3, 4, 5, 6]);

/** One weekly posting time, in the workspace time zone: `{ weekday, time: 'HH:mm' }`. */
export const postingSlotSchema = z.strictObject({
  weekday: z.int().min(0).max(6),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: 'Use a time like 09:30' }),
});

const slotKey = (slot) => `${slot.weekday}-${slot.time}`;

/**
 * The workspace's weekly posting schedule. Duplicates are dropped and the slots are kept in
 * week order (Monday first, then by time), so the same schedule is always stored the same way.
 */
export const postingSlotsSchema = z
  .array(postingSlotSchema)
  .max(LIMITS.POSTING_SLOTS_MAX, {
    error: `Use at most ${LIMITS.POSTING_SLOTS_MAX} posting times`,
  })
  .transform((slots) =>
    [...new Map(slots.map((slot) => [slotKey(slot), slot])).values()].sort(
      (a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time),
    ),
  );

/** Limits of the brand kit (Settings › Brand kit). */
export const BRAND_KIT_LIMITS = Object.freeze({
  DESCRIPTION_MAX: 300,
  VOICE_MAX: 200,
  AVOID_MAX: 200,
  IMAGE_STYLE_MAX: 300,
  COLORS_MAX: 3,
  /** Search words AI posts use naturally (Facebook and Google search). */
  KEYWORDS_MAX: 200,
  /** The town or area the business serves, for local search and local hashtags. */
  LOCATION_MAX: 100,
  /** Hashtags added to every AI-written post (the first HASHTAGS_COUNT valid ones). */
  HASHTAGS_MAX: 200,
  HASHTAGS_COUNT: 5,
  /** Example posts whose style AI posts copy (style only, never the sentences). */
  EXAMPLE_POSTS_MAX: 5,
  EXAMPLE_POST_MAX: 1500,
  /** Largest logo, as stored (a data URL); about 110 KB of PNG or JPEG. */
  LOGO_MAX_CHARS: 150_000,
});

/** Where the logo goes on a stamped image, and how wide it is (share of the image width). */
export const BRAND_LOGO_POSITIONS = Object.freeze([
  'bottom-right',
  'bottom-left',
  'top-right',
  'top-left',
]);
export const BRAND_LOGO_SIZES = Object.freeze({ small: 0.14, medium: 0.2, large: 0.28 });

const brandText = (max) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters` })
    .default('');

/**
 * The workspace's brand kit: used by every AI feature so posts and images look and sound the
 * same. `imageStyle` is the signature look and background added to every AI image; `colors`
 * are hex colours images follow; `consistentLook` reuses one fixed seed so images come out alike
 * (the seed itself is chosen by the server). `examplePosts`, `keywords`, `location` and
 * `hashtags` shape every AI-written post: its style, its search words and its hashtags.
 */
export const brandKitSchema = z.strictObject({
  description: brandText(BRAND_KIT_LIMITS.DESCRIPTION_MAX),
  voice: brandText(BRAND_KIT_LIMITS.VOICE_MAX),
  avoid: brandText(BRAND_KIT_LIMITS.AVOID_MAX),
  imageStyle: brandText(BRAND_KIT_LIMITS.IMAGE_STYLE_MAX),
  keywords: brandText(BRAND_KIT_LIMITS.KEYWORDS_MAX),
  location: brandText(BRAND_KIT_LIMITS.LOCATION_MAX),
  /** Written as the person likes ("#Kota #RoyalPrime" or "Kota, RoyalPrime"). */
  hashtags: brandText(BRAND_KIT_LIMITS.HASHTAGS_MAX),
  /** Posts the business likes the style of; empty ones are left out. */
  examplePosts: z
    .array(
      z
        .string()
        .trim()
        .max(BRAND_KIT_LIMITS.EXAMPLE_POST_MAX, {
          error: `Use at most ${BRAND_KIT_LIMITS.EXAMPLE_POST_MAX} characters for each example post`,
        }),
    )
    .max(BRAND_KIT_LIMITS.EXAMPLE_POSTS_MAX, {
      error: `Use at most ${BRAND_KIT_LIMITS.EXAMPLE_POSTS_MAX} example posts`,
    })
    .transform((posts) => posts.filter(Boolean))
    .default([]),
  colors: z
    .array(
      z
        .string()
        .trim()
        .regex(/^#[0-9a-fA-F]{6}$/, { error: 'Use a colour like #1A2B3C' })
        .transform((v) => v.toUpperCase()),
    )
    .max(BRAND_KIT_LIMITS.COLORS_MAX, {
      error: `Use at most ${BRAND_KIT_LIMITS.COLORS_MAX} colours`,
    })
    .default([]),
  consistentLook: z.boolean().default(true),
  /** The logo stamped on images, as a PNG or JPEG data URL (empty: no logo). */
  logo: z
    .string()
    .max(BRAND_KIT_LIMITS.LOGO_MAX_CHARS, {
      error: 'The logo is too large. Use a file under 100 KB.',
    })
    .refine((v) => v === '' || /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(v), {
      error: 'The logo must be a PNG or JPEG image',
    })
    .default(''),
  logoPosition: z.enum(BRAND_LOGO_POSITIONS).default('bottom-right'),
  logoSize: z.enum(Object.keys(BRAND_LOGO_SIZES)).default('medium'),
  /** A border in the first brand colour around stamped images. */
  frame: z.boolean().default(false),
});

/**
 * Weekly themes: what kind of post each weekday is for (Monday = 0). "Plan my week" writes each
 * day's post to fit its theme. Days without a theme get a varied post.
 */
export const WEEKLY_THEME_MAX = 80;
export const WEEKLY_THEME_SUGGESTIONS = Object.freeze([
  'A practical tip',
  'Behind the scenes',
  'Product or service highlight',
  'Special offer',
  'Question for followers',
  'Customer story or review',
  'Meet the team',
  'Fun or seasonal post',
]);
export const weeklyThemesSchema = z
  .array(
    z.strictObject({
      weekday: z.int().min(0).max(6),
      theme: z
        .string()
        .trim()
        .min(1)
        .max(WEEKLY_THEME_MAX, { error: `Themes can be at most ${WEEKLY_THEME_MAX} characters` }),
    }),
  )
  .max(7)
  .refine((list) => new Set(list.map((t) => t.weekday)).size === list.length, {
    error: 'Each day can have one theme',
  })
  .transform((list) => [...list].sort((a, b) => a.weekday - b.weekday));

/**
 * "Property poster" (Design a picture): the details a real-estate poster shows, saved once per
 * workspace so every poster is ready without typing them again. Only drawn in the browser:
 * nothing here is sent to an AI provider.
 */
export const PROPERTY_POSTER_LIMITS = Object.freeze({
  /** Each headline line, the line under it and the call to action at the bottom. */
  LINE_MAX: 40,
  /** The project name and the short line under it, and the amenities title. */
  NAME_MAX: 30,
  FACT_MAX: 24,
  FACTS_MAX: 3,
  AMENITY_MAX: 26,
  AMENITIES_MAX: 7,
  BADGE_MAX: 30,
  BENEFIT_MAX: 40,
  BENEFITS_MAX: 3,
  REGISTRATION_MAX: 40,
  MARKETED_BY_MAX: 50,
  PHONE_MAX: 24,
  ADDRESS_MAX: 110,
});

/** One line of poster text: trimmed, with line breaks and repeated spaces made single spaces. */
const posterLine = (max) =>
  z
    .string()
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(z.string().max(max, { error: `Use at most ${max} characters` }))
    .default('');

const posterList = (item, max, noun) =>
  z
    .array(item)
    .max(max, { error: `Use at most ${max} ${noun}` })
    .default([]);

export const propertyPosterSchema = z.strictObject({
  /** The headline: the first line, and the second line in the accent colour. */
  headline: posterLine(PROPERTY_POSTER_LIMITS.LINE_MAX),
  headlineAccent: posterLine(PROPERTY_POSTER_LIMITS.LINE_MAX),
  /** A short line under the headline, such as PREMIUM VILLA TOWNSHIP. */
  tagline: posterLine(PROPERTY_POSTER_LIMITS.LINE_MAX),
  /** Shown with the logo in the top-left crest. */
  projectName: posterLine(PROPERTY_POSTER_LIMITS.NAME_MAX),
  projectTagline: posterLine(PROPERTY_POSTER_LIMITS.NAME_MAX),
  /** The RERA registration number (empty: no registration box). */
  registration: posterLine(PROPERTY_POSTER_LIMITS.REGISTRATION_MAX),
  /** Up to three key facts, such as "Plot size" and "30 ft × 40 ft"; empty ones are left out. */
  facts: posterList(
    z.strictObject({
      label: posterLine(PROPERTY_POSTER_LIMITS.FACT_MAX),
      value: posterLine(PROPERTY_POSTER_LIMITS.FACT_MAX),
    }),
    PROPERTY_POSTER_LIMITS.FACTS_MAX,
    'facts',
  ).transform((facts) => facts.filter((f) => f.label || f.value)),
  amenitiesTitle: posterLine(PROPERTY_POSTER_LIMITS.NAME_MAX),
  amenities: posterList(
    posterLine(PROPERTY_POSTER_LIMITS.AMENITY_MAX),
    PROPERTY_POSTER_LIMITS.AMENITIES_MAX,
    'amenities',
  ).transform((list) => list.filter(Boolean)),
  /** The round seal, such as "Limited villas available". */
  badge: posterLine(PROPERTY_POSTER_LIMITS.BADGE_MAX),
  /** Up to three selling points on the white band, such as "Easy payment plan". */
  benefits: posterList(
    posterLine(PROPERTY_POSTER_LIMITS.BENEFIT_MAX),
    PROPERTY_POSTER_LIMITS.BENEFITS_MAX,
    'selling points',
  ).transform((list) => list.filter(Boolean)),
  marketedBy: posterLine(PROPERTY_POSTER_LIMITS.MARKETED_BY_MAX),
  phone: posterLine(PROPERTY_POSTER_LIMITS.PHONE_MAX),
  address: posterLine(PROPERTY_POSTER_LIMITS.ADDRESS_MAX),
  /** The line at the very bottom, such as "Book your site visit today!". */
  cta: posterLine(PROPERTY_POSTER_LIMITS.LINE_MAX),
});

/**
 * How late a scheduled post may still go out (minutes after its planned time). A post that
 * would be later is held back and its author is told. `null`: always post it, however late.
 */
export const LATE_POST_LIMITS_MINUTES = Object.freeze([30, 60, 120, 360, 1440]);
export const DEFAULT_LATE_POST_LIMIT_MINUTES = 120;

export const updateWorkspaceSchema = z
  .strictObject({
    name: workspaceNameSchema.optional(),
    slug: slugSchema.optional(),
    timezone: timeZoneSchema.optional(),
    postingSlots: postingSlotsSchema.optional(),
    brandKit: brandKitSchema.optional(),
    /** Editors send drafts for review; owners and admins review and publish them. */
    approvalRequired: z.boolean().optional(),
    weeklyThemes: weeklyThemesSchema.optional(),
    /** Saved details of the "Property poster" design. */
    propertyPoster: propertyPosterSchema.optional(),
    /** The WhatsApp number and message for "Add WhatsApp link" in posts. */
    whatsapp: whatsappSchema.optional(),
    latePostLimitMinutes: z
      .number()
      .int()
      .refine((v) => LATE_POST_LIMITS_MINUTES.includes(v), {
        error: 'Choose one of the offered times',
      })
      .nullable()
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Provide at least one field to update' });

export const deleteWorkspaceSchema = z.strictObject({
  confirmation: z.string().min(1, { error: 'Type the workspace name to confirm' }),
  password: z.string().min(1, { error: 'Password is required' }).max(1024),
});

export const transferOwnershipSchema = z.strictObject({
  memberId: objectIdSchema,
  password: z.string().min(1, { error: 'Password is required' }).max(1024),
});

/* ------------------------------------------------------- members & invites */

export const assignableRoleSchema = z.enum(ASSIGNABLE_ROLES, { error: 'Choose a valid role' });

export const updateMemberRoleSchema = z.strictObject({
  role: assignableRoleSchema,
});

export const accountAccessSchema = z
  .strictObject({
    mode: z.enum(Object.values(ACCOUNT_ACCESS_MODES)),
    socialAccountIds: z.array(objectIdSchema).max(LIMITS.ACCOUNT_ACCESS_MAX).default([]),
  })
  .refine((v) => v.mode === ACCOUNT_ACCESS_MODES.SELECTED || v.socialAccountIds.length === 0, {
    error: 'Account list is only allowed when access mode is SELECTED',
    path: ['socialAccountIds'],
  });

export const createInvitationSchema = z.strictObject({
  email: emailSchema,
  role: assignableRoleSchema,
  /**
   * Social account access granted on acceptance (editors and viewers). When omitted, the new
   * member starts with no account access until an admin assigns some.
   */
  accountAccess: accountAccessSchema.optional(),
});

export const invitationTokenSchema = z.string().min(20).max(256);

/* ------------------------------------------------------ meta integration */

export const startMetaAuthorizationSchema = z.strictObject({
  provider: z.enum(Object.values(SOCIAL_PROVIDERS), { error: 'Choose Facebook or Instagram' }),
  /** Present when re-authorizing an existing connection. */
  connectionId: objectIdSchema.optional(),
});

/** Meta object ids are numeric strings. */
export const metaExternalIdSchema = z.string().regex(/^\d{1,32}$/, { error: 'Invalid account id' });

export const selectSocialAccountsSchema = z.strictObject({
  accounts: z
    .array(
      z.strictObject({
        platform: z.enum(Object.values(SOCIAL_PLATFORMS)),
        externalId: metaExternalIdSchema,
      }),
    )
    .min(1, { error: 'Select at least one account' })
    .max(LIMITS.ACCOUNT_ACCESS_MAX),
});

/* ------------------------------------------------------ account management */

const objectIdList = (max) => z.array(objectIdSchema).max(max).default([]);

const booleanQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

/** Listing / search of destinations (query string). */
export const socialAccountQuerySchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  platform: z.enum(Object.values(SOCIAL_PLATFORMS)).optional(),
  status: z.enum(Object.values(CONNECTION_STATUS)).optional(),
  readiness: z.enum(Object.values(PUBLISHING_STATUS)).optional(),
  attention: booleanQuery.optional(),
  connectionId: objectIdSchema.optional(),
  /** Only destinations carrying this workspace label. */
  label: objectIdSchema.optional(),
  /** Only destinations the requesting person starred (true) or did not star (false). */
  starred: booleanQuery.optional(),
  sort: z.enum(ACCOUNT_SORTS).default('name'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LIMITS.ACCOUNT_ACCESS_MAX)
    .default(LIMITS.ACCOUNT_ACCESS_MAX),
});

/** Cross-workspace listing adds an optional workspace filter. */
export const crossWorkspaceAccountQuerySchema = socialAccountQuerySchema.extend({
  workspaceId: objectIdSchema.optional(),
});

export const crossWorkspaceSummaryQuerySchema = z.strictObject({
  workspaceId: objectIdSchema.optional(),
});

/** Bulk actions on destinations. */
export const accountIdsSchema = z.strictObject({
  accountIds: z
    .array(objectIdSchema)
    .min(1, { error: 'Select at least one account' })
    .max(LIMITS.BULK_MAX),
});

/** Bulk synchronization of connections (all when omitted). */
export const syncConnectionsSchema = z.strictObject({
  connectionIds: z.array(objectIdSchema).min(1).max(LIMITS.BULK_MAX).optional(),
});

const nonEmptyNoOverlap = (a, b) => (value) => {
  if (value[a].length + value[b].length === 0) return false;
  const first = new Set(value[a]);
  return !value[b].some((v) => first.has(v));
};

/** Incremental change to one member's account access. */
export const memberAccountAccessPatchSchema = z
  .strictObject({
    add: objectIdList(LIMITS.ACCOUNT_ACCESS_MAX),
    remove: objectIdList(LIMITS.ACCOUNT_ACCESS_MAX),
  })
  .refine(nonEmptyNoOverlap('add', 'remove'), {
    error: 'Provide accounts to add or remove, and do not list one in both',
  });

/** Grant or revoke one account for several members. */
export const accountMembersPatchSchema = z
  .strictObject({
    grant: objectIdList(LIMITS.BULK_MAX),
    revoke: objectIdList(LIMITS.BULK_MAX),
  })
  .refine(nonEmptyNoOverlap('grant', 'revoke'), {
    error: 'Provide members to grant or revoke, and do not list one in both',
  });

/* ------------------------------------------------------------- pagination */

export const cursorPaginationSchema = z.strictObject({
  cursor: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.PAGE_SIZE_MAX).default(20),
});

/** Turn a ZodError into `{ field: message }` (first message per field) for form display. */
export function fieldErrorsFromIssues(issues) {
  const out = {};
  for (const issue of issues ?? []) {
    const key = issue.path?.length ? issue.path.join('.') : '_root';
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}
