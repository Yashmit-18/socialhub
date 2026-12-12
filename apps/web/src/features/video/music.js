/**
 * Background music for "Video from photos", made in the browser. Two kinds:
 *  - moods: a short piece SocialHub writes for the video, note by note (chords that suit the
 *    mood, played by a soft piano, a warm pad and, for Bright, a light beat). Each piece is
 *    made for its video, so nobody else's song is used.
 *  - the user's own song, from a music file on their computer, cut to the video's length.
 * Both fade in at the start and out at the end. The music is drawn once into a sound buffer
 * (OfflineAudioContext); the preview plays that buffer and the recording mixes it into the
 * MP4. Nothing is sent anywhere.
 */

export const SAMPLE_RATE = 48_000;
/** A little sound after the last frame, so the file never ends on a click. */
const TAIL_SECONDS = 0.3;
export const MUSIC_FADE_IN = 0.4;
export const MUSIC_FADE_OUT = 2.5;
/** The ending chord rings at least this long before the video ends. */
const ENDING_SECONDS = 1.5;

export const MUSIC_MOODS = Object.freeze([
  Object.freeze({
    id: 'elegant',
    name: 'Warm and elegant',
    description: 'Slow, rich chords with soft bells. Suits homes and luxury.',
  }),
  Object.freeze({
    id: 'calm',
    name: 'Calm piano',
    description: 'A gentle piano over warm chords.',
  }),
  Object.freeze({
    id: 'bright',
    name: 'Bright and upbeat',
    description: 'A light beat and a happy tune. Suits offers and events.',
  }),
]);
export const NO_MUSIC = 'none';
export const OWN_SONG = 'song';
export const musicMoodById = (id) => MUSIC_MOODS.find((m) => m.id === id) ?? null;

export const SONG_LIMITS = Object.freeze({
  MAX_BYTES: 30_000_000,
  /** Only the start of a long song is kept: enough for any start point and video. */
  KEEP_SECONDS: 240,
  MIN_SECONDS: 1,
});
export const SONG_STARTS = Object.freeze([0, 10, 20, 30, 45, 60, 90, 120]);

const SONG_EXTENSIONS = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba)$/i;

/* ---------------------------------------------------------------- the pieces */

