/**
 * "Share on Facebook" for a group task: Facebook's own Share dialog, where the person chooses
 * "Share to a group", picks the group and posts. Meta removed posting in groups from its API
 * (April 2024), so SocialHub never posts in a group itself: this only opens Facebook's window.
 *
 * Meta documents the dialog as https://www.facebook.com/dialog/share with app_id, display and
 * href, and says it lets people share "in groups" without Facebook Login or App Review
 * (developers.facebook.com/docs/sharing/reference/share-dialog and /docs/sharing/web, read
 * 2026-12-12). Without the app id (an older server), the plain sharer.php link is used.
 */

const isWebLink = (value) => {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
};

/** What a task shares on Facebook: its live Page post, else the share's own link, else null. */
export const shareTarget = (task) =>
  isWebLink(task?.pagePost?.url) ?? isWebLink(task?.share?.link) ?? null;

/** The words to paste with the share: this group's version or the share's text (no link). */
export const shareWords = (task) => (task?.message || task?.share?.message || '').trim();

/** Facebook's Share dialog for `href`, or null when there is nothing to share. */
export function facebookShareUrl(href, appId) {
  const link = isWebLink(href);
  if (!link) return null;
  if (typeof appId === 'string' && /^\d{1,32}$/.test(appId)) {
    const url = new URL('https://www.facebook.com/dialog/share');
    url.searchParams.set('app_id', appId);
    url.searchParams.set('display', 'page');
    url.searchParams.set('href', link);
    return url.toString();
  }
  const url = new URL('https://www.facebook.com/sharer/sharer.php');
  url.searchParams.set('u', link);
  return url.toString();
}
