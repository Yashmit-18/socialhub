/**
 * "Make a video with Google Flow": helpers for the dialog. SocialHub writes the prompt; the
 * person makes the video on Google Flow with their own Google account and adds the download.
 * Nothing here contacts Flow.
 */
import { AI_VIDEO_PROMPT_LIMITS, MEDIA_KINDS, MEDIA_MIME_TYPES } from '@socialhub/shared';

/** Google Flow, Google's AI video studio (labs.google/fx/tools/flow now opens this address). */
export const FLOW_URL = 'https://flow.google.com/';

export const FLOW_SHAPES = Object.freeze([
  { id: '9:16', name: 'Tall 9:16', hint: 'Reels and Stories', flow: 'portrait (9:16)' },
  { id: '16:9', name: 'Wide 16:9', hint: 'The feed', flow: 'landscape (16:9)' },
]);

export const FLOW_SOUNDS = Object.freeze([
  ['ambient', 'Natural sounds of the scene'],
  ['music', 'Soft background music'],
  ['voice', 'A voice-over says…'],
  ['none', 'Quiet, no music'],
]);

/** The video types a post takes (MP4 and QuickTime), for the file picker. */
export const VIDEO_ACCEPT = MEDIA_MIME_TYPES[MEDIA_KINDS.VIDEO].join(',');

const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;

/** A first idea for the video: the caption's first sentence, without links, hashtags or emojis. */
export function startingIdea(caption) {
  const sentence =
    String(caption ?? '')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/#[\p{L}\p{M}\p{N}_]+/gu, ' ')
      .replace(EMOJI, '')
      .split(/\n|(?<=[.!?])\s+/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .find((s) => [...s].length >= 3) ?? '';
  return [...sentence].slice(0, AI_VIDEO_PROMPT_LIMITS.IDEA_MAX).join('');
}

/** Text as one sentence: spaces squashed, a full stop added when it has no end mark. */
const asSentence = (text) => {
  const plain = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return /[.!?]$/.test(plain) ? plain : `${plain}.`;
};

/**
 * The scene without an AI writer: the person's idea, the brand's visual style, and the camera
 * and mood a short advert needs. composeVideoPrompt adds the shape, sound and no-text lines.
 */
export function templateScene({ idea, style = '' }) {
  return [
    asSentence(idea),
    String(style ?? '').trim() ? `Visual style: ${asSentence(style)}` : null,
    'One smooth, continuous cinematic shot with a slow camera movement, beautiful natural light, rich detail and a premium, inviting mood, like a short advert.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Whether a picked file is a video a post can take. */
export const isPostVideo = (file) =>
  Boolean(file) && MEDIA_MIME_TYPES[MEDIA_KINDS.VIDEO].includes(file.type);