const CHORDS = Object.freeze({
  maj: [0, 4, 7],
  min: [0, 3, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  maj9: [0, 4, 7, 11, 14],
});

/**
 * Each mood: its speed, its key (for the checks), its chords (root note, kind) one per bar,
 * the chord it ends on, and how much room sound (reverb) it has. Notes are MIDI numbers
 * (60 is middle C).
 */
export const MOODS = Object.freeze({
  // D – A – Bm – G, a broken-chord piano with a slow melody on top.
  calm: {
    bpm: 72,
    key: 2, // D major
    chords: [
      [50, 'maj'],
      [45, 'maj'],
      [47, 'min'],
      [43, 'maj'],
    ],
    ending: [50, 'maj'],
    reverb: { seconds: 2.6, wet: 0.3 },
  },
  // Fmaj7 – Em7 – Dm7 – Cmaj9: a slow fall onto home, with pads and bells.
  elegant: {
    bpm: 60,
    key: 0, // C major
    chords: [
      [53, 'maj7'],
      [52, 'min7'],
      [50, 'min7'],
      [48, 'maj9'],
    ],
    ending: [48, 'maj9'],
    reverb: { seconds: 3.4, wet: 0.4 },
  },
  // G – Em – C – D with a bouncing pluck, a bass and a light beat.
  bright: {
    bpm: 104,
    key: 7, // G major
    chords: [
      [55, 'maj'],
      [52, 'min'],
      [48, 'maj'],
      [50, 'maj'],
    ],
    ending: [55, 'maj'],
    reverb: { seconds: 1.5, wet: 0.16 },
  },
});

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
/** The pitch classes (0 = C) of a mood's key. */
export const keyNotes = (mood) => MAJOR_SCALE.map((step) => (MOODS[mood].key + step) % 12);

/** A small, repeatable random number source: the same video always gets the same music. */
function seeded(text) {
  let a = [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const chordNotes = ([root, kind]) => CHORDS[kind].map((step) => root + step);

/** The chord note between `low` and `high` nearest to `previous` (the lower one on a tie). */
export function nearestChordNote(chord, previous, low, high) {
  const classes = new Set(chordNotes(chord).map((n) => n % 12));
  let best = null;
  for (let note = low; note <= high; note += 1) {
    if (!classes.has(note % 12)) continue;
    if (best === null || Math.abs(note - previous) < Math.abs(best - previous)) best = note;
  }
  return best;
}

/**
 * The notes of a `mood` piece `seconds` long: `{ voice, time, duration, midi, velocity, pan }`,
 * in time order. One chord per bar; the bar that starts at least 1.5 s before the end plays the
 * ending chord and rings to the end.
 */
export function musicPlan(mood, seconds) {
  const spec = MOODS[mood];
  if (!spec) throw new Error(`Unknown music: ${mood}`);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;
  const random = seeded(`${mood}:${seconds.toFixed(2)}`);
  const lastBar = Math.max(0, Math.floor((seconds - ENDING_SECONDS) / bar));
  const events = [];
  const add = (voice, time, duration, midi, velocity, extra = {}) => {
    if (time >= seconds - 0.05) return;
    events.push({ voice, time, duration, midi, velocity, pan: 0, ...extra });
  };
  // A touch of human timing and touch on the played parts; the beat stays exact.
  const human = (velocity) => velocity * (0.9 + random() * 0.18);
  const nudge = (time) => Math.max(0, time + (random() - 0.5) * 0.012);
  const roll = (time, notes, velocity, duration, voice = 'piano') =>
    notes.forEach((midi, i) =>
      add(voice, nudge(time + i * 0.045), duration, midi, human(velocity)),
    );

  let top = mood === 'calm' ? 78 : 79;
  for (let index = 0; index <= lastBar; index += 1) {
    const start = index * bar;
    const ending = index === lastBar;
    const chord = ending ? spec.ending : spec.chords[index % spec.chords.length];
    const [root, kind] = chord;
    const third = CHORDS[kind][1];
    const length = ending ? seconds - start + 1 : bar;
    const notes = chordNotes(chord);

    // The pad: the chord, held for the bar, an octave up from the root.
    notes.slice(0, 4).forEach((midi, i) =>
      add('pad', start, length, midi + 12, mood === 'elegant' ? 0.5 : 0.36, {
        pan: [-0.35, 0.35, -0.15, 0.15][i],
      }),
    );

    if (ending) {
      add(mood === 'calm' ? 'piano' : 'bass', start, length, root - 12, 0.55);
      roll(start, notes.map((n) => n + 12).slice(0, 4), 0.42, length);
      const last = nearestChordNote(chord, top, 69, 81);
      add(mood === 'elegant' ? 'bell' : 'piano', nudge(start + 0.2), length, last, human(0.42));
      continue;
    }

    if (mood === 'calm') {
      // Broken chord in eighths, letting the notes ring to the end of the bar.
      const shape = [0, 7, 12, 12 + third, 19, 12 + third, 12, 7];
      shape.forEach((step, i) => {
        const time = start + (i * beat) / 2;
        add(
          'piano',
          nudge(time),
          start + bar - time + 0.4,
          root + step,
          human(i === 0 ? 0.6 : 0.48),
        );
      });
      add('piano', start, bar + 0.5, root - 12, 0.5);
      top = nearestChordNote(chord, top, 69, 79);
      add('piano', nudge(start + 0.02), bar, top, human(0.5));
    } else if (mood === 'elegant') {
      add('bass', start, bar, root - 12, 0.5);
      roll(
        start,
        notes.slice(0, 4).map((n) => n + 12),
        0.36,
        bar + 0.6,
      );
      top = nearestChordNote(chord, top, 72, 84);
      add('bell', nudge(start + beat * 2.5), beat * 1.5, top, human(0.34));
      const below = nearestChordNote(chord, top - 3, 67, top - 1);
      if (below) add('bell', nudge(start + beat * 3), beat * 1.5, below, human(0.3));
    } else {
      // A bouncing pluck on the fifth, a bass under it and a light beat (from the second bar).
      const shape = [12, 7, 12 + third, 7, 19, 7, 12 + third, 7];
      shape.forEach((step, i) =>
        add('pluck', start + (i * beat) / 2, beat * 0.45, root + step, human(i % 2 ? 0.4 : 0.55), {
          pan: i % 2 ? 0.25 : -0.25,
        }),
      );
      for (const [at, hold] of [
        [0, 1.4],
        [1.5, 0.45],
        [2, 1.4],
        [3.5, 0.45],
      ]) {
        add('bass', start + at * beat, hold * beat, root - 12, 0.6);
      }
      add('kick', start, 0.4, null, 0.8);
      add('kick', start + beat * 2, 0.4, null, 0.7);
      if (index >= 1 || lastBar < 3) {
        for (const at of [1, 3]) add('clap', start + at * beat, 0.25, null, 0.5);
        for (const at of [0.5, 1.5, 2.5, 3.5]) add('hat', start + at * beat, 0.1, null, 0.5);
      }
    }
  }
  events.sort((a, b) => a.time - b.time);
  return { mood, bpm: spec.bpm, bar, seconds, reverb: spec.reverb, events };
}

/** When the music fades: in over the first 0.4 s, out over the last 2.5 s (less when short). */
export function fadePoints(seconds) {
  const fadeIn = Math.min(MUSIC_FADE_IN, seconds / 4);
  const fadeOut = Math.min(MUSIC_FADE_OUT, seconds * 0.3);
  return { fadeIn, fadeOutStart: seconds - fadeOut, end: seconds };
}

/** The song start points that leave at least 5 seconds of the song: 0:00, 0:10, … */
export const songStarts = (songSeconds) =>
  SONG_STARTS.filter((s) => s === 0 || s < songSeconds - 5);

/** 75 → "1:15" */
export const clock = (seconds) => {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/* ------------------------------------------------------------ making the sound */

/** Whether this browser can make the music (it still needs an MP4 type with sound to record). */
export const canMakeMusic = () =>
  typeof AudioContext !== 'undefined' && typeof OfflineAudioContext !== 'undefined';

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

function applyFade(param, seconds) {
  const { fadeIn, fadeOutStart, end } = fadePoints(seconds);
  param.setValueAtTime(0, 0);
  param.linearRampToValueAtTime(1, fadeIn);
  // Holds at full until the fade out. A smooth (cosine) fade sounds more natural than a
  // straight line; no other change may share its start time, so the curve starts at 1.
  const curve = Float32Array.from({ length: 64 }, (_, i) => Math.cos((i / 63) * (Math.PI / 2)));
  param.setValueCurveAtTime(curve, fadeOutStart, Math.max(0.01, end - fadeOutStart));
}

/**
 * A room sound (reverb) that dies away over about `seconds`, from `input` into `out`: a few
 * short echoes that feed back, softened each time round, blurred by two all-pass filters, with
 * different echo times on the left and the right. Much cheaper to make than a recorded room.
 */
function room(ctx, input, out, seconds) {
  const mono = ctx.createGain();
  mono.channelCount = 1;
  mono.channelCountMode = 'explicit';
  input.connect(mono);
  const sides = ctx.createChannelMerger(2);
  sides.connect(out);
  const allPass = (from, delaySeconds) => {
    // v = x + g·v(−D); y = −g·v + v(−D)
    const sum = ctx.createGain();
    const delay = ctx.createDelay(0.05);
    delay.delayTime.value = delaySeconds;
    const back = ctx.createGain();
    back.gain.value = 0.5;
    const front = ctx.createGain();
    front.gain.value = -0.5;
    const result = ctx.createGain();
    from.connect(sum);
    sum.connect(delay).connect(back).connect(sum);
    sum.connect(front).connect(result);
    delay.connect(result);
    return result;
  };
  [
    [0.0253, 0.0297, 0.0341, 0.0377],
    [0.0263, 0.0311, 0.0353, 0.0389],
  ].forEach((echoes, side) => {
    const echoesOut = ctx.createGain();
    echoesOut.gain.value = 0.25;
    for (const delaySeconds of echoes) {
      const delay = ctx.createDelay(0.1);
      delay.delayTime.value = delaySeconds;
      const soften = ctx.createBiquadFilter();
      soften.type = 'lowpass';
      soften.frequency.value = 4200;
      // No peak at the cut-off (Q is in dB here; the default 1 dB lifts it): with a peak, that
      // pitch would come back louder each time round and the sound would run away.
      soften.Q.value = -6;
      const back = ctx.createGain();
      // Down by 60 dB after `seconds`.
      back.gain.value = 10 ** ((-3 * delaySeconds) / seconds);
      mono.connect(delay);
      delay.connect(soften).connect(back).connect(delay);
      soften.connect(echoesOut);
    }
    allPass(allPass(echoesOut, side ? 0.0061 : 0.0053), side ? 0.0127 : 0.0119).connect(
      sides,
      0,
      side,
    );
  });
}

function noiseSound(ctx) {
  const random = seeded('noise');
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = random() * 2 - 1;
  return buffer;
}

/**
 * Each voice below plays one note into `out` (the note's own output) and returns when its
 * last sound stops, so the note can be unplugged after that.
 */

/**
 * A soft piano: a warm body that rings (low notes longer) and a bright edge that fades fast,
 * so each note mellows as it fades. Two fixed layers instead of a moving filter: a filter whose
 * setting moves is worked out again for every sample, which made the music slow to make.
 */
function piano(ctx, out, note, kit) {
  const { time, duration, midi, velocity } = note;
  const ring = Math.min(2.4, Math.max(0.6, 1.7 - (midi - 48) * 0.03));
  const end = time + duration;
  const stops = [
    [kit.pianoBody, 0.15, ring, 0],
    [kit.pianoEdge, 0.07, 0.12, 4],
  ].map(([wave, level, fade, detune]) => {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(wave);
    osc.frequency.value = hz(midi);
    osc.detune.value = detune;
    const gain = ctx.createGain();
    const peak = level * velocity;
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.006);
    gain.gain.setTargetAtTime(peak * 0.55, time + 0.006, 0.12);
    gain.gain.setTargetAtTime(0, time + 0.2, fade);
    gain.gain.setTargetAtTime(0, end, 0.25);
    osc.connect(gain).connect(out);
    const stop = Math.min(end + 1.2, time + 0.2 + fade * 5);
    osc.start(time);
    osc.stop(stop);
    return stop;
  });
  return Math.max(...stops);
}

/** A soft bell: a pure tone with a quick shimmer above it. */
function bell(ctx, out, note) {
  const { time, duration, midi, velocity } = note;
  const stops = [
    [1, 1, 1.4],
    [3, 0.22, 0.35],
    [4.01, 0.12, 0.2],
  ].map(([ratio, level, ring]) => {
    const osc = ctx.createOscillator();
    osc.frequency.value = hz(midi) * ratio;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(0.11 * velocity * level, time + 0.004);
    gain.gain.setTargetAtTime(0, time + 0.004, ring);
    gain.gain.setTargetAtTime(0, time + duration, 0.4);
    osc.connect(gain).connect(out);
    const stop = Math.min(time + duration + 2, time + ring * 6);
    osc.start(time);
    osc.stop(stop);
    return stop;
  });
  return Math.max(...stops);
}

/** A warm pad: two slightly detuned saw waves, softened, that swell in and out. */
function pad(ctx, out, note) {
  const { time, duration, midi, velocity } = note;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1100;
  filter.Q.value = 0.3;
  const gain = ctx.createGain();
  const peak = 0.03 * velocity;
  const swell = Math.min(0.9, duration / 3);
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(peak, time + swell);
  gain.gain.setValueAtTime(peak, time + duration);
  gain.gain.setTargetAtTime(0, time + duration, 0.35);
  filter.connect(gain).connect(out);
  const stop = time + duration + 2;
  for (const detune of [-7, 7]) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = hz(midi);
    osc.detune.value = detune;
    osc.connect(filter);
    osc.start(time);
    osc.stop(stop);
  }
  return stop;
}

function bass(ctx, out, note) {
  const { time, duration, midi, velocity } = note;
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = hz(midi);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 500;
  const gain = ctx.createGain();
  const peak = 0.3 * velocity;
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(peak, time + 0.012);
  gain.gain.setTargetAtTime(peak * 0.65, time + 0.012, 0.3);
  gain.gain.setTargetAtTime(0, time + duration, 0.08);
  osc.connect(filter).connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + duration + 0.8);
  return time + duration + 0.8;
}

/** A twangy edge that is gone almost at once, over a round tone that lasts a little longer. */
function pluck(ctx, out, note) {
  const { time, midi, velocity } = note;
  const stops = [
    ['sawtooth', 0.05, 0.05],
    ['triangle', 0.11, 0.16],
  ].map(([type, level, fade]) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = hz(midi);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(level * velocity, time + 0.003);
    gain.gain.setTargetAtTime(0, time + 0.003, fade);
    osc.connect(gain).connect(out);
    osc.start(time);
    osc.stop(time + fade * 7);
    return time + fade * 7;
  });
  return Math.max(...stops);
}

