import { AI_API_ERRORS } from '@socialhub/shared';
import { config } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { aiFetch } from './http.js';

/**
 * Free image creation through Cloudflare Workers AI (developers.cloudflare.com, workers-ai
 * models/flux-2-klein-4b, models/flux-1-schnell and platform/pricing, read 2026-12-10):
 *
 *   POST https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}
 *   Authorization: Bearer {API token with "Workers AI: Read"}
 *
 *   FLUX.2 [klein] 4B (tried first): multipart/form-data (prompt, width, height, seed)
 *   FLUX.1 [schnell] (the fallback): JSON { "prompt": "…" (1–2048 characters), "steps": 1–8 }
 *   → { "result": { "image": "<base64 image>" }, "success": true, "errors": [], "messages": [] }
 *
 * The Workers Free plan includes 10,000 Neurons a day at no charge. A 1024 × 1024 FLUX.2 [klein]
 * image uses about 104 (roughly 95 free images a day); a FLUX.1 [schnell] image with 4 steps
 * about 58. FLUX.2 [klein] follows a description more closely and draws hands, faces and
 * products better; FLUX.1 [schnell] is the older, faster model.
 *
 * The account id and token are the server operator's (CLOUDFLARE_ACCOUNT_ID,
 * CLOUDFLARE_AI_TOKEN), not a workspace's: they cost nothing and are never shown or logged.
 * CLOUDFLARE_IMAGE_MODEL=flux-1-schnell skips FLUX.2.
 */
/** The free image models SocialHub uses: FLUX.2 [klein] first, FLUX.1 [schnell] as a fallback. */
export const CLOUDFLARE_IMAGE_MODELS = Object.freeze({
  FLUX_2_KLEIN: '@cf/black-forest-labs/flux-2-klein-4b',
  FLUX_1_SCHNELL: '@cf/black-forest-labs/flux-1-schnell',
});
const API = 'https://api.cloudflare.com/client/v4';
const PROMPT_MAX = 2048;
const STEPS = 4;
const MAX_BYTES = 8 * 1024 * 1024;
/** FLUX.2 gets at most this long, so a slow answer still leaves time for the fallback. */
const KLEIN_TIMEOUT_MS = 45_000;

let override;

/** `{ accountId, token, model }` when the server has a Cloudflare Workers AI token, else null. */
export function cloudflareAiSettings() {
  return override === undefined ? config.cloudflareAi : override;
}

/**
 * Tests only: pass `{ accountId, token }`, null (not configured) or nothing (reset). Requests go
 * through the AI transport (setAiTransportForTests), and only in LIVE mode.
 */
export function setCloudflareAiForTests(settings) {
  if (!config.isTest) throw new Error('Cloudflare AI settings can only be changed in tests');
  override = settings;
}

/** The model this server asks first (what a simulated image says it was made with). */
export function cloudflareImageModel(settings = cloudflareAiSettings()) {
  return settings?.model === 'flux-1-schnell'
    ? CLOUDFLARE_IMAGE_MODELS.FLUX_1_SCHNELL
    : CLOUDFLARE_IMAGE_MODELS.FLUX_2_KLEIN;
}

const failure = (status, kind, message, retryable = false) =>
  new AppError(502, AI_API_ERRORS.AI_PROVIDER_ERROR, message, {
    kind,
    provider: 'CLOUDFLARE',
    retryable,
    ...(status ? { httpStatus: status } : {}),
  });

