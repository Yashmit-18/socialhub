import { MEDIA_KINDS } from '@socialhub/shared';
import { Clapperboard, Music, Play, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { cn } from '../../lib/utils.js';
import { clipWords, posterTextFromCaption } from '../ai/poster.js';
import { dataUrlToBlob, fetchImage } from '../ai/stamp.js';
import {
  canMakeMusic,
  clock,
  decodeSong,
  makeMusic,
  MUSIC_MOODS,
  musicMoodById,
  NO_MUSIC,
  OWN_SONG,
  playMusic,
  songStarts,
} from './music.js';
import {
  DEFAULT_SECONDS,
  END_CARD_SECONDS,
  hasTitleCard,
  makeScene,
  paintFrame,
  pickVideoType,
  preparePhoto,
  PREVIEW_PARTS,
  previewTime,
  recordVideo,
  SECONDS_PER_PHOTO,
  TITLE_CARD_SECONDS,
  VIDEO_LIMITS,
  VIDEO_SHAPES,
  videoFileName,
  videoShapeById,
} from './slideshow.js';

/** The largest frame: photos are prepared once for it, so changing the shape needs no reload. */
const LARGEST = { width: 1080, height: 1920 };
const PREVIEW_WIDTH = 240;

const megabytes = (bytes) => `${(bytes / 1_000_000).toFixed(1)} MB`;
/** How long the choices must stay still before the music is made ahead, in the background. */
const MUSIC_AHEAD_MS = 700;
/**
 * A finished video this much shorter than planned lost its end: a busy computer can make the
 * browser's recorder drop the last seconds. The person is told, so the closing card is not lost
 * without notice.
 */
const SHORT_BY_SECONDS = 1;

/** The line under the music choice. */
function musicHint(choice, canAddSound) {
  if (!canAddSound) {
    return 'This browser cannot add sound to the video. Use Google Chrome or Microsoft Edge on a computer for music.';
  }
  if (choice === NO_MUSIC) return 'The video will have no sound.';
  const mood = musicMoodById(choice);
  return mood ? `${mood.description} Made by SocialHub for this video, so it is free to use.` : '';
}

/**
 * What the text starts as: the caption's first sentence, then the saved details: the Property
 * poster (project name, tagline, phone, address, RERA number), the Brand kit's location and the
 * WhatsApp number of "Add WhatsApp link".
 */
function startingText(workspace, caption) {
  const saved = workspace.propertyPoster ?? {};
  const fromPoster = [saved.headline, saved.headlineAccent].filter(Boolean).join(' ');
  const whatsapp = workspace.whatsapp?.number ?? '';
  const clip = (value, max) => clipWords(String(value ?? ''), max);
  return {
    headline:
      posterTextFromCaption(caption).headline ||
      clipWords(fromPoster, VIDEO_LIMITS.HEADLINE_MAX) ||
      '',
    cta: clip(saved.cta, VIDEO_LIMITS.CTA_MAX),
    // Without a poster phone number, the WhatsApp number (as on the posters).
    phone: clip(saved.phone || whatsapp, VIDEO_LIMITS.PHONE_MAX),
    address: clip(saved.address || workspace.brandKit?.location, VIDEO_LIMITS.ADDRESS_MAX),
    whatsapp: clip(whatsapp, VIDEO_LIMITS.WHATSAPP_MAX),
    rera: clip(saved.registration, VIDEO_LIMITS.RERA_MAX),
    title: clip(saved.projectName, VIDEO_LIMITS.TITLE_MAX),
    subtitle: clip(saved.projectTagline || saved.tagline, VIDEO_LIMITS.SUBTITLE_MAX),
  };
}

/**
 * The video editor. "Make an AI video" opens it too, with its AI pictures (`inPost` false: they
 * are not in the post, so there is nothing to replace) and the AI's labels and text filled in.
 */
export function VideoDialog({
  photos,
  media,
  caption,
  onDone,
  onClose,
  initialLabels,
  initialText,
  inPost = true,
  title = 'Video from your photos',
  description = 'Your photos become a short video with a slow zoom, music, your headline and your contact details. It is made here in your browser.',
}) {
  const { workspace } = useWorkspace();
  const kit = useMemo(() => workspace.brandKit ?? {}, [workspace.brandKit]);
  const mimeType = useMemo(() => pickVideoType(), []);
  // The MP4 type with sound, when this browser can make music and record it.
  const soundType = useMemo(
    () => (canMakeMusic() ? pickVideoType(undefined, { sound: true }) : null),
    [],
  );
  const [musicChoice, setMusicChoice] = useState(() => (soundType ? MUSIC_MOODS[0].id : NO_MUSIC));
  const [song, setSong] = useState(null);
  const [songStart, setSongStart] = useState(0);
  const [songReading, setSongReading] = useState(false);
  const [songError, setSongError] = useState(null);
  const [musicState, setMusicState] = useState({ key: null, ready: false, error: null });
  const musicRef = useRef({ key: null, promise: null });
  const songInputRef = useRef(null);
  const [included, setIncluded] = useState(() =>
    photos.slice(0, VIDEO_LIMITS.PHOTOS_MAX).map((p) => p.id),
  );
  const [labels, setLabels] = useState(() => ({ ...initialLabels }));
  const [shape, setShape] = useState(VIDEO_SHAPES[0].id);
  const [seconds, setSeconds] = useState(DEFAULT_SECONDS);
  const [endCard, setEndCard] = useState(true);
  const [withLogo, setWithLogo] = useState(Boolean(kit.logo));
  const [text, setText] = useState(() => ({
    ...startingText(workspace, caption),
    ...Object.fromEntries(Object.entries(initialText ?? {}).filter(([, value]) => value)),
  }));
  // On from the start when there is a logo or a project name to open with.
  const [titleCard, setTitleCard] = useState(() =>
    Boolean(kit.logo || workspace.propertyPoster?.projectName),
  );
  // What the still preview shows: the title card, the photos or the closing card.
  const [look, setLook] = useState(PREVIEW_PARTS.PHOTOS);
  const [replace, setReplace] = useState(true);
  const [images, setImages] = useState({});
  const [logo, setLogo] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const canvasRef = useRef(null);
  const abortRef = useRef(null);

  // Decode the photos (and the logo) once, for the preview and the recording.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        for (const photo of photos.slice(0, VIDEO_LIMITS.PHOTOS_MAX * 2)) {
          const source = media.getFile?.(photo.id) ?? photo.previewUrl;
          const blob = source instanceof Blob ? source : await fetchImage(source);
          const image = await preparePhoto(blob, LARGEST);
          if (cancelled) return;
          setImages((current) => ({ ...current, [photo.id]: image }));
        }
        if (kit.logo) {
          const image = await createImageBitmap(dataUrlToBlob(kit.logo));
          if (!cancelled) setLogo(image);
        }
      } catch {
        if (!cancelled) setLoadError('A photo could not be loaded. Try again in a moment.');
      }
    })();
    return () => {
      cancelled = true;
    };
    // Loaded once for the photos the dialog opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stop a recording when the dialog closes; free the finished video's link.
  useEffect(() => {
    const recorder = abortRef;
    return () => recorder.current?.abort();
  }, []);
  const resultUrl = result?.url;
  useEffect(() => {
    if (!resultUrl) return undefined;
    return () => URL.revokeObjectURL(resultUrl);
  }, [resultUrl]);

  const chosen = photos.filter((p) => included.includes(p.id));
  const ready = chosen.length > 0 && chosen.every((p) => images[p.id]);
  const scene = useMemo(
    () =>
      ready
        ? makeScene({
            shape,
            photos: chosen.map((p) => ({ image: images[p.id], label: labels[p.id] ?? '' })),
            logo: withLogo ? logo : null,
            text,
            kit,
            seconds,
            endCard,
            titleCard,
          })
        : null,
    // `chosen` follows `included`, `photos` and `images`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      ready,
      shape,
      included,
      images,
      labels,
      withLogo,
      logo,
      text,
      kit,
      seconds,
      endCard,
      titleCard,
    ],
  );
  const { width, height } = videoShapeById(shape);
  const total = scene?.plan.total ?? 0;
  const recording = progress !== null;
  const enough = chosen.length >= VIDEO_LIMITS.PHOTOS_MIN;

  // The music, made once for its choice and the video's length, and kept until they change.
  const musicOn = Boolean(soundType) && musicChoice !== NO_MUSIC;
  const needsSong = musicOn && musicChoice === OWN_SONG && !song;
  const musicKey =
    !musicOn || needsSong || !total
      ? null
      : musicChoice === OWN_SONG
        ? `${OWN_SONG}|${song.id}|${songStart}|${total}`
        : `${musicChoice}|${total}`;
  const musicName =
    musicChoice === OWN_SONG ? `“${song?.name ?? ''}”` : musicMoodById(musicChoice)?.name;
  const loadMusic = useCallback(() => {
    if (!musicKey) return Promise.resolve(null);
    if (musicRef.current.key !== musicKey) {
      const key = musicKey;
      const promise = makeMusic({ choice: musicChoice, seconds: total, song, startAt: songStart });
      musicRef.current = { key, promise };
      promise.then(
        () => setMusicState({ key, ready: true, error: null }),
        (err) => {
          // Tried again on the next play or make.
          if (musicRef.current.key === key) musicRef.current = { key: null, promise: null };
          setMusicState({
            key,
            ready: false,
            error: err?.message || 'The music could not be made. Try again.',
          });
        },
      );
    }
    return musicRef.current.promise;
  }, [musicKey, musicChoice, total, song, songStart]);
  const musicReady = !musicKey || (musicState.key === musicKey && musicState.ready);
  const musicError = musicKey && musicState.key === musicKey ? musicState.error : null;

  // Makes the music in the background once the choices stay still, so it is ready to play.
  useEffect(() => {
    if (!musicKey) return undefined;
    const timer = setTimeout(() => loadMusic().catch(() => {}), MUSIC_AHEAD_MS);
    return () => clearTimeout(timer);
  }, [musicKey, loadMusic]);

  // The preview: a still frame with the headline in, or the whole video, with its music,
  // while playing (from when the music is ready).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!scene || !canvas || result) return undefined;
    if (!playing) {
      paintFrame(canvas, scene, previewTime(scene.plan, look));
      return undefined;
    }
    let frame = 0;
    let stopMusic = null;
    let cancelled = false;
    loadMusic()
      .catch(() => null)
      .then((music) => {
        if (cancelled) return;
        if (music) stopMusic = playMusic(music);
        const startedAt = performance.now();
        const tick = () => {
          const t = (performance.now() - startedAt) / 1000;
          paintFrame(canvas, scene, Math.min(t, scene.plan.total));
          if (t < scene.plan.total) frame = requestAnimationFrame(tick);
          else setPlaying(false);
        };
        frame = requestAnimationFrame(tick);
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      stopMusic?.();
    };
  }, [scene, playing, result, loadMusic, look]);

  async function chooseSong(file) {
    if (!file) return;
    changed();
    setSongError(null);
    setSongReading(true);
    try {
      const decoded = await decodeSong(file);
      setSong({ ...decoded, id: `${file.name}:${file.size}:${file.lastModified}` });
      setSongStart(0);
    } catch (err) {
      setSongError(err?.message || 'This file could not be played. Try an MP3 or M4A file.');
    } finally {
      setSongReading(false);
    }
  }

  const changed = () => {
    setError(null);
    if (result) setResult(null);
  };
  /** Changes the text; `part` is what the preview then shows (where the change is seen). */
  const setPart = (patch, part = null) => {
    changed();
    setText((current) => ({ ...current, ...patch }));
    if (part) setLook(part);
  };
  const cardShown = titleCard || endCard;
  const emptyTitleCard = titleCard && !hasTitleCard(text, withLogo ? logo : null);
  const lookOptions = [
    ...(scene?.plan.titleCard ? [[PREVIEW_PARTS.TITLE, 'Title card']] : []),
    [PREVIEW_PARTS.PHOTOS, 'Photos'],
    ...(endCard ? [[PREVIEW_PARTS.END, 'Closing card']] : []),
  ];
  const toggle = (id) => {
    changed();
    setIncluded((current) =>
      current.includes(id)
        ? current.filter((x) => x !== id)
        : current.length < VIDEO_LIMITS.PHOTOS_MAX
          ? photos.filter((p) => p.id === id || current.includes(p.id)).map((p) => p.id)
          : current,
    );
  };

  async function make() {
    if (!scene || !mimeType || needsSong) return;
    setPlaying(false);
    setError(null);
    setProgress(0);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const music = await loadMusic();
      if (controller.signal.aborted) {
        throw new DOMException('The video was cancelled.', 'AbortError');
      }
      const blob = await recordVideo({
        scene,
        mimeType: music ? soundType : mimeType,
        music,
        onProgress: setProgress,
        signal: controller.signal,
      });
      setResult({
        blob,
        url: URL.createObjectURL(blob),
        seconds: Math.round(total),
        planned: total,
        music: music ? musicName : null,
      });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'The video could not be made. Try again.');
      }
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  }

  const add = () => {
    const file = new File([result.blob], videoFileName(), { type: 'video/mp4' });
    onDone(file, inPost && replace ? chosen.map((p) => p.id) : []);
  };

  const footer = recording ? (
    <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
      Cancel
    </Button>
  ) : (
    <>
      <Button variant="secondary" onClick={onClose}>
        Close
      </Button>
      {result ? (
        <>
          <Button variant="secondary" onClick={() => setResult(null)}>
            Change it
          </Button>
          <Button onClick={add}>Add the video to the post</Button>
        </>
      ) : (
        <Button disabled={!scene || !mimeType || !enough || needsSong} onClick={make}>
          <Clapperboard className="h-4 w-4" aria-hidden="true" />
          Make the video{total ? ` (${Math.round(total)} s)` : ''}
        </Button>
      )}
    </>
  );

  return (
    <Modal
      open
      onClose={recording ? undefined : onClose}
      dismissible={!recording}
      size="xl"
      title={title}
      description={description}
      footer={footer}
    >
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-4">
          {!mimeType && (
            <Callout tone="warning" title="This browser cannot make MP4 videos.">
              Open SocialHub in Google Chrome or Microsoft Edge (version 126 or newer) on a computer
              to make the video.
            </Callout>
          )}
          {loadError && <Callout tone="danger">{loadError}</Callout>}
          {error && (
            <Callout tone="danger" role="alert">
              {error}
            </Callout>
          )}
          {result?.short && (
            <Callout tone="warning" role="alert" title="The video came out shorter than planned.">
              It is {result.seconds} of {Math.round(result.planned)} seconds, so its end
              {endCard ? ', with the closing card,' : ''} may be missing. This can happen when the
              computer is busy. Click “Change it”, then “Make the video” again: a second try is
              usually complete.
            </Callout>
          )}

          <fieldset disabled={recording}>
            <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
              Photos, in the order of the post
            </legend>
            <p className="mb-2 text-xs text-muted">
              {VIDEO_LIMITS.PHOTOS_MIN} to {VIDEO_LIMITS.PHOTOS_MAX} photos. A label, such as
              “Living room”, shows on its photo.
            </p>
            <ul className="space-y-2" aria-label="Photos in the video">
              {photos.map((photo, i) => {
                const on = included.includes(photo.id);
                return (
                  <li key={photo.id} className="flex items-center gap-3">
                    <label className="flex shrink-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={!on && included.length >= VIDEO_LIMITS.PHOTOS_MAX}
                        onChange={() => toggle(photo.id)}
                        aria-label={`Use photo ${i + 1} (${photo.fileName})`}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600"
                      />
                      <img
                        src={photo.previewUrl}
                        alt=""
                        className={cn('h-12 w-12 rounded-lg object-cover', !on && 'opacity-40')}
                      />
                    </label>
                    <Input
                      className="min-w-0 flex-1"
                      aria-label={`Label for photo ${i + 1}`}
                      maxLength={VIDEO_LIMITS.LABEL_MAX}
                      placeholder="Label (optional)"
                      disabled={!on}
                      value={labels[photo.id] ?? ''}
                      onChange={(e) => {
                        changed();
                        setLabels((current) => ({ ...current, [photo.id]: e.target.value }));
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          </fieldset>

          <fieldset disabled={recording} className="space-y-4">
            <Input
              label="Headline (top)"
              maxLength={VIDEO_LIMITS.HEADLINE_MAX}
              placeholder="For example: More than a home, a complete lifestyle"
              value={text.headline}
              onChange={(e) => setPart({ headline: e.target.value })}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Call to action (bottom)"
                maxLength={VIDEO_LIMITS.CTA_MAX}
                placeholder="Book your site visit today"
                value={text.cta}
                onChange={(e) => setPart({ cta: e.target.value }, PREVIEW_PARTS.PHOTOS)}
              />
              <Input
                label="Phone (bottom)"
                maxLength={VIDEO_LIMITS.PHONE_MAX}
                placeholder="+91 98290 12345"
                value={text.phone}
                onChange={(e) => setPart({ phone: e.target.value }, PREVIEW_PARTS.PHOTOS)}
              />
            </div>
            <Input
              label="Address (bottom)"
              maxLength={VIDEO_LIMITS.ADDRESS_MAX}
              placeholder="Talwandi, Kota"
              value={text.address}
              onChange={(e) => setPart({ address: e.target.value }, PREVIEW_PARTS.PHOTOS)}
            />
            <SegmentedControl
              label="Shape"
              model="radio"
              size="sm"
              options={VIDEO_SHAPES.map((s) => [s.id, s.name])}
              value={shape}
              onChange={(value) => {
                changed();
                setShape(value);
              }}
            />
            {shape === 'tall' && (
              <p className="text-xs text-muted">
                Tall fills a phone screen. Facebook may show only the middle of it in the feed, so
                the text stays there.
              </p>
            )}
            <Select
              label="Each photo shows for"
              value={String(seconds)}
              onChange={(e) => {
                changed();
                setSeconds(Number(e.target.value));
              }}
            >
              {SECONDS_PER_PHOTO.map((s) => (
                <option key={s} value={s}>
                  {s} seconds
                </option>
              ))}
            </Select>
            <div className="space-y-2">
              <Select
                label="Background music"
                value={soundType ? musicChoice : NO_MUSIC}
                disabled={!soundType}
                hint={musicHint(musicChoice, Boolean(soundType))}
                onChange={(e) => {
                  changed();
                  setMusicChoice(e.target.value);
                }}
              >
                <option value={NO_MUSIC}>No music</option>
                {MUSIC_MOODS.map((mood) => (
                  <option key={mood.id} value={mood.id}>
                    {mood.name}
                  </option>
                ))}
                <option value={OWN_SONG}>My own music file</option>
              </Select>
              {musicOn && musicChoice === OWN_SONG && (
                <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={songReading}
                      onClick={() => songInputRef.current?.click()}
                    >
                      <Music className="h-3.5 w-3.5" aria-hidden="true" />
                      {song ? 'Choose another music file' : 'Choose a music file'}
                    </Button>
                    <input
                      ref={songInputRef}
                      type="file"
                      accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.flac"
                      aria-label="Music file"
                      tabIndex={-1}
                      className="sr-only"
                      onChange={(e) => {
                        chooseSong(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    {songReading && (
                      <span className="text-xs text-muted" role="status">
                        Reading the music…
                      </span>
                    )}
                    {song && !songReading && (
                      <span className="min-w-0 truncate text-sm text-slate-700 dark:text-slate-200">
                        {song.name} ({clock(song.seconds)})
                      </span>
                    )}
                  </div>
                  {songError && (
                    <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                      {songError}
                    </p>
                  )}
                  {song && songStarts(song.seconds).length > 1 && (
                    <Select
                      label="Start the song at"
                      value={String(songStart)}
                      onChange={(e) => {
                        changed();
                        setSongStart(Number(e.target.value));
                      }}
                    >
                      {songStarts(song.seconds).map((s) => (
                        <option key={s} value={s}>
                          {clock(s)}
                        </option>
                      ))}
                    </Select>
                  )}
                  <p className="text-xs text-muted">
                    Use only music you own or have permission to use. Facebook can mute or take down
                    a video with a song you have no rights to. A song shorter than the video starts
                    again from the beginning.
                  </p>
                </div>
              )}
              {musicError && musicError !== error && (
                <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                  {musicError}
                </p>
              )}
            </div>
            <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={titleCard}
                  onChange={(e) => {
                    changed();
                    setTitleCard(e.target.checked);
                    setLook(e.target.checked ? PREVIEW_PARTS.TITLE : PREVIEW_PARTS.PHOTOS);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600"
                />
                Start with a title card ({TITLE_CARD_SECONDS} seconds)
              </label>
              {titleCard && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Title"
                    maxLength={VIDEO_LIMITS.TITLE_MAX}
                    placeholder="Royal Prime Villa"
                    value={text.title}
                    onChange={(e) => setPart({ title: e.target.value }, PREVIEW_PARTS.TITLE)}
                  />
                  <Input
                    label="Small line under it"
                    maxLength={VIDEO_LIMITS.SUBTITLE_MAX}
                    placeholder="Premium villa township"
                    value={text.subtitle}
                    onChange={(e) => setPart({ subtitle: e.target.value }, PREVIEW_PARTS.TITLE)}
                  />
                </div>
              )}
              {emptyTitleCard && (
                <p className="text-xs text-muted">
                  Add a title, a small line or your logo, or the video starts with the first photo.
                </p>
              )}
            </div>
            <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={endCard}
                  onChange={(e) => {
                    changed();
                    setEndCard(e.target.checked);
                    setLook(e.target.checked ? PREVIEW_PARTS.END : PREVIEW_PARTS.PHOTOS);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600"
                />
                End with a closing card ({END_CARD_SECONDS} seconds)
              </label>
              {endCard && (
                <Input
                  label="WhatsApp number"
                  maxLength={VIDEO_LIMITS.WHATSAPP_MAX}
                  placeholder="+91 98290 12345"
                  hint="The closing card shows your logo, headline, call to action, phone, WhatsApp number and address. The same number as the phone shows once, as “Call or WhatsApp”."
                  value={text.whatsapp}
                  onChange={(e) => setPart({ whatsapp: e.target.value }, PREVIEW_PARTS.END)}
                />
              )}
            </div>
            {cardShown && (
              <Input
                label="RERA number (small, on the cards)"
                maxLength={VIDEO_LIMITS.RERA_MAX}
                placeholder="RAJ/P/2024/1234"
                value={text.rera}
                onChange={(e) =>
                  setPart(
                    { rera: e.target.value },
                    endCard ? PREVIEW_PARTS.END : PREVIEW_PARTS.TITLE,
                  )
                }
              />
            )}
            <div className="space-y-2 text-sm text-slate-700 dark:text-slate-200">
              {kit.logo && (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={withLogo}
                    onChange={(e) => {
                      changed();
                      setWithLogo(e.target.checked);
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-brand-600"
                  />
                  Show my logo
                </label>
              )}
              {inPost && (
                <>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={replace}
                      onChange={(e) => setReplace(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-brand-600"
                    />
                    Replace these photos with the video in this post
                  </label>
                  <p className="pl-6 text-xs text-muted">
                    Facebook cannot post photos and a video together.
                  </p>
                </>
              )}
            </div>
          </fieldset>
        </div>

        <div className="space-y-3 md:w-[260px]">
          <div
            className="mx-auto overflow-hidden rounded-xl bg-slate-900"
            style={{ width: PREVIEW_WIDTH, height: Math.round((PREVIEW_WIDTH * height) / width) }}
          >
            {result ? (
              <video
                src={result.url}
                controls
                playsInline
                onLoadedMetadata={(e) => {
                  // The real length: the first photo is held while the recorder starts.
                  const seconds = e.currentTarget.duration;
                  if (Number.isFinite(seconds)) {
                    setResult((current) =>
                      current
                        ? {
                            ...current,
                            seconds: Math.round(seconds),
                            short: seconds < current.planned - SHORT_BY_SECONDS,
                          }
                        : current,
                    );
                  }
                }}
                aria-label="The finished video"
                className="h-full w-full"
              />
            ) : (
              <canvas
                ref={canvasRef}
                width={PREVIEW_WIDTH * 2}
                height={Math.round((PREVIEW_WIDTH * 2 * height) / width)}
                role="img"
                aria-label="Preview of the video"
                className="h-full w-full"
              />
            )}
          </div>
          {!scene && !loadError && (
            <p className="text-center text-xs text-muted" role="status">
              {enough ? 'Loading your photos…' : 'Choose at least 2 photos.'}
            </p>
          )}
          {playing && !musicReady && (
            <p className="text-center text-xs text-muted" role="status">
              Getting the music ready…
            </p>
          )}
          {scene && !result && !recording && !playing && lookOptions.length > 1 && (
            <div className="flex justify-center">
              <SegmentedControl
                label="Show in the preview"
                model="radio"
                size="sm"
                options={lookOptions}
                value={lookOptions.some(([value]) => value === look) ? look : PREVIEW_PARTS.PHOTOS}
                onChange={setLook}
              />
            </div>
          )}
          {scene && !result && !recording && (
            <div className="flex justify-center">
              <Button variant="secondary" size="sm" onClick={() => setPlaying((p) => !p)}>
                {playing ? (
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {playing ? 'Stop the preview' : 'Play the preview'}
              </Button>
            </div>
          )}
          {recording && (
            <div className="space-y-1.5" role="status">
              <div
                className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/10"
                aria-hidden="true"
              >
                <div
                  className="h-full rounded-full bg-brand-600 transition-[width]"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
              <p className="text-xs text-muted">
                {musicReady
                  ? `Making the video: ${Math.round(progress * total)} of ${Math.round(total)} seconds.`
                  : 'Getting the music ready…'}{' '}
                Keep this tab open and in front until it is done.
              </p>
            </div>
          )}
          {result && (
            <p className="text-center text-xs text-muted">
              {result.seconds} seconds, {megabytes(result.blob.size)}, MP4.{' '}
              {result.music ? `Music: ${result.music}.` : 'No music.'}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

/**
 * "Make a video from photos" in the composer's photos section, shown when the post has two or
 * more photos and uploads work. The video is made in the browser and added like any video.
 *
 * `media` is the composer's media manager (getFile, removeMedia) and `onAddFiles` its addFiles.
 */
export function VideoFromPhotosButton({ items, media, onAddFiles, caption = '', className }) {
  const [open, setOpen] = useState(false);
  const photos = items.filter((item) => item.kind === MEDIA_KINDS.IMAGE && item.previewUrl);
  if (!onAddFiles || photos.length < VIDEO_LIMITS.PHOTOS_MIN) return null;

  const done = (file, replaced) => {
    for (const id of replaced) media.removeMedia(id);
    onAddFiles([file]);
    setOpen(false);
    toast.success('The video is in your post', {
      description: replaced.length
        ? 'It replaces the photos it was made from.'
        : 'The photos are still in the post: Facebook cannot post photos and a video together.',
    });
  };

  return (
    <div className={className}>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
        Make a video from photos
      </Button>
      {open && (
        <VideoDialog
          photos={photos}
          media={media}
          caption={caption}
          onDone={done}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
