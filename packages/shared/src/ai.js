/**
 * AI providers (docs/AI_PROVIDERS.md): the vocabulary and request schemas shared by the API
 * (authoritative) and the web app.
 *
 * A workspace brings its own API key for Anthropic, OpenAI or Google Gemini, and that provider
 * bills the owner of the key. SocialHub stores the key encrypted and afterwards shows only its
 * last four characters. SocialHub saves keys, tests the connection, lists models and counts
 * usage. Writing help ("Improve with AI", group versions) sends the text a person asks it to
 * work on, and only when they press the button.
 *
 * Every exported name says AI (`AI_…`, `ai…` or `…Ai…`), so nothing here can collide with the
 * other modules that index.js re-exports.
 */
import { z } from 'zod';
import { BRAND_KIT_LIMITS, objectIdSchema } from './schemas.js';

/** The providers a workspace can save a key for. Stored on configs, executions and usage. */
export const AI_PROVIDERS = Object.freeze({
  ANTHROPIC: 'ANTHROPIC',
  OPENAI: 'OPENAI',
  GEMINI: 'GEMINI',
});

/** Every provider, in the order they are shown. */
export const AI_PROVIDER_LIST = Object.freeze([
  AI_PROVIDERS.ANTHROPIC,
  AI_PROVIDERS.OPENAI,
  AI_PROVIDERS.GEMINI,
]);

/** How a provider is written in a URL (`/ai/providers/anthropic`). */
export const AI_PROVIDER_SLUGS = Object.freeze({
  ANTHROPIC: 'anthropic',
  OPENAI: 'openai',
  GEMINI: 'gemini',
});

/** Provider names as shown to people. */
export const AI_PROVIDER_LABELS = Object.freeze({
  ANTHROPIC: 'Anthropic',
  OPENAI: 'OpenAI',
  GEMINI: 'Google Gemini',
});

// A Map, not an object lookup: "constructor" or "__proto__" in a URL must not resolve to anything.
const PROVIDER_BY_SLUG = new Map(
  Object.entries(AI_PROVIDER_SLUGS).map(([provider, slug]) => [slug, provider]),
);

/** The provider a URL slug stands for, or null for anything that is not exactly a known slug. */
export const aiProviderFromSlug = (slug) => PROVIDER_BY_SLUG.get(slug) ?? null;

/**
 * AI_MODE on the server: the operator's switch for every AI feature.
 *  - DISABLED: AI routes answer 503 AI_DISABLED and no provider is contacted (the default).
 *  - SIMULATED: development only. A built-in fake provider answers, every result is labelled
 *    simulated, no provider is contacted and saved keys are not used.
 *  - LIVE: workspaces can save their own keys, and those providers are called.
 */
export const AI_MODES = Object.freeze({
  DISABLED: 'DISABLED',
  SIMULATED: 'SIMULATED',
  LIVE: 'LIVE',
});

/**
 * What the last connection test says about a saved key. UNTESTED: saved or replaced and not
 * tested since. VALID: the last test passed. INVALID: the provider rejected the key or what it
 * may do. ERROR: the last test failed for another reason (a limit, an outage, the model).
 */
export const AI_PROVIDER_CONFIG_STATUS = Object.freeze({
  UNTESTED: 'UNTESTED',
  VALID: 'VALID',
  INVALID: 'INVALID',
  ERROR: 'ERROR',
});

/** Outcome of one recorded AI call. */
export const AI_EXECUTION_STATUS = Object.freeze({
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
});

/**
 * What asked for an AI call. Only CONNECTION_TEST is used so far; STUDIO and WORKFLOW are
 * reserved for the AI features that come next, so recorded calls keep one vocabulary.
 */
