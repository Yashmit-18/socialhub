/**
 * "Track link clicks": adds UTM tags to the web links in a caption, so that the website's
 * analytics (Google Analytics and similar) can tell visits that came from this post. Only
 * http(s) links are changed, a link that already has UTM tags is left alone, WhatsApp chat links
 * (wa.me) are left alone because no website analytics sees them, and everything else in the text
 * stays exactly as it was.
 */
import { isWhatsappLink } from '@socialhub/shared';

/** A web link, up to white space or a character that cannot end it in running text. */
const LINK = /\bhttps?:\/\/[^\s<>"'`]+/giu;
/** Punctuation that ends a sentence rather than the link ("see https://x.com/a."). */
const TRAILING = /[.,!?;:)\]}]+$/u;

/** The web links in `text` without trailing punctuation, in order. */
export function findLinks(text) {
  const out = [];
  for (const match of String(text ?? '').matchAll(LINK)) {
    const link = match[0].replace(TRAILING, '');
    if (link.length > 'https://'.length) out.push({ link, index: match.index });
  }
  return out;
}

const hasUtm = (url) =>
  [...url.searchParams.keys()].some((key) => key.toLowerCase().startsWith('utm_'));

/** Lower-case letters, digits and hyphens: safe in any analytics report. */
export const campaignName = (value) =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    // "é" becomes "e" plus an accent mark: the mark is dropped, the letter kept.
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'socialhub';

/** The links in `text` that can be tracked: valid web links without UTM tags, not WhatsApp. */
export function untrackedLinks(text) {
  return findLinks(text).filter(({ link }) => {
    try {
      return !hasUtm(new URL(link)) && !isWhatsappLink(link);
    } catch {
      return false;
    }
  });
}

/**
 * `{ text, count }`: `text` with UTM tags added to each untracked link (source, medium and
 * campaign), and how many links were changed. The fragment (#…) stays at the end of a link.
 */
export function addLinkTracking(text, { source = 'facebook', medium = 'social', campaign } = {}) {
  const original = String(text ?? '');
  const links = untrackedLinks(original);
  if (links.length === 0) return { text: original, count: 0 };
  let result = '';
  let last = 0;
  for (const { link, index } of links) {
    const url = new URL(link);
    url.searchParams.set('utm_source', source);
    url.searchParams.set('utm_medium', medium);
    url.searchParams.set('utm_campaign', campaignName(campaign));
    result += original.slice(last, index) + url.toString();
    last = index + link.length;
  }
  result += original.slice(last);
  return { text: result, count: links.length };
}
