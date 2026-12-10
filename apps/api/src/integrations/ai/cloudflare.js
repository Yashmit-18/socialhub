import { AI_API_ERRORS } from '@socialhub/shared';
import { config } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { aiFetch } from './http.js';

/**
 * Free image creation through Cloudflare Workers AI (developers.cloudflare.com, workers-ai
 * models/flux-1-schnell and platform/pricing, read 2026-12-04):
 *
 *   POST https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/@cf/black-forest-labs/flux-1-schnell
 *   Authorization: Bearer {API token with "Workers AI: Read"}
 *   { "prompt": "…" (1–2048 characters), "steps": 1–8 }
 *   → { "result": { "image": "<base64 JPEG>" }, "success": true, "errors": [], "messages": [] }
 *
 * The Workers Free plan includes 10,000 Neurons a day at no charge; one image with 4 steps
 * uses about 58, so roughly 150 images a day are free. The model makes square 1024 × 1024
 * images and Cloudflare lists it with zero data retention.
 *
 * The account id and token are the server operator's (CLOUDFLARE_ACCOUNT_ID,
 * CLOUDFLARE_AI_TOKEN), not a workspace's: they cost nothing and are never shown or logged.
 */
export const CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const API = 'https://api.cloudflare.com/client/v4';
const PROMPT_MAX = 2048;
const STEPS = 4;
const MAX_BYTES = 8 * 1024 * 1024;

let override;

/** `{ accountId, token }` when the server has a Cloudflare Workers AI token, else null. */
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

const failure = (status, kind, message, retryable = false) =>
  new AppError(502, AI_API_ERRORS.AI_PROVIDER_ERROR, message, {
    kind,
    provider: 'CLOUDFLARE',
    retryable,
    ...(status ? { httpStatus: status } : {}),
  });

/** One request to Cloudflare → `{ res, bytes }` (the raw answer), or a 502 when unreachable. */
async function ask(settings, { prompt, seed, timeoutMs }) {
  const url = `${API}/accounts/${encodeURIComponent(settings.accountId)}/ai/run/${CLOUDFLARE_IMAGE_MODEL}`;
  try {
    const res = await aiFetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${settings.token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        prompt: [...prompt].slice(0, PROMPT_MAX).join(''),
        steps: STEPS,
        // The same seed with the same style gives images that look alike (brand kit).
        ...(Number.isSafeInteger(seed) && seed > 0 ? { seed } : {}),
      }),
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

/** One square image for `prompt` → `{ bytes, mimeType, model }`. Throws 502 with a reason. */
export async function cloudflareImage({ prompt, seed, timeoutMs = 60_000 }) {
  const settings = cloudflareAiSettings();
  if (!settings) {
    throw failure(null, 'NOT_CONFIGURED', 'Free image creation is not set up on this server.');
  }
  const seeded = Number.isSafeInteger(seed) && seed > 0;
  let { res, bytes } = await ask(settings, { prompt, seed, timeoutMs });
  // The model's published input lists only prompt and steps: when Cloudflare refuses a request
  // that carried the brand kit's seed, it is asked once more without it.
  if (seeded && (res.status === 400 || res.status === 422)) {
    ({ res, bytes } = await ask(settings, { prompt, seed: undefined, timeoutMs }));
  }
  if (bytes.length > MAX_BYTES * 2) {
    throw failure(res.status, 'UNKNOWN', 'Cloudflare answered with more than this server accepts.');
  }
  // Some answers are the picture itself rather than JSON.
  const type = res.headers?.get?.('content-type') ?? '';
  if (res.ok && /^image\//i.test(type) && bytes.length > 0) {
    return {
      bytes,
      mimeType: type.split(';')[0].trim().toLowerCase(),
      model: CLOUDFLARE_IMAGE_MODEL,
    };
  }
  const text = bytes.toString('utf8');
  let body = null;
  try {
    body = JSON.parse(text);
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
  const image = body?.result?.image;
  if (typeof image !== 'string' || !image) {
    throw failure(
      res.status,
      'CONTENT_BLOCKED',
      'Cloudflare did not create an image for this description. Try describing it differently.',
    );
  }
  return {
    bytes: Buffer.from(image, 'base64'),
    mimeType: 'image/jpeg',
    model: CLOUDFLARE_IMAGE_MODEL,
  };
}
