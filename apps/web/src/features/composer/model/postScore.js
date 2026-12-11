import { MEDIA_KINDS, SOCIAL_PLATFORMS } from '@socialhub/shared';
import { extractHashtags, uniqueFolded } from './text.js';

/**
 * Post score: a free, instant check of a post before it goes out, in the browser and without
 * AI. Each check follows common, published advice for Facebook Page posts (a short opening
 * line, search words near the top, a picture, one clear next step, a few specific hashtags, no
 * engagement bait). It is a guide for the person, not a promise of reach: Facebook does not
 * publish how it ranks posts.
 */

export const SCORE_STATUS = Object.freeze({ GOOD: 'good', OK: 'ok', FIX: 'fix' });

/** Points a check earns: all of its weight when good, half when ok, none when it needs a fix. */
const EARNED = { good: 1, ok: 0.5, fix: 0 };

/** Characters Facebook shows before "See more" on most phones (about two short lines). */
export const SCORE_TOP_CHARS = 150;
/** The opening line is easy to take in up to this length. */
const OPENING_GOOD = 80;
const OPENING_OK = 125;

/** The verdict for a score (out of 100). */
export function scoreLabel(score) {
  if (score >= 80) return 'Great';
  if (score >= 60) return 'Good';
  if (score >= 40) return 'Needs work';
  return 'Weak';
}

/** Words that ask the reader to do something, in English and in Hindi written in Latin letters. */
const CALL_TO_ACTION =
  /\b(call|book|order|visit|dm|message|whatsapp|buy|shop now|comment|tell us|let us know|click|tap|join|sign up|register|reserve|try|come|contact|enquire|inquire|dial|grab|get yours|link in|swing by|drop by|pre-?order|aaiye|aayiye|aao|order kare|order karein|call kare|call karein|book kare|book karein|visit kare|visit karein|sampark)\b/iu;
/** A phone number (7 or more digits, spaces and dashes allowed) or a link also tells people where to go. */
const CONTACT = /(\+?\d[\d\s-]{6,}\d)|(https?:\/\/\S+)|(\bwww\.\S+)/iu;
/** Engagement bait: Facebook shows such posts to fewer people. */
const ENGAGEMENT_BAIT =
  /\b(like if|share if|like and share|like & share|share this post|tag (a|\d+|three|two|your) friends?|tag someone|comment yes|type yes|vote by reacting|react with)\b/iu;
const EMOJI = /\p{Extended_Pictographic}/gu;
/** Words left out when matching a search keyword (so "pizza in Kota" matches "Kota pizza"). */
const STOP_WORDS = new Set([
  'in',
  'the',
  'a',
  'an',
  'and',
  'of',
  'for',
  'near',
  'me',
  'at',
  'to',
  'on',
  'best',
  'top',
]);

