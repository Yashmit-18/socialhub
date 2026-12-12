import { SOCIAL_PLATFORMS, storyFileIssues } from '@socialhub/shared';
import { INSPECTION_STATUS, MEDIA_KINDS } from './composerState.js';

/**
 * Stories (Facebook Pages and Instagram): one photo or one video, shown for 24 hours, without
 * text. "Post as a story" is the composer's `story` choice (the whole post is a story); "Also
 * share it as a story" in the Publish dialog adds a story copy next to the post.
 */
export const STORY_PLATFORMS = Object.freeze([
  SOCIAL_PLATFORMS.FACEBOOK_PAGE,
  SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT,
]);

const PLATFORM_LABEL = {
  [SOCIAL_PLATFORMS.FACEBOOK_PAGE]: 'Facebook',
  [SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT]: 'Instagram',
};

/** True when the post has exactly one photo or video. */
export function oneFile(media) {
  return (
    media.length === 1 &&
    (media[0].kind === MEDIA_KINDS.IMAGE || media[0].kind === MEDIA_KINDS.VIDEO)
  );
}

/** The chosen platforms that take stories. */
export function storyPlatforms(selectedAccounts) {
  return STORY_PLATFORMS.filter((platform) =>
    selectedAccounts.some((account) => account.platform === platform),
  );
}

/** Where the story goes, in words: "Facebook", "Instagram" or "Facebook and Instagram". */
export function storyWhere(selectedAccounts) {
  return storyPlatforms(selectedAccounts)
    .map((platform) => PLATFORM_LABEL[platform])
    .join(' and ');
}

/** Whether a story is offered: one photo or video, and a Page or Instagram account chosen. */
export function canBeStory(state, selectedAccounts) {
  return oneFile(state.media) && storyPlatforms(selectedAccounts).length > 0;
}

/** The choice as saved and sent: it only counts while the post has one photo or video. */
export function storyChosen(state) {
  return state.story === true && oneFile(state.media);
}

/**
 * Why the post's file cannot be a story on `platform` (shared rules: type, size, and for
 * videos length and, on Facebook, the tall 9:16 shape). The size and length count once the
 * browser has read them; nothing is held against the file before that.
 */
export function storyFileProblems(item, platform) {
  if (!item) return [];
  const read = item.inspection === INSPECTION_STATUS.DONE;
  return storyFileIssues(
    {
      kind: item.kind,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      width: read ? item.width : null,
      height: read ? item.height : null,
      durationSec: read ? item.durationSec : null,
    },
    platform,
  );
}

/**
 * The problems of the post's one file as a story on each chosen platform, as
 * `[{ platform, label, message }]` (empty = it can be one everywhere).
 */
export function storyProblems(state, selectedAccounts) {
  if (!oneFile(state.media)) return [];
  const [item] = state.media;
  return storyPlatforms(selectedAccounts).flatMap((platform) =>
    storyFileProblems(item, platform).map((message) => ({
      platform,
      label: PLATFORM_LABEL[platform],
      message,
    })),
  );
}