export const AI_EXECUTION_SOURCES = Object.freeze({
  CONNECTION_TEST: 'CONNECTION_TEST',
  /** "Improve with AI" in the composer: a better caption, hashtags and keywords. */
  CAPTION_ASSIST: 'CAPTION_ASSIST',
  /** A version of a post written for one Facebook Group (manual sharing task). */
  GROUP_VERSION: 'GROUP_VERSION',
  /** "Get post ideas" in the composer: ready-to-edit post ideas for the business. */
  POST_IDEAS: 'POST_IDEAS',
  /** "Create image with AI" in the composer: one image for a post. */
  IMAGE_CREATE: 'IMAGE_CREATE',
  /** "Create image with AI": the person's short idea written out as a detailed description. */
  IMAGE_PROMPT: 'IMAGE_PROMPT',
  /** "Plan my week": posts for the coming posting times, written when the person asks. */
  WEEK_PLAN: 'WEEK_PLAN',
  /** "Translate" in the composer: the caption in another language. */
  TRANSLATE: 'TRANSLATE',
  /** "Review to post": a thank-you post from a customer's review. */
  REVIEW_POST: 'REVIEW_POST',
  /** Brand kit "Learn from these posts": brand kit suggestions from example posts. */
  BRAND_STYLE: 'BRAND_STYLE',
  /** "Make a video with Google Flow": a video prompt the person pastes into Google Flow. */
  VIDEO_PROMPT: 'VIDEO_PROMPT',
  VIDEO_SCENES: 'VIDEO_SCENES',
  STUDIO: 'STUDIO',
  WORKFLOW: 'WORKFLOW',
});

/** The two steps of a connection test: list the models, then one tiny generation. */
export const AI_TEST_STAGES = Object.freeze({
  MODELS: 'MODELS',
  GENERATION: 'GENERATION',
});

/** Why a provider stopped writing, in one vocabulary for all providers. */
export const AI_FINISH_REASONS = Object.freeze({
  STOP: 'STOP',
  /** The output-token cap was reached. */
  LENGTH: 'LENGTH',
  CONTENT_BLOCKED: 'CONTENT_BLOCKED',
  OTHER: 'OTHER',
});

/**
 * Why an AI call failed, in one vocabulary for all providers. Machine-readable; the sentences
 * shown to people are written by the API.
 */
export const AI_ERROR_KINDS = Object.freeze({
  /** The provider did not accept the key. */
  AUTH: 'AUTH',
  /** The key is not allowed to use this model or feature. */
  PERMISSION: 'PERMISSION',
  RATE_LIMITED: 'RATE_LIMITED',
  /** The provider account has no credit left or reached its spending limit. */
  QUOTA_EXHAUSTED: 'QUOTA_EXHAUSTED',
  OVERLOADED: 'OVERLOADED',
  TIMEOUT: 'TIMEOUT',
  INVALID_REQUEST: 'INVALID_REQUEST',
  MODEL_NOT_FOUND: 'MODEL_NOT_FOUND',
  /** The provider answered, but declined or blocked the content. */
  CONTENT_BLOCKED: 'CONTENT_BLOCKED',
  /** The network or the provider failed for a moment. */
  TRANSIENT: 'TRANSIENT',
  UNKNOWN: 'UNKNOWN',
});

/** Kinds where the same request may succeed a moment later. Nothing else is retried. */
export const AI_RETRYABLE_ERROR_KINDS = Object.freeze([
  AI_ERROR_KINDS.RATE_LIMITED,
  AI_ERROR_KINDS.OVERLOADED,
  AI_ERROR_KINDS.TIMEOUT,
  AI_ERROR_KINDS.TRANSIENT,
]);

/** API error codes added by AI (same envelope as every other error). */
export const AI_API_ERRORS = Object.freeze({
  /** 503: AI_MODE is off on this server. */
  AI_DISABLED: 'AI_DISABLED',
  /** 404: the workspace has no key saved for this provider. */
  AI_PROVIDER_NOT_CONFIGURED: 'AI_PROVIDER_NOT_CONFIGURED',
  /** 502: the provider refused the call or could not be reached. */
  AI_PROVIDER_ERROR: 'AI_PROVIDER_ERROR',
});

/** `error.details.reason` of a 409 from an AI route. */
export const AI_CONFLICT_REASONS = Object.freeze({
  /** The provider is switched off for this workspace. */
  PROVIDER_DISABLED: 'PROVIDER_DISABLED',
  /** The stored key can no longer be decrypted. It has to be saved again. */
  KEY_UNREADABLE: 'KEY_UNREADABLE',
  /** No provider with a key, switched on and with a default model: nothing can write. */
  NO_PROVIDER_READY: 'NO_PROVIDER_READY',
  /** The provider answered, but not with what was asked for. */
  UNUSABLE_ANSWER: 'UNUSABLE_ANSWER',
  /** A group version is only written for a task that is still to be shared. */
  TASK_NOT_OPEN: 'TASK_NOT_OPEN',
  /** The workspace created as many images today as this server allows (AI_IMAGES_PER_DAY). */
  DAILY_IMAGE_LIMIT: 'DAILY_IMAGE_LIMIT',
  /** Creating images needs a key that is switched on (Gemini, or OpenAI for ChatGPT pictures). */
  NO_IMAGE_PROVIDER: 'NO_IMAGE_PROVIDER',
});

