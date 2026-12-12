import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const csv = z.string().transform((v) =>
  v
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
);

const encryptionKey = z.string().refine((v) => Buffer.from(v, 'base64').length === 32, {
  error: 'TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as base64 (run `npm run secrets`)',
});

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  TRUST_PROXY: z.string().optional(),

  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/socialhub'),
  MONGODB_AUTO_INDEX: booleanString.optional(),

  /** Browser origins allowed by CORS. The first one is used to build links in emails. */
  CLIENT_ORIGIN: csv.default(['http://localhost:5173']),
  APP_URL: z.string().url().optional(),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32, { error: 'JWT_ACCESS_SECRET must be at least 32 characters' }),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Window during which a just-rotated refresh token is treated as a benign multi-tab race, not theft. */
  REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(120).default(20),
  COOKIE_SECURE: booleanString.optional(),
  COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().optional(),

  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  TOKEN_ENCRYPTION_KEY: encryptionKey,

  INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(240).default(30),

  AUTH_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().min(1).default(15),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(300),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().optional(),
  SMTP_SECURE: booleanString.optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('SocialHub <no-reply@socialhub.local>'),

  /** Absolute or API-relative path to the built web app (apps/web/dist) to serve it from the API. */
  SERVE_WEB_DIST: z.string().optional(),

  /** Public base URL where Meta can reach the API (OAuth redirect + callbacks). Defaults to APP_URL. */
  API_PUBLIC_URL: z.string().url().optional(),

  /* --- Meta: Facebook Login (Pages + Instagram accounts linked to Pages) --- */
  META_APP_ID: z.string().regex(/^\d+$/, { error: 'META_APP_ID must be numeric' }).optional(),
  META_APP_SECRET: z.string().min(16).optional(),
  META_GRAPH_API_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/, { error: 'META_GRAPH_API_VERSION must look like v27.0' })
    .default('v27.0'),
  /** Facebook Login for Business configuration id; replaces the `scope` parameter when set. */
  META_FACEBOOK_LOGIN_CONFIG_ID: z.string().regex(/^\d+$/).optional(),
  META_FACEBOOK_SCOPES: csv.default([
    'pages_show_list',
    'pages_read_engagement',
    'pages_manage_posts',
    'instagram_basic',
    'instagram_content_publish',
  ]),

  /* --- Meta: Instagram API with Instagram Login (separate Instagram app id/secret) --- */
  INSTAGRAM_APP_ID: z
    .string()
    .regex(/^\d+$/, { error: 'INSTAGRAM_APP_ID must be numeric' })
    .optional(),
  INSTAGRAM_APP_SECRET: z.string().min(16).optional(),
  INSTAGRAM_SCOPES: csv.default(['instagram_business_basic', 'instagram_business_content_publish']),

  /*
   * --- Meta: Instagram API with Unified Login ---
   * The Configuration ID of the Unified Login configuration (App Dashboard › Use cases ›
   * Manage messaging & content on Instagram › API setup with Unified login). It is NOT an app
   * id. The flow runs under META_APP_ID / META_APP_SECRET; no Instagram app id is involved.
   */
  META_INSTAGRAM_UNIFIED_LOGIN_CONFIG_ID: z
    .string()
    .regex(/^\d+$/, {
      error:
        'META_INSTAGRAM_UNIFIED_LOGIN_CONFIG_ID must be the numeric Configuration ID of the Unified Login configuration',
    })
    .optional(),

  /* --- Media storage for the composer. Unset = uploads disabled. --- */
  /**
   * s3: S3-compatible object storage. local: a folder on this server. database: inside
   * SocialHub's own MongoDB (GridFS), free and kept across deploys (for hosts whose disk is
   * wiped, such as Render's free plan).
   */
  STORAGE_DRIVER: z.enum(['s3', 'local', 'database']).optional(),
  /** Largest file STORAGE_DRIVER=database accepts, in MB (the database's space is limited). */
  STORAGE_DATABASE_MAX_FILE_MB: z.coerce.number().int().min(1).max(100).default(25),
  STORAGE_S3_BUCKET: z.string().min(1).optional(),
  STORAGE_S3_REGION: z.string().min(1).default('us-east-1'),
  /** Custom endpoint for S3-compatible providers (Cloudflare R2, MinIO, …). */
  STORAGE_S3_ENDPOINT: z.string().url().optional(),
  STORAGE_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  STORAGE_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  STORAGE_S3_FORCE_PATH_STYLE: booleanString.optional(),
  /** Public HTTPS base URL of the bucket or its CDN; Meta fetches media from it. */
  STORAGE_PUBLIC_BASE_URL: z.string().url().optional(),
  /**
   * Directory for STORAGE_DRIVER=local: an absolute path (e.g. "F:/Social Hub Data") or a
   * path relative to apps/api. Created at start if it does not exist.
   */
  STORAGE_LOCAL_DIR: z.string().min(1).default('./storage-data'),
  STORAGE_UPLOAD_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),

  /**
   * Turns on GET /api/v1/health/details (version, queues, workers) for monitoring, answered
   * only with `Authorization: Bearer <this token>`. Unset = that route does not exist. The
   * public /health only says whether the API and its database are up.
   */
  HEALTH_DETAILS_TOKEN: z
    .string()
    .min(32, { error: 'HEALTH_DETAILS_TOKEN must be at least 32 characters' })
    .optional(),
  /**
   * The deployed git commit, set by the host itself (Render: RENDER_GIT_COMMIT, Vercel:
   * VERCEL_GIT_COMMIT_SHA). Shown on /health/details so a deploy can be checked; never set it.
   */
  RENDER_GIT_COMMIT: z.string().optional(),
  VERCEL_GIT_COMMIT_SHA: z.string().optional(),

  /* --- Publishing engine (BullMQ on Redis). --- */
  /** redis:// or rediss:// URL. Unset = no queue: publishing answers 503 QUEUE_UNAVAILABLE. */
  REDIS_URL: z
    .string()
    .regex(/^rediss?:\/\//, { error: 'REDIS_URL must start with redis:// or rediss://' })
    .optional(),
  /**
   * disabled   jobs cannot be created (default)
   * simulated  development only: the whole engine runs, nothing is sent to Meta
   * live       real publishing is AVAILABLE: each workspace still publishes in simulation
   *            until one of its owners or admins switches that workspace to live (with their
   *            password). Setting this alone never publishes anything for real.
   */
  PUBLISHING_MODE: z.enum(['disabled', 'simulated', 'live']).default('disabled'),
  /** Run the publish worker inside the API process. Set false when `npm run worker` runs it. */
  PUBLISHING_WORKER_INLINE: booleanString.optional(),
  PUBLISHING_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  /** Automatic attempts per destination, including the first one. */
  PUBLISHING_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),
  /** First retry delay; it doubles on every further attempt. */
  PUBLISHING_RETRY_BASE_SECONDS: z.coerce.number().int().min(1).max(3600).default(30),
  /**
   * Recovery timings. Leave the defaults; the end-to-end check shortens them.
   * CLAIM: how long a worker may hold one destination before it counts as interrupted.
   * REQUEUE: how overdue a waiting destination must be before its queue entry is re-added.
   */
  PUBLISHING_CLAIM_SECONDS: z.coerce.number().int().min(15).max(3600).default(900),
  PUBLISHING_REQUEUE_SECONDS: z.coerce.number().int().min(5).max(3600).default(120),
  PUBLISHING_RECOVERY_INTERVAL_SECONDS: z.coerce.number().int().min(2).max(3600).default(60),

  /**
   * Analytics insights (docs/ANALYTICS.md):
   * disabled   nothing is synced (default); SocialHub publishing figures are still shown
   * simulated  development only: syncs make DEMO insights, labelled as such; Meta is not called
   * live       reads real insights from Meta (GET only) for Facebook Pages and Instagram
   *            professional accounts. A Facebook Page needs pages_read_engagement; more
   *            numbers come with pages_read_user_content and read_insights, and what a login
   *            has not granted stays unavailable. Instagram needs its insights permissions
   *            (instagram_manage_insights) or the sync stops (PERMISSION_MISSING).
   */
  ANALYTICS_MODE: z.enum(['disabled', 'simulated', 'live']).default('disabled'),
  /** Run the analytics worker inside the API process. Set false when `npm run worker` runs it. */
  ANALYTICS_WORKER_INLINE: booleanString.optional(),
  ANALYTICS_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  ANALYTICS_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),
  ANALYTICS_RETRY_BASE_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
  /**
   * With ANALYTICS_MODE=live: hours after which each connected account is synced again on its
   * own, so post numbers are read regularly and their history has no gaps. 0 = only on request.
   */
  ANALYTICS_AUTO_SYNC_HOURS: z.coerce.number().min(0).max(168).default(6),

  /**
   * AI providers (docs/AI_PROVIDERS.md). API keys are saved per workspace in the app and
   * encrypted with a key derived from TOKEN_ENCRYPTION_KEY; no provider key is ever set here.
   * disabled   AI routes answer 503 AI_DISABLED and no AI provider is contacted (default)
   * simulated  development only: a built-in fake provider answers and every result is
   *            labelled simulated; no AI provider is contacted
   * live       owners and admins can save their workspace's own Anthropic, OpenAI or Google
   *            Gemini key, and that provider bills the owner of the key
   */
  AI_MODE: z.enum(['disabled', 'simulated', 'live']).default('disabled'),
  /** Longest one AI call may take, retries included. */
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(5000).max(120_000).default(60_000),
  /**
   * Server-wide cap on the output tokens of one AI call. Never below 256, so the connection
   * test is not clamped below its own cap.
   */
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(32_000).default(2048),
  /**
   * Google model that creates images ("Create image with AI"). Image models are not in
   * Google's free tier. Change it here when Google retires the model.
   */
  AI_IMAGE_MODEL: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
    .default('gemini-3.1-flash-lite-image'),
  /** Most images one workspace may create with AI per day (UTC), to keep bills predictable. */
  AI_IMAGES_PER_DAY: z.coerce.number().int().min(0).max(1000).default(60),
  /**
   * Who creates images: `cloudflare` (free, Workers AI, needs the two CLOUDFLARE_* values),
   * `gemini` (the workspace's Google key, billed by Google) or `auto` (Cloudflare when it is
   * set up, otherwise Gemini).
   */
  AI_IMAGE_PROVIDER: z.enum(['auto', 'cloudflare', 'gemini']).default('auto'),
  /**
   * OpenAI model for ChatGPT pictures, used by workspaces that chose them on the Brand kit page
   * (with their own OpenAI key, billed by OpenAI). `gpt-image-2.6-sunburst` is OpenAI's model
   * for detailed work, `gpt-image-2.6-flare` its faster one (same token prices, 2026-12-12).
   */
  AI_OPENAI_IMAGE_MODEL: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
    .default('gpt-image-2.6-sunburst'),
  /**
   * Longest one ChatGPT picture may take, retries included. Longer than AI_REQUEST_TIMEOUT_MS:
   * a picture that follows reference designs often takes over a minute.
   */
  AI_IMAGE_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(300_000).default(180_000),
  /** Cloudflare account id (32 hex characters) for free image creation with Workers AI. */
  CLOUDFLARE_ACCOUNT_ID: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{32}$/i, { error: 'CLOUDFLARE_ACCOUNT_ID is the 32-character account id' })
    .optional(),
  /** Cloudflare API token with the "Workers AI" permission. Never shown or logged. */
  CLOUDFLARE_AI_TOKEN: z.string().trim().min(20).optional(),
  /** Free image model: `flux-2-klein-4b` (better, falls back to FLUX.1) or `flux-1-schnell`. */
  CLOUDFLARE_IMAGE_MODEL: z.enum(['flux-2-klein-4b', 'flux-1-schnell']).default('flux-2-klein-4b'),

  META_OAUTH_STATE_TTL_MINUTES: z.coerce.number().int().min(2).max(60).default(10),
  META_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),
});