const squash = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const lower = (text) => squash(text).toLocaleLowerCase();
const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (text, word) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${escape(word)}($|[^\\p{L}\\p{N}])`, 'iu').test(text);

/** Whether `text` mentions the search term: every meaningful word of it, in any order. */
function mentions(text, term) {
  const words = lower(term)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !STOP_WORDS.has(word));
  return words.length > 0 && words.every((word) => hasWord(text, word));
}

/**
 * The words the post could be found by: the brand kit's search keywords and each part of its
 * place ("Talwandi, Kota" gives "Talwandi" and "Kota"), and the post's own keywords.
 */
export function searchTerms({ brandKit, keywords = [] } = {}) {
  const fromKit = String(brandKit?.keywords ?? '')
    .split(/[,;\n]+/)
    .map(squash)
    .filter(Boolean);
  const places = String(brandKit?.location ?? '')
    .split(',')
    .map(squash)
    .filter(Boolean);
  return {
    keywords: uniqueFolded([...fromKit, ...keywords.map(squash).filter(Boolean)]),
    places: uniqueFolded(places),
  };
}

const check = (id, title, weight, status, tip = null, field = null) => ({
  id,
  title,
  weight,
  status,
  tip: status === SCORE_STATUS.GOOD ? null : tip,
  field,
});

const quote = (items) =>
  items
    .slice(0, 2)
    .map((item) => `“${item}”`)
    .join(' or ');

/**
 * Scores one post. `caption` is the text as written (without the hashtag list), `hashtags` the
 * hashtag list, `media` the photos and videos, `platforms` the platforms chosen, and `brandKit`
 * and `keywords` give the search words. Returns `{ score, label, checks }`; `score` is 0..100,
 * or null when there is nothing to score yet.
 */
export function scorePost({
  caption = '',
  hashtags = [],
  media = [],
  platforms = [],
  brandKit = null,
  keywords = [],
} = {}) {
  const text = String(caption ?? '').trim();
  if (!text && media.length === 0) return { score: null, label: null, checks: [] };

  const instagramOnly =
    platforms.length > 0 && platforms.every((p) => p === SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT);
  const lines = text.split('\n').map((line) => line.trim());
  const opening = lines.find(Boolean) ?? '';
  const body = text.replace(/(^|\s)#[\p{L}\p{M}\p{N}_]+/gu, ' ');
  const bodyLength = [...squash(body)].length;
  const top = lower([...squash(text)].slice(0, SCORE_TOP_CHARS).join(''));
  const all = lower(text);
  const checks = [];

  // 1. The opening line: often all people read before "See more".
  const openingLength = [...opening].length;
  checks.push(
    check(
      'opening',
      'Short opening line',
      15,
      !opening
        ? SCORE_STATUS.FIX
        : openingLength <= OPENING_GOOD
          ? SCORE_STATUS.GOOD
          : openingLength <= OPENING_OK
            ? SCORE_STATUS.OK
            : SCORE_STATUS.FIX,
      opening
        ? `Your first line is ${openingLength} characters. Keep it under ${OPENING_GOOD}: on phones, people see only the first line or two before “See more”.`
        : 'Write a short first line that says what the post is about: it is often all people read.',
      'caption',
    ),
  );

  // 2. Search words near the top.
  const terms = searchTerms({ brandKit, keywords });
  const termList = [...terms.keywords, ...terms.places];
  const inTop = termList.some((term) => mentions(top, term));
  const anywhere = termList.some((term) => mentions(all, term));
  checks.push(
    check(
      'search',
      'Search words near the top',
      15,
      termList.length === 0
        ? SCORE_STATUS.OK
        : inTop
          ? SCORE_STATUS.GOOD
          : anywhere
            ? SCORE_STATUS.OK
            : SCORE_STATUS.FIX,
      termList.length === 0
        ? 'Add your search keywords and town in Brand kit › Be found in search, so posts can be checked for them.'
        : anywhere
          ? `Move a search word, such as ${quote(termList)}, into the first two lines, where Facebook and Google look first.`
          : `Use one search word, such as ${quote(termList)}, naturally in the first two lines, so people searching for it find this post.`,
      'caption',
    ),
  );

  // 3. A photo or video.
  checks.push(
    check(
      'media',
      'Photo or video',
      15,
      media.length > 0 ? SCORE_STATUS.GOOD : SCORE_STATUS.FIX,
      'Add a photo or video: posts with one get far more attention than text alone.',
      'media',
    ),
  );

  // 4. One clear next step.
  const asks = CALL_TO_ACTION.test(text) || CONTACT.test(text);
  checks.push(
    check(
      'action',
      'Clear next step',
      10,
      asks ? SCORE_STATUS.GOOD : SCORE_STATUS.FIX,
      'End with one clear next step: call, visit, order, book or comment.',
      'caption',
    ),
  );

  // 5. No engagement bait.
  const bait = text.match(ENGAGEMENT_BAIT)?.[0];
  checks.push(
    check(
      'bait',
      'No engagement bait',
      10,
      bait ? SCORE_STATUS.FIX : SCORE_STATUS.GOOD,
      `Remove “${bait}”: Facebook shows posts that ask for likes, shares or tags to fewer people.`,
      'caption',
    ),
  );

  // 6. Length.
  const longest = instagramOnly ? 1500 : 1000;
  checks.push(
    check(
      'length',
      'Good length',
      10,
      bodyLength < 20
        ? SCORE_STATUS.FIX
        : bodyLength <= 600
          ? SCORE_STATUS.GOOD
          : bodyLength <= longest
            ? SCORE_STATUS.OK
            : SCORE_STATUS.FIX,
      bodyLength < 20
        ? 'Add a sentence or two: say what it is, why it matters and what to do next.'
        : 'This is a long post. Most people read only the start, so keep the main point at the top and cut what is not needed.',
      'caption',
    ),
  );

  // 7. Hashtags: a few specific ones.
  const tags = uniqueFolded([...hashtags, ...extractHashtags(text)]);
  const [few, many] = instagramOnly ? [3, 15] : [1, 5];
  checks.push(
    check(
      'hashtags',
      'A few specific hashtags',
      10,
      tags.length === 0
        ? SCORE_STATUS.OK
        : tags.length >= few && tags.length <= many
          ? SCORE_STATUS.GOOD
          : tags.length > many * 2
            ? SCORE_STATUS.FIX
            : SCORE_STATUS.OK,
      tags.length === 0
        ? 'Add two or three specific hashtags, such as your town or what you sell.'
        : tags.length < few
          ? `Add a few more specific hashtags (${few} to ${many} work well on Instagram).`
          : `${tags.length} hashtags is a lot. ${instagramOnly ? 'Up to 15' : 'Three to five'} specific ones work better than many general ones.`,
      'hashtags',
    ),
  );

  // 8. Easy to read: short paragraphs, no shouting.
  const letters = text.match(/\p{L}/gu) ?? [];
  const capitals = text.match(/\p{Lu}/gu) ?? [];
  const shouting = letters.length >= 30 && capitals.length / letters.length > 0.6;
  const wall = bodyLength > 300 && !/\n/.test(text);
  checks.push(
    check(
      'readable',
      'Easy to read',
      5,
      shouting || wall ? SCORE_STATUS.OK : SCORE_STATUS.GOOD,
      shouting
        ? 'Most of the text is in capital letters, which reads as shouting. Use capitals only for a word or two.'
        : 'Break the text into short paragraphs with empty lines between them.',
      'caption',
    ),
  );

  // 9. Emojis: one or a few help people scan.
  const emojis = (text.match(EMOJI) ?? []).length;
  checks.push(
    check(
      'emojis',
      'A few emojis',
      5,
      emojis >= 1 && emojis <= 8 ? SCORE_STATUS.GOOD : SCORE_STATUS.OK,
      emojis === 0
        ? 'One or two emojis make a post easier to scan.'
        : `${emojis} emojis is a lot: too many can look like spam.`,
      'caption',
    ),
  );

  // 10. Photos described (alt text), for people who use screen readers.
  const pictures = media.filter((item) => item.kind !== MEDIA_KINDS.VIDEO);
  const described = pictures.filter((item) => String(item.altText ?? '').trim()).length;
  checks.push(
    check(
      'altText',
      'Photos described',
      5,
      pictures.length === 0 || described === pictures.length ? SCORE_STATUS.GOOD : SCORE_STATUS.OK,
      'Describe your photos (alt text), so people who use screen readers know what they show.',
      'altText',
    ),
  );

  const score = Math.round(checks.reduce((sum, c) => sum + c.weight * EARNED[c.status], 0));
  return { score, label: scoreLabel(score), checks };
}