export const AI_ACTIVITY_ACTIONS = Object.freeze({
  PROVIDER_KEY_SAVED: 'ai_provider.key_saved',
  PROVIDER_KEY_REPLACED: 'ai_provider.key_replaced',
  PROVIDER_KEY_REMOVED: 'ai_provider.key_removed',
  PROVIDER_DEFAULT_MODEL_CHANGED: 'ai_provider.default_model_changed',
  /** Recorded so that a provider is never switched off or on without a trace. */
  PROVIDER_ENABLED_CHANGED: 'ai_provider.enabled_changed',
});

export const AI_LIMITS = Object.freeze({
  API_KEY_MIN: 20,
  API_KEY_MAX: 512,
  /** How many characters from the end of a key stay readable, to tell saved keys apart. */
  KEY_LAST4: 4,
  MODEL_ID_MAX: 128,
  EXECUTIONS_PAGE_MAX: 100,
  /** Longest provider error message that is stored or shown. */
  ERROR_MESSAGE_MAX: 240,
  /** Output cap of the one generation a connection test makes. */
  CONNECTION_TEST_MAX_OUTPUT_TOKENS: 256,
  /** Longest text sent for "Improve with AI" or a group version (characters). */
  ASSIST_TEXT_MAX: 5000,
  /** Output cap of one writing-help answer. Generous: some models think before answering. */
  ASSIST_MAX_OUTPUT_TOKENS: 8192,
  ASSIST_HASHTAGS_MAX: 8,
  ASSIST_KEYWORDS_MAX: 8,
  ASSIST_TIPS_MAX: 3,
  /** How many post ideas one request may ask for. */
  ASSIST_IDEAS_MIN: 3,
  ASSIST_IDEAS_MAX: 10,
  /** Longest description of what the ideas should be about. */
  ASSIST_TOPIC_MAX: 500,
  /** Longest description of an image to create. */
  IMAGE_DESCRIPTION_MAX: 1000,
  /** How many posts "Plan my week" writes in one request (one per posting time). */
  WEEK_PLAN_POSTS_MAX: 14,
  /** Longest label of one posting time sent with it ("Tuesday 9 December, 10:00"). */
  WEEK_PLAN_TIME_LABEL_MAX: 60,
  /** Longest page name or group detail passed along. */
  ASSIST_LABEL_MAX: 120,
});

const L = AI_LIMITS;

/**
 * The usage month a moment falls in, as `YYYY-MM`. Always the UTC month, whatever the
 * workspace's time zone, so the server and every browser count a call in the same month.
 */
export const aiCurrentPeriod = (now = new Date()) => now.toISOString().slice(0, 7);

/* ---------------------------------------------------------------- schemas */

/** A provider as written in a URL. */
export const aiProviderSlugSchema = z.enum(Object.values(AI_PROVIDER_SLUGS), {
  error: 'Unknown AI provider',
});

/**
 * Route params of `/ai/providers/:provider`. Not strict: the same params also carry the
 * workspace id, which the workspace router has already checked.
 */
export const aiProviderParamsSchema = z.object({ provider: aiProviderSlugSchema });

/** A model id as providers write them (letters, digits and `. _ : -`), never a path or a URL. */
export const aiModelIdSchema = z
  .string()
  .trim()
  .min(1, { error: 'Choose a model' })
  .max(L.MODEL_ID_MAX)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, { error: 'This model id is not valid' });

/**
 * A provider API key as pasted: white space around it is trimmed, and anything but printable
 * ASCII inside it is refused. Providers change their key formats, so no prefix is checked
 * here; whether a key works is for the connection test to say.
 */
export const aiApiKeySchema = z
  .string({ error: 'API key is required' })
  .trim()
  .min(L.API_KEY_MIN, { error: 'This does not look like an API key' })
  .max(L.API_KEY_MAX, { error: 'This key is too long' })
  .regex(/^[\x21-\x7E]+$/, { error: 'The key must not contain spaces or line breaks' });