function kick(ctx, out, note) {
  const { time, velocity } = note;
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(150, time);
  osc.frequency.exponentialRampToValueAtTime(48, time + 0.12);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(0.45 * velocity, time + 0.003);
  gain.gain.setTargetAtTime(0, time + 0.003, 0.09);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + 0.6);
  return time + 0.6;
}

function noiseHit(ctx, out, note, kit, { type, frequency, q, level, ring }) {
  const { time, velocity } = note;
  const source = ctx.createBufferSource();
  source.buffer = kit.noise;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = frequency;
  filter.Q.value = q;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(level * velocity, time + 0.002);
  gain.gain.setTargetAtTime(0, time + 0.002, ring);
  source.connect(filter).connect(gain).connect(out);
  source.start(time, (time * 7.3) % 0.5);
  source.stop(time + 0.4);
  return time + 0.4;
}

const VOICES = {
  piano,
  bell,
  pad,
  bass,
  pluck,
  kick,
  hat: (ctx, out, note, kit) =>
    noiseHit(ctx, out, note, kit, {
      type: 'highpass',
      frequency: 7500,
      q: 0.7,
      level: 0.09,
      ring: 0.025,
    }),
  clap: (ctx, out, note, kit) =>
    noiseHit(ctx, out, note, kit, {
      type: 'bandpass',
      frequency: 1600,
      q: 0.9,
      level: 0.3,
      ring: 0.06,
    }),
};