function formatIssues(issues) {
  return issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
}

/** First 7 characters of a git commit id; null when unset or not a commit id (never throws). */
function shortCommit(value) {
  return /^[0-9a-f]{7,40}$/i.test(value ?? '') ? value.slice(0, 7).toLowerCase() : null;
}

export function loadConfig(source = process.env) {
  // Treat empty strings as "unset" so `.env` templates with blank values fall back to defaults.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v !== ''),
  );
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration:\n${formatIssues(parsed.error.issues)}`);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';
  const isTest = env.NODE_ENV === 'test';

  if (env.COOKIE_SAMESITE === 'none' && env.COOKIE_SECURE === false) {
    throw new Error(
      'Invalid environment configuration: COOKIE_SAMESITE=none requires COOKIE_SECURE=true',
    );
  }

  for (const [id, secret] of [
    ['META_APP_ID', 'META_APP_SECRET'],
    ['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET'],
  ]) {
    if (Boolean(env[id]) !== Boolean(env[secret])) {
      throw new Error(
        `Invalid environment configuration: set both ${id} and ${secret}, or neither`,
      );
    }
  }

  // A configuration id is not an app id, and the Unified Login configuration (system-user
  // tokens) must never be sent by Facebook Login, whose Page discovery needs user tokens.
  const unifiedConfigId = env.META_INSTAGRAM_UNIFIED_LOGIN_CONFIG_ID;
  if (unifiedConfigId) {
    const clashes = [
      ['META_APP_ID', 'it is a Configuration ID, not the Meta App ID'],
      ['INSTAGRAM_APP_ID', 'it is a Configuration ID, not an Instagram App ID'],
      [
        'META_FACEBOOK_LOGIN_CONFIG_ID',
        'Facebook Login needs its own User access token configuration; sending this one would break Facebook Page discovery',
      ],
    ].filter(([name]) => env[name] === unifiedConfigId);
    if (clashes.length) {
      throw new Error(
        `Invalid environment configuration:\n${clashes
          .map(
            ([name, why]) =>
              `  - ${name} has the same value as META_INSTAGRAM_UNIFIED_LOGIN_CONFIG_ID (${why}). Remove it from ${name}.`,
          )
          .join('\n')}`,
      );
    }
  }

  if (env.STORAGE_DRIVER === 's3') {
    const missing = [
      'STORAGE_S3_BUCKET',
      'STORAGE_S3_ACCESS_KEY_ID',
      'STORAGE_S3_SECRET_ACCESS_KEY',
      'STORAGE_PUBLIC_BASE_URL',
    ].filter((name) => !env[name]);
    if (missing.length) {
      throw new Error(
        `Invalid environment configuration: STORAGE_DRIVER=s3 also needs ${missing.join(', ')}`,
      );
    }
    if (isProduction && !env.STORAGE_PUBLIC_BASE_URL.startsWith('https://')) {
      throw new Error(
        'Invalid environment configuration: STORAGE_PUBLIC_BASE_URL must be an https:// URL in production',
      );
    }
  }

  if (isProduction && env.ANALYTICS_MODE === 'simulated') {
    throw new Error(
      'Invalid environment configuration: ANALYTICS_MODE=simulated is for development only and cannot be used in production',
    );
  }

  if (isProduction && env.PUBLISHING_MODE === 'simulated') {
    throw new Error(
      'Invalid environment configuration: PUBLISHING_MODE=simulated is for development only and cannot be used in production',
    );
  }

  if (isProduction && env.AI_MODE === 'simulated') {
    throw new Error(
      'Invalid environment configuration: AI_MODE=simulated is for development only and cannot be used in production',
    );
  }

  const appUrl = (env.APP_URL ?? env.CLIENT_ORIGIN[0]).replace(/\/+$/, '');
  const publicApiUrl = (env.API_PUBLIC_URL ?? appUrl).replace(/\/+$/, '');

  if (isProduction) {
    // Production must never run sign-in cookies or Meta callbacks over plain HTTP. Local
    // addresses stay allowed: nobody else can reach them (for example a production build
    // tried out on this machine).
    const problems = [];
    const local = (host) =>
      ['localhost', '127.0.0.1', '[::1]'].includes(host) || host.endsWith('.localhost');
    const requireHttps = (name, value) => {
      const url = new URL(value);
      if (url.protocol !== 'https:' && !local(url.hostname)) {
        problems.push(`${name} must use https:// in production (${url.origin})`);
      }
    };
    for (const origin of env.CLIENT_ORIGIN) requireHttps('CLIENT_ORIGIN', origin);
    requireHttps('APP_URL', appUrl);
    requireHttps('API_PUBLIC_URL', publicApiUrl);
    if (env.COOKIE_SECURE === false) {
      problems.push(
        'COOKIE_SECURE=false is not allowed in production (sign-in cookies must be Secure)',
      );
    }
    if (problems.length) {
      throw new Error(`Invalid environment configuration:\n  - ${problems.join('\n  - ')}`);
    }
  }

  let trustProxy = false;
  if (env.TRUST_PROXY !== undefined) {
    if (/^\d+$/.test(env.TRUST_PROXY)) trustProxy = Number(env.TRUST_PROXY);
    else if (env.TRUST_PROXY === 'true') trustProxy = true;
    else if (env.TRUST_PROXY !== 'false') trustProxy = env.TRUST_PROXY;
  }

  return Object.freeze({
    env: env.NODE_ENV,
    isProduction,
    isTest,
    port: env.PORT,
    logLevel: env.LOG_LEVEL ?? (isTest ? 'silent' : isProduction ? 'info' : 'debug'),
    trustProxy,
    mongo: {
      uri: env.MONGODB_URI,
      autoIndex: env.MONGODB_AUTO_INDEX ?? !isProduction,
    },
    clientOrigins: env.CLIENT_ORIGIN,
    appUrl,
    publicApiUrl,
    auth: {
      accessSecret: env.JWT_ACCESS_SECRET,
      accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
      refreshTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
      refreshReuseGraceSeconds: env.REFRESH_REUSE_GRACE_SECONDS,
      bcryptRounds: env.BCRYPT_ROUNDS,
      passwordResetTtlMinutes: env.PASSWORD_RESET_TTL_MINUTES,
      cookie: {
        secure: env.COOKIE_SECURE ?? isProduction,
        sameSite: env.COOKIE_SAMESITE,
        domain: env.COOKIE_DOMAIN,
      },
    },
    tokenEncryptionKey: Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64'),
    invitationTtlDays: env.INVITATION_TTL_DAYS,
    rateLimit: {
      authWindowMs: env.AUTH_RATE_LIMIT_WINDOW_MINUTES * 60_000,
      authMax: env.AUTH_RATE_LIMIT_MAX,
      apiPerMinute: env.API_RATE_LIMIT_PER_MINUTE,
    },
    mail: {
      from: env.MAIL_FROM,
      smtp: env.SMTP_HOST
        ? {
            host: env.SMTP_HOST,
            port: env.SMTP_PORT ?? 587,
            secure: env.SMTP_SECURE ?? env.SMTP_PORT === 465,
            auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' } : undefined,
          }
        : null,
    },
    serveWebDist: env.SERVE_WEB_DIST ?? null,
    storage: {
      driver: env.STORAGE_DRIVER ?? null,
      uploadTtlSeconds: env.STORAGE_UPLOAD_TTL_SECONDS,
      local: { directory: env.STORAGE_LOCAL_DIR },
      database: { maxFileBytes: env.STORAGE_DATABASE_MAX_FILE_MB * 1000 * 1000 },
      s3:
        env.STORAGE_DRIVER === 's3'
          ? {
              bucket: env.STORAGE_S3_BUCKET,
              region: env.STORAGE_S3_REGION,
              endpoint: env.STORAGE_S3_ENDPOINT ?? null,
              accessKeyId: env.STORAGE_S3_ACCESS_KEY_ID,
              secretAccessKey: env.STORAGE_S3_SECRET_ACCESS_KEY,
              forcePathStyle: env.STORAGE_S3_FORCE_PATH_STYLE,
              publicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
            }
          : null,
    },
    healthDetailsToken: env.HEALTH_DETAILS_TOKEN ?? null,
    commit: shortCommit(env.RENDER_GIT_COMMIT ?? env.VERCEL_GIT_COMMIT_SHA),
    publishing: {
      // The server's ceiling; a workspace's own mode decides within it (publishing.settings.js).
      mode: { simulated: 'SIMULATED', live: 'LIVE' }[env.PUBLISHING_MODE] ?? 'DISABLED',
      redisUrl: env.REDIS_URL ?? null,
      inlineWorker: env.PUBLISHING_WORKER_INLINE ?? true,
      concurrency: env.PUBLISHING_CONCURRENCY,
      maxAttempts: env.PUBLISHING_MAX_ATTEMPTS,
      retryBaseMs: env.PUBLISHING_RETRY_BASE_SECONDS * 1000,
      retryMaxMs: 15 * 60 * 1000,
      claimMs: env.PUBLISHING_CLAIM_SECONDS * 1000,
      requeueAfterMs: env.PUBLISHING_REQUEUE_SECONDS * 1000,
      recoveryIntervalMs: env.PUBLISHING_RECOVERY_INTERVAL_SECONDS * 1000,
    },
    analytics: {
      mode: { simulated: 'SIMULATED', live: 'LIVE' }[env.ANALYTICS_MODE] ?? 'DISABLED',
      inlineWorker: env.ANALYTICS_WORKER_INLINE ?? true,
      concurrency: env.ANALYTICS_CONCURRENCY,
      maxAttempts: env.ANALYTICS_MAX_ATTEMPTS,
      retryBaseMs: env.ANALYTICS_RETRY_BASE_SECONDS * 1000,
      retryMaxMs: 30 * 60 * 1000,
      claimMs: 10 * 60 * 1000,
      recoveryIntervalMs: env.PUBLISHING_RECOVERY_INTERVAL_SECONDS * 1000,
      autoSyncMs: Math.round(env.ANALYTICS_AUTO_SYNC_HOURS * 60 * 60 * 1000),
    },
    // The server's switch and limits only. Provider keys belong to workspaces and are stored
    // encrypted in the database (integrations/ai/settings.js reads this block).
    ai: Object.freeze({
      mode: { simulated: 'SIMULATED', live: 'LIVE' }[env.AI_MODE] ?? 'DISABLED',
      requestTimeoutMs: env.AI_REQUEST_TIMEOUT_MS,
      maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
      imageModel: env.AI_IMAGE_MODEL,
      imagesPerDay: env.AI_IMAGES_PER_DAY,
      imageProvider: env.AI_IMAGE_PROVIDER,
      openaiImageModel: env.AI_OPENAI_IMAGE_MODEL,
      imageTimeoutMs: env.AI_IMAGE_TIMEOUT_MS,
    }),
    // The server operator's free Cloudflare Workers AI access (integrations/ai/cloudflare.js):
    // only when both values are set. Kept out of `ai`, which is compared and shown in tests.
    cloudflareAi:
      env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_AI_TOKEN
        ? Object.freeze({
            accountId: env.CLOUDFLARE_ACCOUNT_ID,
            token: env.CLOUDFLARE_AI_TOKEN,
            model: env.CLOUDFLARE_IMAGE_MODEL,
          })
        : null,
    meta: {
      graphVersion: env.META_GRAPH_API_VERSION,
      stateTtlMinutes: env.META_OAUTH_STATE_TTL_MINUTES,
      requestTimeoutMs: env.META_REQUEST_TIMEOUT_MS,
      facebook: env.META_APP_ID
        ? {
            appId: env.META_APP_ID,
            appSecret: env.META_APP_SECRET,
            loginConfigId: env.META_FACEBOOK_LOGIN_CONFIG_ID ?? null,
            scopes: env.META_FACEBOOK_SCOPES,
            redirectUri: `${publicApiUrl}/api/v1/oauth/facebook/callback`,
          }
        : null,
      instagram: env.INSTAGRAM_APP_ID
        ? {
            appId: env.INSTAGRAM_APP_ID,
            appSecret: env.INSTAGRAM_APP_SECRET,
            scopes: env.INSTAGRAM_SCOPES,
            redirectUri: `${publicApiUrl}/api/v1/oauth/instagram/callback`,
          }
        : null,
      /** As set, also when the Meta app credentials are missing (for the setup diagnostics). */
      instagramUnifiedConfigId: unifiedConfigId ?? null,
      // Instagram API with Unified Login runs under the Meta app's own id and secret.
      instagramUnified:
        env.META_APP_ID && unifiedConfigId
          ? {
              appId: env.META_APP_ID,
              appSecret: env.META_APP_SECRET,
              configId: unifiedConfigId,
              redirectUri: `${publicApiUrl}/api/v1/oauth/instagram-unified/callback`,
            }
          : null,
    },
  });
}

export const config = loadConfig();
