/**
 * "Make an AI video" (added 2026-12-12): the AI plans the scenes, each scene gets a free AI
 * picture, and the video editor animates them into an MP4 in the browser. No paid video model.
 */
import { AI_VIDEO_SCENE_LIMITS } from '@socialhub/shared';

export const SCENE_COUNTS = Object.freeze(
  Array.from(
    { length: AI_VIDEO_SCENE_LIMITS.SCENES_MAX - AI_VIDEO_SCENE_LIMITS.SCENES_MIN + 1 },
    (_, i) => AI_VIDEO_SCENE_LIMITS.SCENES_MIN + i,
  ),
);

/** The AI picture shape for each video shape (the editor's ids). */
const RATIO_FOR_SHAPE = Object.freeze({ portrait: '4:5', tall: '9:16', square: '1:1' });

/** The picture shape for the video, among the shapes the server offers (square at worst). */
export function pictureRatioFor(shape, offered = []) {
  const wanted = RATIO_FOR_SHAPE[shape] ?? '1:1';
  if (!offered.length || offered.includes(wanted)) return wanted;
  return offered.includes('1:1') ? '1:1' : offered[0];
}

/** About how long the video runs: the scenes at 3 s each, plus the 3 s end card. */
export const roughSeconds = (scenes) => scenes * 3 + 3;

const SHOTS = Object.freeze([
  'a wide, inviting first view',
  'a close-up of the finest detail',
  'the setting around it, seen from a beautiful angle',
  'the same place in warm evening light',
  'a calm view from above',
  'a final hero shot, bright and welcoming',
]);

/**
 * Scenes made without an AI writer (none is ready, or it failed): the idea seen in a series
 * of different shots, each a picture description for the free image model.
 */
export function templateScenes(idea, count = AI_VIDEO_SCENE_LIMITS.SCENES_DEFAULT) {
  const subject = String(idea ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');
  const n = Math.min(Math.max(count, AI_VIDEO_SCENE_LIMITS.SCENES_MIN), SHOTS.length);
  return {
    headline: '',
    cta: '',
    scenes: SHOTS.slice(0, n).map((shot) => ({
      picture: `${subject}: ${shot}. Main subject in the middle. Photorealistic premium advertising photo, rich colours, soft natural light, no text, letters or logos.`,
      label: '',
    })),
  };
}
