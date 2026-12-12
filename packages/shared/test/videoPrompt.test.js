import { describe, expect, it } from 'vitest';
import { AI_VIDEO_PROMPT_LIMITS, aiVideoPromptSchema, composeVideoPrompt } from '../src/index.js';

describe('Google Flow video prompt', () => {
  it('adds the shape, the sound and no-text lines after the scene', () => {
    expect(composeVideoPrompt({ scene: '  A cup of chai \n steaming. ' })).toBe(
      'A cup of chai steaming. Vertical 9:16 video for Reels: keep the main subject in the centre of the frame. Audio: natural sounds of the scene only, no music and no speech. No on-screen text, captions, subtitles, logos or watermarks.',
    );
    const wide = composeVideoPrompt({ scene: 'Chai.', shape: '16:9', sound: 'none' });
    expect(wide).toContain('Wide 16:9 video.');
    expect(wide).toContain('Audio: quiet natural sound only');
  });

  it('quotes the voice-over exactly, with its double quotes made single', () => {
    const text = composeVideoPrompt({
      scene: 'Chai.',
      sound: 'voice',
      speech: 'Fresh “masala” chai,\n every "morning"',
    });
    expect(text).toContain(
      `Audio: a warm, clear voice-over says exactly: "Fresh 'masala' chai, every 'morning'" No other speech`,
    );
    // Without words, a voice-over falls back to natural sound.
    expect(composeVideoPrompt({ scene: 'Chai.', sound: 'voice' })).toContain(
      'Audio: natural sounds of the scene only',
    );
  });

  it('never grows past the limit', () => {
    const text = composeVideoPrompt({ scene: 'a '.repeat(3000) });
    expect([...text].length).toBe(AI_VIDEO_PROMPT_LIMITS.PROMPT_MAX);
  });

  it('checks the request: an idea, known shapes and sounds, words for a voice', () => {
    expect(aiVideoPromptSchema.parse({ idea: ' Villas ' })).toEqual({
      idea: 'Villas',
      shape: '9:16',
      sound: 'ambient',
      useBrandStyle: true,
    });
    expect(aiVideoPromptSchema.safeParse({ idea: '' }).success).toBe(false);
    expect(aiVideoPromptSchema.safeParse({ idea: 'x', shape: '1:1' }).success).toBe(false);
    expect(aiVideoPromptSchema.safeParse({ idea: 'x', sound: 'voice' }).success).toBe(false);
    expect(
      aiVideoPromptSchema.safeParse({ idea: 'x', sound: 'voice', speech: 'Hello' }).success,
    ).toBe(true);
    expect(aiVideoPromptSchema.safeParse({ idea: 'x', extra: 1 }).success).toBe(false);
  });
});
