import { COMPOSER_LIMITS } from '@socialhub/shared';

const HASHTAG = /^[\p{L}\p{M}\p{N}_]+$/u;

/** "#bread, cake  #Pune" → ['bread', 'cake', 'Pune']: valid, unique, at most the limit. */
export function parseHashtags(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text ?? '').split(/[\s,]+/)) {
    const tag = raw.replace(/^[#＃]+/u, '').trim();
    if (!tag || !HASHTAG.test(tag) || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out.slice(0, COMPOSER_LIMITS.HASHTAGS_MAX);
}

/** A caption that still asks for a detail, like "[price]". */
export const hasPlaceholder = (caption) => /\[[^\]\n]{1,40}\]/.test(String(caption ?? ''));

/** The caption with its translation, as it will go into the post. */
export function translatedCaption(original, translation, mode) {
  return mode === 'replace' ? translation : `${original.trim()}\n\n${translation.trim()}`;
}