const confirmPassword = z.string().min(1, { error: 'Password is required' }).max(1024);

/**
 * PUT /ai/providers/:provider: save or replace the workspace's key for that provider. Needs
 * the person's password and their explicit acknowledgement of what is sent to the provider
 * and who is billed; the acknowledgement is recorded with the key.
 */
export const saveAiProviderKeySchema = z.strictObject({
  apiKey: aiApiKeySchema,
  password: confirmPassword,
  acknowledgeDataSharing: z.literal(true, {
    error: 'Confirm that you understand what is sent to the provider',
  }),
});

/**
 * PATCH /ai/providers/:provider: the default model (null clears it) and the on/off switch.
 * There is no key field on purpose: a key in this body is refused, so a key can only arrive
 * through the password-confirmed save.
 */
export const updateAiProviderSchema = z
  .strictObject({
    defaultModel: aiModelIdSchema.nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Provide at least one field to update' });

/** DELETE /ai/providers/:provider: removing a key needs the person's password. */
export const removeAiProviderKeySchema = z.strictObject({
  password: confirmPassword,
});

/** POST /ai/providers/:provider/test. Without `model`, the provider's default model is tested. */
export const testAiProviderSchema = z.strictObject({
  model: aiModelIdSchema.optional(),
});

/** What "Improve with AI" aims for. */
export const AI_ASSIST_GOALS = Object.freeze({
  REACH: 'REACH',
  ENGAGEMENT: 'ENGAGEMENT',
  SALES: 'SALES',
});

const assistLabel = z.string().trim().max(L.ASSIST_LABEL_MAX).optional();

/**
 * POST /ai/assist/caption: the caption to improve, what it should achieve, and the context
 * that helps (the platform, the Page's name, keywords the person already chose). Only this is
 * sent to the provider.
 */
/**
 * Points of the composer's post score that "Fix with AI" can fix in the text (the score's check
 * ids). The server turns each into a fixed instruction; no free text is sent for them.
 */
export const AI_CAPTION_FIXES = Object.freeze([
  'opening',
  'search',
  'action',
  'bait',
  'length',
  'readable',
  'emojis',
]);

export const aiCaptionAssistSchema = z.strictObject({
  caption: z
    .string()
    .trim()
    .min(1, { error: 'Write a caption first' })
    .max(L.ASSIST_TEXT_MAX, { error: `Use at most ${L.ASSIST_TEXT_MAX} characters` }),
  goal: z.enum(Object.values(AI_ASSIST_GOALS)).default(AI_ASSIST_GOALS.REACH),
  platform: z.enum(['FACEBOOK_PAGE', 'INSTAGRAM_ACCOUNT']).default('FACEBOOK_PAGE'),
  pageName: assistLabel,
  keywords: z.array(z.string().trim().min(1).max(60)).max(25).default([]),
  /** "Fix with AI" on the post score: fix only these points, keeping the rest of the text. */
  fix: z
    .array(z.enum(AI_CAPTION_FIXES))
    .max(AI_CAPTION_FIXES.length)
    .transform((list) => [...new Set(list)])
    .default([]),
});

/**
 * POST /ai/assist/ideas: post ideas for the business. Only the topic the person typed, the
 * goal, the platform and the Page name are sent to the provider.
 */
export const aiPostIdeasSchema = z.strictObject({
  topic: z
    .string()
    .trim()
    .max(L.ASSIST_TOPIC_MAX, { error: `Use at most ${L.ASSIST_TOPIC_MAX} characters` })
    .default(''),
  goal: z.enum(Object.values(AI_ASSIST_GOALS)).default(AI_ASSIST_GOALS.REACH),
  platform: z.enum(['FACEBOOK_PAGE', 'INSTAGRAM_ACCOUNT']).default('FACEBOOK_PAGE'),
  pageName: assistLabel,
  count: z.int().min(L.ASSIST_IDEAS_MIN).max(L.ASSIST_IDEAS_MAX).default(6),
});

/**
 * Languages the AI can translate a caption into, or write Plan my week in (code → name). Indian
 * languages first: most SocialHub businesses post for Indian audiences.
 */
export const AI_LANGUAGES = Object.freeze({
  hi: 'Hindi',
  mr: 'Marathi',
  gu: 'Gujarati',
  bn: 'Bengali',
  ta: 'Tamil',
  te: 'Telugu',
  kn: 'Kannada',
  ml: 'Malayalam',
  pa: 'Punjabi',
  ur: 'Urdu',
  en: 'English',
  ar: 'Arabic',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
});
const languageSchema = z.enum(Object.keys(AI_LANGUAGES), { error: 'Choose a language' });

/**
 * POST /ai/assist/week ("Plan my week"): one post for each coming posting time. Sent to the
 * provider: the notes typed here, the goal, the Page name, the brand kit, the day and time of
 * each post, and (unless switched off) the first lines of the workspace's latest posts so the
 * new ones do not repeat them. Nothing is saved or published by this request.
 */
export const aiWeekPlanSchema = z.strictObject({
  notes: z
    .string()
    .trim()
    .max(L.ASSIST_TOPIC_MAX, { error: `Use at most ${L.ASSIST_TOPIC_MAX} characters` })
    .default(''),
  goal: z.enum(Object.values(AI_ASSIST_GOALS)).default(AI_ASSIST_GOALS.REACH),
  pageName: assistLabel,
  times: z
    .array(z.string().trim().min(1).max(L.WEEK_PLAN_TIME_LABEL_MAX))
    .min(1, { error: 'There is no free posting time to plan' })
    .max(L.WEEK_PLAN_POSTS_MAX, { error: `Plan at most ${L.WEEK_PLAN_POSTS_MAX} posts at once` }),
  avoidRecent: z.boolean().default(true),
  /** Write every post in this language (empty: the language of the notes, or English). */
  language: languageSchema.optional(),
  /** The weekly theme of each time, in the same order (empty: no theme). */
  themes: z.array(z.string().trim().max(80)).max(L.WEEK_PLAN_POSTS_MAX).default([]),
});

/** POST /ai/assist/translate: the caption, in another language. Only the caption is sent. */
export const aiTranslateSchema = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1, { error: 'Write a caption first' })
    .max(L.ASSIST_TEXT_MAX, { error: `Use at most ${L.ASSIST_TEXT_MAX} characters` }),
  language: languageSchema,
});

