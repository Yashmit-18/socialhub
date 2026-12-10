import { z } from 'zod';
import { objectIdSchema } from './schemas.js';

/**
 * Repeated posts: Facebook shows repeated content to fewer people, so SocialHub warns before a
 * caption is posted again on a Page that had the same, or almost the same, text recently.
 * Only words count: case, punctuation, emoji, links and hashtags are ignored.
 */
export const REPEATED_POSTS = Object.freeze({
  /** How far back posts are compared. */
  DAYS: 30,
  /** From this similarity (0..1) on, two captions count as repeated. */
  THRESHOLD: 0.7,
  /** Captions checked in one request (Plan my week checks a whole week). */
  CAPTIONS_MAX: 14,
  /** Matches returned per caption. */
  MATCHES_MAX: 3,
});

/** The words of a caption, for comparing: lower case, without links, hashtags and symbols. */
export function captionWords(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#＃][\p{L}\p{M}\p{N}_]+/gu, ' ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

const pairs = (words) => {
  const out = new Set();
  for (let i = 0; i < words.length - 1; i += 1) out.add(`${words[i]} ${words[i + 1]}`);
  return out;
};

/**
 * How alike two captions are, from 0 (nothing in common) to 1 (the same words). Word pairs are
 * compared (Jaccard), so the same words in another order count less. Captions of fewer than
 * four words count only when they are exactly the same.
 */
export function captionSimilarity(a, b) {
  const wa = captionWords(a);
  const wb = captionWords(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  if (wa.join(' ') === wb.join(' ')) return 1;
  if (wa.length < 4 || wb.length < 4) return 0;
  const pa = pairs(wa);
  const pb = pairs(wb);
  let shared = 0;
  for (const pair of pa) if (pb.has(pair)) shared += 1;
  return shared / (pa.size + pb.size - shared);
}

export const isRepeatedCaption = (a, b) => captionSimilarity(a, b) >= REPEATED_POSTS.THRESHOLD;

/** POST /publish-jobs/similar: recent posts like these captions, on these accounts. */
export const similarPostsSchema = z.strictObject({
  captions: z.array(z.string().max(70_000)).min(1).max(REPEATED_POSTS.CAPTIONS_MAX),
  /** Only these accounts (the post's Pages). Without it: every account the member may use. */
  socialAccountIds: z.array(objectIdSchema).max(100).optional(),
});