/** Plays `note` with its voice through its own output (panned when it has a side). */
function playNote(ctx, bus, note, kit) {
  let out;
  if (note.pan && ctx.createStereoPanner) {
    out = ctx.createStereoPanner();
    out.pan.value = note.pan;
  } else {
    out = ctx.createGain();
  }
  out.connect(bus);
  return { out, stop: VOICES[note.voice](ctx, out, note, kit) };
}

/** Turns the loudest point of `buffer` to `peak` (louder or quieter). */
function setPeak(buffer, peak, { louder = true } = {}) {
  let highest = 0;
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i += 1) highest = Math.max(highest, Math.abs(data[i]));
  }
  // Never put broken sound into a video.
  if (!Number.isFinite(highest)) throw new Error('The music could not be made. Try another kind.');
  if (!highest || (!louder && highest <= peak)) return buffer;
  const scale = peak / highest;
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i += 1) data[i] *= scale;
  }
  return buffer;
}

function newContext(seconds) {
  return new OfflineAudioContext(2, Math.ceil((seconds + TAIL_SECONDS) * SAMPLE_RATE), SAMPLE_RATE);
}

/** How far ahead notes are set up while the music is being made. */
const CHUNK_SECONDS = 2;

/**
 * Plays a mood's notes into a sound buffer `seconds` long, faded in and out.
 *
 * The notes are set up a couple of seconds ahead as the music is made, and each finished note
 * is unplugged: a note left plugged in is still worked through to the end, which made a
 * 50-second piece take 10–20 seconds instead of about 2. The sound is exactly the same.
 */
