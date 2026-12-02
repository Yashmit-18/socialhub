/**
 * Words the Analytics screen shows for states (sync, missing insights). Kept here so the
 * section components stay markup only.
 */
import { ANALYTICS_SOURCES } from '@socialhub/shared';
import { timeAgo } from '../../lib/utils.js';

/** An account's insights sync: its words and the state that colours its dot. */
export function syncState(sync) {
  if (!sync?.last) return { text: 'Never synced', state: 'idle' };
  if (sync.active) return { text: 'Syncing…', state: 'active' };
  if (sync.last.status === 'FAILED') {
    return {
      text: `Last sync failed${sync.last.error ? `: ${sync.last.error.message}` : ''}`,
      state: 'failed',
    };
  }
  const at = sync.lastSuccess?.finishedAt;
  return at
    ? { text: `Synced ${timeAgo(at)}`, state: 'done' }
    : { text: 'Never synced', state: 'idle' };
}

/**
 * Why there are no insights for this range, said once, where the insights would be.
 * `demoView`: the person chose "Demo data (made up)"; `serverSource`: where this server reads
 * insights from (META, SIMULATED, or null when reading them is switched off).
 */
export function missingInsightsSentence({ demoView, serverSource }) {
  if (demoView) {
    return 'No demo data has been made for these accounts yet. Use "Make demo insights" while the server runs in demo mode.';
  }
  if (serverSource === ANALYTICS_SOURCES.SIMULATED) {
    return 'This server makes demo insights only and never reads them from Meta. To see them, choose "Demo data (made up)" under Insights.';
  }
  if (serverSource === ANALYTICS_SOURCES.META) {
    return 'Reach, views and engagement come only from Meta, and none has been read yet for this range: sync the accounts to read them.';
  }
  return 'Reach, views and engagement come only from Meta: reading insights from Meta is not switched on for this server yet, so they show as unavailable.';
}

/** The numbers shown for a post, in the order of the columns. */
export const POST_METRICS = Object.freeze(['views', 'likes', 'comments', 'shares', 'reach']);

/** How the posts list can be ordered: `[sortBy, label]` (always highest or newest first). */
export const POST_SORTS = Object.freeze([
  ['publishedAt', 'Newest first'],
  ['views', 'Most views'],
  ['likes', 'Most likes'],
  ['comments', 'Most comments'],
  ['shares', 'Most shares'],
  ['reach', 'Highest reach'],
]);

const PERMISSION_SENTENCES = {
  pages_read_user_content:
    'Likes and comments on photo and text posts need the Facebook permission pages_read_user_content.',
  read_insights:
    'Reach needs the Facebook permission read_insights, and Facebook only reports it for Pages with 100 or more likes.',
};

/**
 * What the missing Facebook permissions mean for the numbers, as one paragraph. A permission
 * this screen has no sentence for is named as it is.
 */
export function missingPermissionsText(names = []) {
  const known = names.filter((name) => PERMISSION_SENTENCES[name]);
  const unknown = names.filter((name) => !PERMISSION_SENTENCES[name]);
  return [
    ...known.map((name) => PERMISSION_SENTENCES[name]),
    unknown.length ? `Facebook also asks for: ${unknown.join(', ')}.` : null,
    `Add the ${names.length === 1 ? 'permission' : 'permissions'} to the Meta app and reconnect Facebook under Accounts to grant ${names.length === 1 ? 'it' : 'them'}. Until then these numbers show as unavailable.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Why the posts of this range have no numbers yet. `demoView` and `serverSource` as in
 * missingInsightsSentence.
 */
export function missingPostNumbersSentence({ demoView, serverSource }) {
  if (demoView) {
    return 'No demo numbers have been made for these posts yet. Use "Make demo insights" while the server runs in demo mode.';
  }
  if (serverSource === ANALYTICS_SOURCES.SIMULATED) {
    return 'This server only makes demo numbers and never reads them from Meta. Pick "Demo data (made up)" in the Insights filter to see them.';
  }
  if (serverSource === ANALYTICS_SOURCES.META) {
    return 'Sync insights to read the numbers for these posts.';
  }
  return 'Reading post numbers from Meta is not switched on for this server yet.';
}
