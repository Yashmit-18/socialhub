// The music's notes, fades and song start points. The sound itself is made with Web Audio,
// which jsdom does not have: that is checked in a real browser.
import { describe, expect, it } from 'vitest';
import {
  clock,
  decodeSong,
  fadePoints,
  keyNotes,
  makeMusic,
  MOODS,
  MUSIC_MOODS,
  musicPlan,
  nearestChordNote,
  NO_MUSIC,
  songStarts,
} from './music.js';
import { MP4_TYPES_WITH_SOUND, pickVideoType } from './slideshow.js';

const pitched = (plan) => plan.events.filter((e) => e.midi !== null);

describe('music pieces', () => {
  it('offers the three kinds, Warm and elegant first', () => {
    expect(MUSIC_MOODS.map((m) => m.name)).toEqual([
      'Warm and elegant',
      'Calm piano',
      'Bright and upbeat',
    ]);
    expect(MUSIC_MOODS.every((m) => MOODS[m.id])).toBe(true);
  });

  it.each(MUSIC_MOODS.map((m) => m.id))('%s: every note is in the key', (mood) => {
    const plan = musicPlan(mood, 33);
    const key = new Set(keyNotes(mood));
    for (const note of pitched(plan)) expect(key.has(note.midi % 12)).toBe(true);
  });

  it.each(MUSIC_MOODS.map((m) => m.id))(
    '%s: notes in order, inside the video, at sensible pitches and levels',
    (mood) => {
      for (const seconds of [4, 9, 33, 53]) {
        const plan = musicPlan(mood, seconds);
        expect(plan.events.length).toBeGreaterThan(0);
        const times = plan.events.map((e) => e.time);
        expect(times).toEqual([...times].sort((a, b) => a - b));
        for (const note of plan.events) {
          expect(note.time).toBeGreaterThanOrEqual(0);
          expect(note.time).toBeLessThan(seconds);
          expect(note.duration).toBeGreaterThan(0);
          expect(note.velocity).toBeGreaterThan(0);
          expect(note.velocity).toBeLessThanOrEqual(1);
          expect(Math.abs(note.pan)).toBeLessThanOrEqual(1);
          if (note.midi !== null) {
            expect(note.midi).toBeGreaterThanOrEqual(28);
            expect(note.midi).toBeLessThanOrEqual(96);
          }
        }
      }
    },
  );

  it.each(MUSIC_MOODS.map((m) => m.id))(
    '%s: ends on its home chord, ringing to the end',
    (mood) => {
      for (const seconds of [4, 9, 12.5, 33, 53]) {
        const plan = musicPlan(mood, seconds);
        const lastPadStart = Math.max(
          ...plan.events.filter((e) => e.voice === 'pad').map((e) => e.time),
        );
        const ending = plan.events.filter((e) => e.voice === 'pad' && e.time === lastPadStart);
        // The lowest pad note of the ending is the key's home note, and it rings to the end.
        expect(Math.min(...ending.map((e) => e.midi)) % 12).toBe(MOODS[mood].key);
        for (const note of ending) expect(note.time + note.duration).toBeGreaterThan(seconds);
        // It starts at least a second and a half before the end, so it is heard.
        expect(lastPadStart).toBeLessThanOrEqual(Math.max(0, seconds - 1.5));
      }
    },
  );

  it('is the same every time for the same video, and has a beat only when Bright', () => {
    expect(musicPlan('calm', 20)).toEqual(musicPlan('calm', 20));
    const drums = (mood) =>
      musicPlan(mood, 20).events.filter((e) => ['kick', 'clap', 'hat'].includes(e.voice));
    expect(drums('calm')).toEqual([]);
    expect(drums('elegant')).toEqual([]);
    // The kick on the first and third beat of every bar.
    const bright = musicPlan('bright', 20);
    const kicks = drums('bright').filter((e) => e.voice === 'kick');
    expect(kicks[0].time).toBe(0);
    expect(kicks[1].time).toBeCloseTo(bright.bar / 2);
  });

  it('keeps the tune to chord notes, moving as little as it can', () => {
    // From F♯5 (78) over an A chord: E5 (76) is nearest.
    expect(nearestChordNote([45, 'maj'], 78, 69, 79)).toBe(76);
    // On a tie the lower note.
    expect(nearestChordNote([47, 'min'], 76, 69, 79)).toBe(74);
    expect(() => musicPlan('opera', 10)).toThrow('Unknown music');
  });
});

describe('fades', () => {
  it('fades in over 0.4 s and out over the last 2.5 s', () => {
    expect(fadePoints(20)).toEqual({ fadeIn: 0.4, fadeOutStart: 17.5, end: 20 });
  });

  it('keeps the fades short on a short video', () => {
    const { fadeIn, fadeOutStart, end } = fadePoints(4);
    expect(fadeIn).toBe(0.4);
    expect(end - fadeOutStart).toBeCloseTo(1.2);
    expect(fadeOutStart).toBeGreaterThan(fadeIn);
  });
});

describe('own song', () => {
  it('offers start points that leave at least 5 seconds of the song', () => {
    expect(songStarts(3)).toEqual([0]);
    expect(songStarts(25)).toEqual([0, 10]);
    expect(songStarts(200)).toEqual([0, 10, 20, 30, 45, 60, 90, 120]);
  });

  it('shows times as minutes and seconds', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(75)).toBe('1:15');
    expect(clock(204.6)).toBe('3:25');
  });

  it('turns away files that are not music, or too big, before reading them', async () => {
    await expect(decodeSong(new File(['x'], 'villa.jpg', { type: 'image/jpeg' }))).rejects.toThrow(
      'Choose a music file, such as an MP3 or M4A.',
    );
    const big = new File(['x'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(big, 'size', { value: 31_000_000 });
    await expect(decodeSong(big)).rejects.toThrow('too big');
  });

  it('needs a file chosen, and no music means no sound', async () => {
    await expect(makeMusic({ choice: NO_MUSIC, seconds: 10 })).resolves.toBeNull();
    await expect(makeMusic({ choice: 'song', seconds: 10 })).rejects.toThrow(
      'Choose a music file first.',
    );
  });
});

describe('video type with sound', () => {
  it('picks H.264 with AAC sound first, and nothing when sound cannot be recorded', () => {
    expect(pickVideoType(() => true, { sound: true })).toBe(MP4_TYPES_WITH_SOUND[0]);
    expect(pickVideoType(() => true, { sound: true })).toContain('mp4a.40.2');
    expect(pickVideoType((t) => !t.includes('mp4a') && t !== 'video/mp4', { sound: true })).toBe(
      null,
    );
    // Without sound, unchanged.
    expect(pickVideoType(() => true)).toBe('video/mp4;codecs=avc1.640028');
  });
});