/** A request to Cloudflare → `{ res, bytes }` (the raw answer), or a 502 when unreachable. */
async function send(settings, model, body, headers, timeoutMs) {
  const url = `${API}/accounts/${encodeURIComponent(settings.accountId)}/ai/run/${model}`;
  try {
    const res = await aiFetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${settings.token}`,
        accept: 'application/json',
        ...headers,
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { res, bytes: Buffer.from(await res.arrayBuffer()) };
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw failure(
      null,
      timedOut ? 'TIMEOUT' : 'TRANSIENT',
      timedOut
        ? 'Cloudflare took too long to create the image. Please try again.'
        : 'Cloudflare could not be reached. Please try again.',
      true,
    );
  }
}

const promptOf = (prompt) => [...prompt].slice(0, PROMPT_MAX).join('');
const seedOf = (seed) => (Number.isSafeInteger(seed) && seed > 0 ? seed : null);

/** FLUX.1 [schnell]: JSON `{ prompt, steps, seed? }`. */
const askSchnell = (settings, { prompt, seed, timeoutMs }) =>
  send(
    settings,
    CLOUDFLARE_IMAGE_MODELS.FLUX_1_SCHNELL,
    JSON.stringify({
      prompt: promptOf(prompt),
      steps: STEPS,
      // The same seed with the same style gives images that look alike (brand kit).
      ...(seedOf(seed) ? { seed: seedOf(seed) } : {}),
    }),
    { 'content-type': 'application/json' },
    timeoutMs,
  );

/**
 * FLUX.2 [klein]: Cloudflare takes multipart form data for it. Its field names are not listed
 * on the model page, so the usual FLUX ones are sent (prompt, width, height, seed); when
 * Cloudflare refuses them, the image is made with FLUX.1 [schnell] instead.
 */
function askKlein(settings, { prompt, seed, timeoutMs }) {
  const form = new FormData();
  form.append('prompt', promptOf(prompt));
  form.append('width', '1024');
  form.append('height', '1024');
  if (seedOf(seed)) form.append('seed', String(seedOf(seed)));
  return send(
    settings,
    CLOUDFLARE_IMAGE_MODELS.FLUX_2_KLEIN,
    form,
    {},
    Math.min(timeoutMs, KLEIN_TIMEOUT_MS),
  );
}

/** Whether the bytes are a JPEG or PNG picture: the two types SocialHub keeps for AI images. */
const isJpegOrPng = (bytes) =>
  (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
  (bytes.length > 8 && bytes.subarray(1, 4).toString('latin1') === 'PNG');

/** The image in Cloudflare's answer → `{ bytes, mimeType, model }`, or a 502 with the reason. */
function readImage({ res, bytes }, model) {
  if (bytes.length > MAX_BYTES * 2) {
    throw failure(res.status, 'UNKNOWN', 'Cloudflare answered with more than this server accepts.');
  }
  // Some answers are the picture itself rather than JSON.
  const type = res.headers?.get?.('content-type') ?? '';
  if (res.ok && /^image\//i.test(type) && bytes.length > 0) {
    return { bytes, mimeType: type.split(';')[0].trim().toLowerCase(), model };
  }
  let body = null;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    // Classified by its status below.
  }
  if (!res.ok || body?.success === false) {
    const first = Array.isArray(body?.errors) ? body.errors[0] : null;
    // The message comes from Cloudflare; it never holds the token, which is only in a header.
    const detail = typeof first?.message === 'string' ? first.message.slice(0, 200) : '';
    if (res.status === 401 || res.status === 403) {
      throw failure(
        res.status,
        'AUTH',
        `Cloudflare refused the token (${res.status}). Check CLOUDFLARE_ACCOUNT_ID and that the token has "Workers AI" permission.`,
      );
    }
    if (res.status === 429) {
      throw failure(
        res.status,
        'RATE_LIMITED',
        'The free Cloudflare allowance for today is used up, or too many images were asked for at once. Try again later.',
        true,
      );
    }
    throw failure(
      res.status,
      res.status >= 500 ? 'TRANSIENT' : 'INVALID_REQUEST',
      `Cloudflare could not create the image${detail ? `: ${detail}` : ''}.`,
      res.status >= 500,
    );
  }
  const image = body?.result?.image ?? body?.image;
  if (typeof image !== 'string' || !image) {
    throw failure(
      res.status,
      'CONTENT_BLOCKED',
      'Cloudflare did not create an image for this description. Try describing it differently.',
    );
  }
  return { bytes: Buffer.from(image, 'base64'), mimeType: 'image/jpeg', model };
}

/**
 * One square image for `prompt` → `{ bytes, mimeType, model }` (`model` is the one that made
 * it). FLUX.2 [klein] first, unless the server is set to FLUX.1 only; FLUX.1 [schnell] when
 * Cloudflare refuses the FLUX.2 request or answers without an image. A refused token or a
 * used-up daily allowance is reported at once: the other model would fail the same way.
 */
export async function cloudflareImage({ prompt, seed, timeoutMs = 60_000 }) {
  const settings = cloudflareAiSettings();
  if (!settings) {
    throw failure(null, 'NOT_CONFIGURED', 'Free image creation is not set up on this server.');
  }
  if (cloudflareImageModel(settings) === CLOUDFLARE_IMAGE_MODELS.FLUX_2_KLEIN) {
    try {
      const image = readImage(
        await askKlein(settings, { prompt, seed, timeoutMs }),
        CLOUDFLARE_IMAGE_MODELS.FLUX_2_KLEIN,
      );
      if (isJpegOrPng(image.bytes)) return image;
      // Another picture type (WebP, say) cannot be posted from here: FLUX.1 makes a JPEG.
    } catch (err) {
      const kind = err?.details?.kind;
      if (kind === 'AUTH' || kind === 'RATE_LIMITED' || kind === 'NOT_CONFIGURED') throw err;
    }
  }
  let answer = await askSchnell(settings, { prompt, seed, timeoutMs });
  // The model's published input lists only prompt and steps: when Cloudflare refuses a request
  // that carried the brand kit's seed, it is asked once more without it.
  if (seedOf(seed) && (answer.res.status === 400 || answer.res.status === 422)) {
    answer = await askSchnell(settings, { prompt, seed: undefined, timeoutMs });
  }
  return readImage(answer, CLOUDFLARE_IMAGE_MODELS.FLUX_1_SCHNELL);
}