/**
 * "Make a video with Google Flow": the AI writes a prompt for Google's video model (Veo), which
 * the person pastes into Google Flow themselves. SocialHub never contacts Flow.
 */
export const AI_VIDEO_PROMPT_LIMITS = Object.freeze({
  IDEA_MAX: 500,
  SPEECH_MAX: 150,
  PROMPT_MAX: 2000,
});

/** Tall for Reels and Stories, wide for the feed and YouTube. */
export const AI_VIDEO_SHAPES = Object.freeze(['9:16', '16:9']);

/** What the video sounds like (Veo makes the sound with the picture). */
export const AI_VIDEO_SOUNDS = Object.freeze(['ambient', 'music', 'voice', 'none']);

/**
 * POST /ai/assist/video-prompt: the person's idea → one detailed video prompt. Only the idea,
 * the caption (as context), the Page name and the brand kit's text are sent.
 */
export const aiVideoPromptSchema = z
  .strictObject({
    idea: z
      .string()
      .trim()
      .min(1, { error: 'Say what the video should show' })
      .max(AI_VIDEO_PROMPT_LIMITS.IDEA_MAX, {
        error: `Use at most ${AI_VIDEO_PROMPT_LIMITS.IDEA_MAX} characters`,
      }),
    caption: z.string().trim().max(L.ASSIST_TEXT_MAX).optional(),
    pageName: assistLabel,
    shape: z.enum(AI_VIDEO_SHAPES).default('9:16'),
    sound: z.enum(AI_VIDEO_SOUNDS).default('ambient'),
    /** With sound "voice": the words the voice says, exactly. */
    speech: z
      .string()
      .trim()
      .max(AI_VIDEO_PROMPT_LIMITS.SPEECH_MAX, {
        error: `Use at most ${AI_VIDEO_PROMPT_LIMITS.SPEECH_MAX} characters`,
      })
      .optional(),
    useBrandStyle: z.boolean().default(true),
  })
  .refine((body) => body.sound !== 'voice' || Boolean(body.speech), {
    error: 'Write what the voice says',
    path: ['speech'],
  });

