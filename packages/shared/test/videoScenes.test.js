import { describe, expect, it } from 'vitest';
import { AI_VIDEO_SCENE_LIMITS, aiVideoScenesSchema, cleanVideoScenes } from '../src/index.js';

describe('AI video scenes', () => {
  it('checks the idea and the number of scenes', () => {
    expect(aiVideoScenesSchema.parse({ idea: ' Villas ' })).toEqual({
      idea: 'Villas',
      scenes: AI_VIDEO_SCENE_LIMITS.SCENES_DEFAULT,
      useBrandStyle: true,
    });
    expect(aiVideoScenesSchema.safeParse({ idea: 'ab' }).success).toBe(false);
    expect(aiVideoScenesSchema.safeParse({ idea: 'Villas', scenes: 2 }).success).toBe(false);
    expect(aiVideoScenesSchema.safeParse({ idea: 'Villas', scenes: 6 }).success).toBe(true);
    expect(aiVideoScenesSchema.safeParse({ idea: 'Villas', other: 1 }).success).toBe(false);
  });

  it('keeps usable scenes, cleans labels and cuts long text at a word', () => {
    const long = 'A garden and pool for your whole family every day';
    const plan = cleanVideoScenes(
      {
        headline: '"Your dream villa awaits you in beautiful Kota, Rajasthan, India 🏡"',
        cta: 'Book a site visit #today',
        scenes: [
          { picture: '  A grand white villa\n at golden hour  ', label: 'Luxury ✨ living' },
          { picture: 'tiny', label: 'dropped' },
          { picture: 'A lush garden with a pool at dusk', label: long },
          null,
        ],
      },
      4,
    );
    expect(plan).toEqual({
      headline: 'Your dream villa awaits you in beautiful Kota,',
      cta: 'Book a site visit',
      scenes: [
        { picture: 'A grand white villa at golden hour', label: 'Luxury living' },
        { picture: 'A lush garden with a pool at dusk', label: 'A garden and pool for your' },
      ],
    });
    for (const scene of plan.scenes) {
      expect([...scene.label].length).toBeLessThanOrEqual(AI_VIDEO_SCENE_LIMITS.LABEL_MAX);
    }
  });

  it('keeps at most the asked number of scenes and gives null when none is usable', () => {
    const scenes = Array.from({ length: 8 }, (_, i) => ({ picture: `Picture number ${i + 1}` }));
    expect(cleanVideoScenes({ scenes }, 3).scenes).toHaveLength(3);
    expect(cleanVideoScenes({ scenes }, 99).scenes).toHaveLength(AI_VIDEO_SCENE_LIMITS.SCENES_MAX);
    expect(cleanVideoScenes({ scenes: [{ picture: '' }] })).toBeNull();
    expect(cleanVideoScenes(null)).toBeNull();
  });
});