export async function renderMood(mood, seconds) {
  const plan = musicPlan(mood, seconds);
  const ctx = newContext(seconds);
  const fade = ctx.createGain();
  applyFade(fade.gain, seconds);
  fade.connect(ctx.destination);
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -16;
  glue.knee.value = 12;
  glue.ratio.value = 3;
  glue.attack.value = 0.01;
  glue.release.value = 0.25;
  glue.connect(fade);
  const bus = ctx.createGain();
  bus.connect(glue);
  const wet = ctx.createGain();
  wet.gain.value = plan.reverb.wet;
  wet.connect(glue);
  room(ctx, bus, wet, plan.reverb.seconds);

  // A wave from its overtones (index 1 is the note itself), at the level given.
  const wave = (overtones) =>
    ctx.createPeriodicWave(new Float32Array(overtones.length), Float32Array.from(overtones), {
      disableNormalization: true,
    });
  const kit = {
    pianoBody: wave([0, 1, 0.42, 0.12, 0.05]),
    pianoEdge: wave([0, 0, 0.3, 0.32, 0.22, 0.14, 0.09, 0.06, 0.04]),
    noise: noiseSound(ctx),
  };

  const { events } = plan;
  let next = 0;
  let playing = [];
  const setUp = (until) => {
    for (; next < events.length && events[next].time < until; next += 1) {
      playing.push(playNote(ctx, bus, events[next], kit));
    }
  };
  setUp(CHUNK_SECONDS);
  for (let at = CHUNK_SECONDS; at < seconds; at += CHUNK_SECONDS) {
    ctx.suspend(at).then(() => {
      try {
        playing = playing.filter((note) => {
          if (note.stop >= at) return true;
          note.out.disconnect();
          return false;
        });
        setUp(at + CHUNK_SECONDS);
      } finally {
        ctx.resume();
      }
    });
  }
  return setPeak(await ctx.startRendering(), 0.8);
}