const VIDEO_SHAPE_LINES = Object.freeze({
  '9:16': 'Vertical 9:16 video for Reels: keep the main subject in the centre of the frame.',
  '16:9': 'Wide 16:9 video.',
});

const VIDEO_SOUND_LINES = Object.freeze({
  ambient: 'Audio: natural sounds of the scene only, no music and no speech.',
  music: 'Audio: soft background music that fits the mood, no singing and no speech.',
  none: 'Audio: quiet natural sound only, no music and no speech.',
});

/**
 * The prompt for Google Flow: the scene (written by the AI, or by the browser without one),
 * then fixed lines for the shape, the sound and "no text on screen", so these are always there
 * whatever the scene says. One paragraph, ready to paste.
 */
export function composeVideoPrompt({ scene, shape = '9:16', sound = 'ambient', speech = '' }) {
  const words = String(speech ?? '')
    .replace(/["“”]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  const audio =
    sound === 'voice' && words
      ? `Audio: a warm, clear voice-over says exactly: "${words}" No other speech, soft background sound.`
      : (VIDEO_SOUND_LINES[sound] ?? VIDEO_SOUND_LINES.ambient);
  const text = [
    String(scene ?? '')
      .replace(/\s+/g, ' ')
      .trim(),
    VIDEO_SHAPE_LINES[shape] ?? VIDEO_SHAPE_LINES['9:16'],
    audio,
    'No on-screen text, captions, subtitles, logos or watermarks.',
  ]
    .filter(Boolean)
    .join(' ');
  return [...text].slice(0, AI_VIDEO_PROMPT_LIMITS.PROMPT_MAX).join('');
}

/**
 * "Make an AI video" (added 2026-12-12): the AI plans the scenes of a short video, each scene
 * gets a free AI picture, and the browser animates the pictures into an MP4 (camera moves,
 * text, logo, music). No paid video model is used.
 */
export const AI_VIDEO_SCENE_LIMITS = Object.freeze({
  SCENES_MIN: 3,
  SCENES_MAX: 6,
  SCENES_DEFAULT: 4,
  PICTURE_MAX: 700,
  LABEL_MAX: 30,
  HEADLINE_MAX: 50,
  CTA_MAX: 32,
});

/** POST /ai/assist/video-scenes: the idea → the scenes (picture descriptions and labels). */
export const aiVideoScenesSchema = z.strictObject({
  idea: z
    .string()
    .trim()
    .min(3, { error: 'Say what the video should show' })
    .max(AI_VIDEO_PROMPT_LIMITS.IDEA_MAX, {
      error: `Use at most ${AI_VIDEO_PROMPT_LIMITS.IDEA_MAX} characters`,
    }),
  caption: z.string().trim().max(L.ASSIST_TEXT_MAX).optional(),
  pageName: assistLabel,
  scenes: z
    .number()
    .int()
    .min(AI_VIDEO_SCENE_LIMITS.SCENES_MIN)
    .max(AI_VIDEO_SCENE_LIMITS.SCENES_MAX)
    .default(AI_VIDEO_SCENE_LIMITS.SCENES_DEFAULT),
  useBrandStyle: z.boolean().default(true),
});

const oneLine = (value, max) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if ([...text].length <= max) return text;
  const words = [];
  for (const word of text.split(' ')) {
    if ([...[...words, word].join(' ')].length > max) break;
    words.push(word);
  }
  return words.length ? words.join(' ') : [...text].slice(0, max).join('');
};

/**
 * The scenes an AI answered, cleaned: at most `count` scenes with a usable picture description
 * (labels without emojis, hashtags or line breaks, cut at a word), plus the headline and the
 * call to action. Scenes without a picture are dropped; null when none is left.
 */
export function cleanVideoScenes(raw, count = AI_VIDEO_SCENE_LIMITS.SCENES_DEFAULT) {
  const L2 = AI_VIDEO_SCENE_LIMITS;
  const plain = (value, max) =>
    oneLine(
      String(value ?? '')
        .replace(/#\S+/g, ' ')
        .replace(/\p{Extended_Pictographic}/gu, ' ')
        .replace(/^["“'‘]+|["”'’]+$/g, ''),
      max,
    );
  const scenes = (Array.isArray(raw?.scenes) ? raw.scenes : [])
    .map((scene) => ({
      picture: oneLine(scene?.picture, L2.PICTURE_MAX),
      label: plain(scene?.label, L2.LABEL_MAX),
    }))
    .filter((scene) => [...scene.picture].length >= 10)
    .slice(0, Math.min(Math.max(count, 1), L2.SCENES_MAX));
  if (!scenes.length) return null;
  return {
    headline: plain(raw?.headline, L2.HEADLINE_MAX),
    cta: plain(raw?.cta, L2.CTA_MAX),
    scenes,
  };
}

/** Where a customer's review came from (shown on the quote picture). */
export const AI_REVIEW_SOURCES = Object.freeze({
  GOOGLE: 'Google',
  FACEBOOK: 'Facebook',
  WHATSAPP: 'WhatsApp',
  OTHER: '',
});
export const AI_REVIEW_LIMITS = Object.freeze({ TEXT_MAX: 2000, NAME_MAX: 80, QUOTE_MAX: 160 });

/**
 * POST /ai/assist/review-post: a customer's review → a thank-you post and a short quote for a
 * picture. Only the review, the name as it should be shown, its source, the Page name and the
 * brand kit are sent.
 */
export const aiReviewPostSchema = z.strictObject({
  review: z
    .string()
    .trim()
    .min(10, { error: 'Paste the review (at least a few words)' })
    .max(AI_REVIEW_LIMITS.TEXT_MAX, {
      error: `Use at most ${AI_REVIEW_LIMITS.TEXT_MAX} characters`,
    }),
  reviewer: z.string().trim().max(AI_REVIEW_LIMITS.NAME_MAX).default(''),
  source: z.enum(Object.keys(AI_REVIEW_SOURCES)).default('OTHER'),
  pageName: assistLabel,
  language: languageSchema.optional(),
});

/**
 * POST /ai/assist/brand-style ("Learn from these posts" in the brand kit): example posts the
 * business likes → suggested brand kit text (description, tone, words to avoid, search
 * keywords, place and hashtags). Only these posts and the Page name are sent.
 */
export const aiBrandStyleSchema = z.strictObject({
  posts: z
    .array(
      z
        .string()
        .trim()
        .max(BRAND_KIT_LIMITS.EXAMPLE_POST_MAX, {
          error: `Use at most ${BRAND_KIT_LIMITS.EXAMPLE_POST_MAX} characters for each post`,
        }),
    )
    .max(BRAND_KIT_LIMITS.EXAMPLE_POSTS_MAX, {
      error: `Use at most ${BRAND_KIT_LIMITS.EXAMPLE_POSTS_MAX} posts`,
    })
    .transform((posts) => posts.filter((post) => post.length >= 20))
    .refine((posts) => posts.length > 0, {
      error: 'Paste at least one post (a few sentences)',
    }),
  pageName: assistLabel,
});

/** Shapes an AI image can have: square, portrait (feed), landscape and story. */
export const AI_IMAGE_ASPECT_RATIOS = Object.freeze(['1:1', '4:5', '16:9', '9:16']);

/**
 * POST /ai/assist/image: one image for a post. Only the description, the caption (optional,
 * as context) and the Page name are sent to Google.
 */
/** The looks "Put text on the picture" can draw (features/ai/poster.js). */
export const AI_POSTER_STYLES = Object.freeze(['bold', 'panel', 'card', 'luxury']);

export const aiImageSchema = z.strictObject({
  description: z
    .string()
    .trim()
    .min(3, { error: 'Describe the image in a few words' })
    .max(L.IMAGE_DESCRIPTION_MAX, { error: `Use at most ${L.IMAGE_DESCRIPTION_MAX} characters` }),
  aspectRatio: z.enum(AI_IMAGE_ASPECT_RATIOS).default('1:1'),
  caption: z.string().trim().max(L.ASSIST_TEXT_MAX).default(''),
  pageName: assistLabel,
  /** Apply the workspace's brand kit (signature style, colours, same look). Default on. */
  useBrandStyle: z.boolean().default(true),
  /**
   * Let the workspace's AI writer turn the description into a detailed one first (subject,
   * setting, light, mood, framing). Default on; Plan my week sends descriptions that are
   * already detailed, with this off.
   */
  enhance: z.boolean().default(true),
  /**
   * "Put text on the picture": the picture is made as an advert (vivid, with calm space for
   * text), and the AI writer also writes short text for it (`poster` in the answer), which the
   * browser draws on the picture.
   */
  poster: z.boolean().default(false),
  /**
   * The look the text is drawn in, which decides where the picture keeps calm space for it:
   * "luxury" has the text at the top (a bright, open top third and warm golden-hour light), the
   * others at the bottom.
   */
  posterStyle: z.enum(AI_POSTER_STYLES).default('bold'),
  /**
   * With ChatGPT pictures (AI_PICTURE_MAKERS.OPENAI): send the workspace's picture designs
   * (Brand kit › Picture designs) along, so the new picture follows their look. Default on;
   * ignored by the other image services, which cannot take reference pictures.
   */
  followDesigns: z.boolean().default(true),
});

/**
 * Who makes a workspace's AI pictures (Brand kit › Picture designs):
 *  - SERVER: the server's own image service (free Cloudflare FLUX, or Google Gemini), as before;
 *  - OPENAI: OpenAI's GPT Image with the workspace's own OpenAI key (billed by OpenAI), which
 *    can follow the picture designs.
 */
export const AI_PICTURE_MAKERS = Object.freeze({ SERVER: 'SERVER', OPENAI: 'OPENAI' });

/** How carefully OpenAI draws a picture: higher quality costs more and takes longer. */
export const AI_PICTURE_QUALITIES = Object.freeze(['low', 'medium', 'high']);

export const AI_PICTURE_DESIGN_LIMITS = Object.freeze({
  /** Pictures whose design new AI pictures follow (each one is sent, and billed, every time). */
  DESIGNS_MAX: 4,
  /** Largest design picture: OpenAI takes up to 50 MB, but every picture is sent each time. */
  DESIGN_MAX_BYTES: 10 * 1024 * 1024,
  /** "What to copy from these designs", in the person's words. */
  NOTE_MAX: 300,
});

/** The picture types OpenAI accepts as reference pictures (of those SocialHub keeps). */
export const AI_PICTURE_DESIGN_TYPES = Object.freeze(['image/jpeg', 'image/png']);

/**
 * PUT /ai/picture-designs: who makes the workspace's AI pictures, how carefully, and the
 * pictures (media library files) whose design they follow.
 */
export const aiPictureDesignsSchema = z.strictObject({
  maker: z.enum(Object.values(AI_PICTURE_MAKERS)),
  quality: z.enum(AI_PICTURE_QUALITIES).default('medium'),
  designs: z
    .array(objectIdSchema)
    .max(AI_PICTURE_DESIGN_LIMITS.DESIGNS_MAX, {
      error: `Use at most ${AI_PICTURE_DESIGN_LIMITS.DESIGNS_MAX} design pictures`,
    })
    .refine((ids) => new Set(ids).size === ids.length, {
      error: 'Each design picture can be added once',
    })
    .default([]),
  note: z
    .string()
    .trim()
    .max(AI_PICTURE_DESIGN_LIMITS.NOTE_MAX, {
      error: `Use at most ${AI_PICTURE_DESIGN_LIMITS.NOTE_MAX} characters`,
    })
    .default(''),
});

/** Text drawn on an AI picture ("Put text on the picture"), as the AI writes it. */
export const AI_POSTER_LIMITS = Object.freeze({
  HEADLINE_MAX: 50,
  SUBLINE_MAX: 70,
  BADGE_MAX: 18,
  CTA_MAX: 32,
});

/** A usage month, `YYYY-MM` (UTC). */
export const aiPeriodSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: 'Use a month like 2026-11' });

/** GET /ai/usage (query string). Without `period`, the current month. */
export const aiUsageQuerySchema = z.strictObject({
  period: aiPeriodSchema.optional(),
});

/** GET /ai/executions (query string). Newest first; `cursor` is the last id of the page before. */
export const aiExecutionQuerySchema = z.strictObject({
  cursor: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(L.EXECUTIONS_PAGE_MAX).default(20),
  provider: z.enum(Object.values(AI_PROVIDERS)).optional(),
  status: z.enum(Object.values(AI_EXECUTION_STATUS)).optional(),
  /** Only simulated calls (true) or only real ones (false). Both when left out. */
  simulated: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
