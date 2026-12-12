import { SOCIAL_PLATFORMS, reelIssues } from '@socialhub/shared';
import { INSPECTION_STATUS, MEDIA_KINDS } from './composerState.js';

/**
 * "Post as a Reel" (Facebook Pages only): the composer's `facebookReel` choice. A Reel is one
 * video and nothing else; several videos become one Reel each (one post per video).
 */

/** True when the post has files and every one is a video. */
export function onlyVideos(media) {
  return media.length > 0 && media.every((item) => item.kind === MEDIA_KINDS.VIDEO);
}

/** Whether the choice is offered: a Facebook Page is chosen and the post is videos only. */
export function canBeReel(state, selectedAccounts) {
  return (
    onlyVideos(state.media) &&
    selectedAccounts.some((account) => account.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE)
  );
}

/** The choice as saved and sent: it only counts while every file is a video. */
export function reelChosen(state) {
  return state.facebookReel === true && onlyVideos(state.media);
}

/**
 * Why one video cannot be a Facebook Reel (shared rules: 9:16, at least 540×960, 3 to 90
 * seconds), once the browser has read its size and length; nothing before that.
 */
export function videoReelIssues(item) {
  if (item.kind !== MEDIA_KINDS.VIDEO || item.inspection !== INSPECTION_STATUS.DONE) return [];
  return reelIssues({ width: item.width, height: item.height, durationSec: item.durationSec });
}