/**
 * Reads a music file from the computer. Throws an Error with a message for the person when it
 * is not a music file, is too big or cannot be read. Keeps the first 4 minutes.
 */
export async function decodeSong(file) {
  const isAudio = file?.type?.startsWith('audio/') || SONG_EXTENSIONS.test(file?.name ?? '');
  if (!isAudio) throw new Error('Choose a music file, such as an MP3 or M4A.');
  if (file.size > SONG_LIMITS.MAX_BYTES) {
    throw new Error('This music file is too big. Choose one under 30 MB.');
  }
  let buffer;
  try {
    buffer = await new OfflineAudioContext(2, 1, SAMPLE_RATE).decodeAudioData(
      await file.arrayBuffer(),
    );
  } catch {
    throw new Error('This file could not be played. Try an MP3 or M4A file.');
  }
  if (buffer.duration < SONG_LIMITS.MIN_SECONDS) {
    throw new Error('This music file is too short.');
  }
  const seconds = buffer.duration;
  const keep = Math.min(buffer.length, SONG_LIMITS.KEEP_SECONDS * buffer.sampleRate);
  if (keep < buffer.length) {
    const short = new AudioBuffer({
      length: keep,
      numberOfChannels: buffer.numberOfChannels,
      sampleRate: buffer.sampleRate,
    });
    for (let c = 0; c < buffer.numberOfChannels; c += 1) {
      short.copyToChannel(buffer.getChannelData(c).subarray(0, keep), c);
    }
    buffer = short;
  }
  return { name: file.name, seconds, buffer };
}

/** The song from `startAt` seconds, cut to `seconds` and faded; a short song starts again. */
export async function renderSong(song, { seconds, startAt = 0 }) {
  const ctx = newContext(seconds);
  const source = ctx.createBufferSource();
  source.buffer = song.buffer;
  source.loop = true;
  const fade = ctx.createGain();
  applyFade(fade.gain, seconds);
  source.connect(fade).connect(ctx.destination);
  source.start(0, startAt < song.buffer.duration ? startAt : 0);
  // Only ever quieter: a song's own loudness is kept, short of clipping in the MP4.
  return setPeak(await ctx.startRendering(), 0.89, { louder: false });
}

/** The sound buffer for a choice ('none', a mood id or 'song'), or null for no music. */
export async function makeMusic({ choice, seconds, song = null, startAt = 0 }) {
  if (!choice || choice === NO_MUSIC) return null;
  if (choice === OWN_SONG) {
    if (!song) throw new Error('Choose a music file first.');
    return renderSong(song, { seconds, startAt });
  }
  return renderMood(choice, seconds);
}

/** Plays a sound buffer out loud (the preview). Returns a function that stops it. */
export function playMusic(buffer) {
  const ctx = new AudioContext();
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  ctx.resume?.();
  source.start();
  return () => {
    try {
      source.stop();
    } catch {
      // Already stopped.
    }
    ctx.close?.();
  };
}
