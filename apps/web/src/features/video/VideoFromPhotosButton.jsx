import { MEDIA_KINDS } from '@socialhub/shared';
import { Clapperboard, Play, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { cn } from '../../lib/utils.js';
import { clipWords, posterDetails, posterTextFromCaption } from '../ai/poster.js';
import { dataUrlToBlob, fetchImage } from '../ai/stamp.js';
import {
  DEFAULT_SECONDS,
  makeScene,
  paintFrame,
  pickVideoType,
  preparePhoto,
  recordVideo,
  SECONDS_PER_PHOTO,
  VIDEO_LIMITS,
  VIDEO_SHAPES,
  videoFileName,
  videoShapeById,
} from './slideshow.js';

/** The largest frame: photos are prepared once for it, so changing the shape needs no reload. */
const LARGEST = { width: 1080, height: 1920 };
const PREVIEW_WIDTH = 240;

const megabytes = (bytes) => `${(bytes / 1_000_000).toFixed(1)} MB`;

/** What the text starts as: the caption's first sentence, the saved poster details. */
function startingText(workspace, caption) {
  const saved = workspace.propertyPoster ?? {};
  const fromPoster = [saved.headline, saved.headlineAccent].filter(Boolean).join(' ');
  return {
    headline:
      posterTextFromCaption(caption).headline ||
      clipWords(fromPoster, VIDEO_LIMITS.HEADLINE_MAX) ||
      '',
    cta: clipWords(saved.cta ?? '', VIDEO_LIMITS.CTA_MAX),
    contact: clipWords(posterDetails(workspace).contact, VIDEO_LIMITS.CONTACT_MAX),
  };
}

function VideoDialog({ photos, media, caption, onDone, onClose }) {
  const { workspace } = useWorkspace();
  const kit = useMemo(() => workspace.brandKit ?? {}, [workspace.brandKit]);
  const mimeType = useMemo(() => pickVideoType(), []);
  const [included, setIncluded] = useState(() =>
    photos.slice(0, VIDEO_LIMITS.PHOTOS_MAX).map((p) => p.id),
  );
  const [labels, setLabels] = useState({});
  const [shape, setShape] = useState(VIDEO_SHAPES[0].id);
  const [seconds, setSeconds] = useState(DEFAULT_SECONDS);
  const [endCard, setEndCard] = useState(true);
  const [withLogo, setWithLogo] = useState(Boolean(kit.logo));
  const [text, setText] = useState(() => startingText(workspace, caption));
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
          })
        : null,
    // `chosen` follows `included`, `photos` and `images`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, shape, included, images, labels, withLogo, logo, text, kit, seconds, endCard],
  );
  const { width, height } = videoShapeById(shape);
  const total = scene?.plan.total ?? 0;
  const recording = progress !== null;
  const enough = chosen.length >= VIDEO_LIMITS.PHOTOS_MIN;

  // The preview: a still frame with the headline in, or the whole video while playing.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!scene || !canvas || result) return undefined;
    if (!playing) {
      paintFrame(canvas, scene, Math.min(1.5, scene.plan.total));
      return undefined;
    }
    let frame = 0;
    const startedAt = performance.now();
    const tick = () => {
      const t = (performance.now() - startedAt) / 1000;
      paintFrame(canvas, scene, Math.min(t, scene.plan.total));
      if (t < scene.plan.total) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [scene, playing, result]);

  const changed = () => {
    setError(null);
    if (result) setResult(null);
  };
  const setPart = (patch) => {
    changed();
    setText((current) => ({ ...current, ...patch }));
  };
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
    if (!scene || !mimeType) return;
    setPlaying(false);
    setError(null);
    setProgress(0);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const blob = await recordVideo({
        scene,
        mimeType,
        onProgress: setProgress,
        signal: controller.signal,
      });
      setResult({ blob, url: URL.createObjectURL(blob), seconds: Math.round(total) });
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
    onDone(file, replace ? chosen.map((p) => p.id) : []);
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
        <Button disabled={!scene || !mimeType || !enough} onClick={make}>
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
      title="Video from your photos"
      description="Your photos become a short video with a slow zoom, your headline and your contact details. It is made here in your browser."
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
                onChange={(e) => setPart({ cta: e.target.value })}
              />
              <Input
                label="Phone and address (bottom)"
                maxLength={VIDEO_LIMITS.CONTACT_MAX}
                placeholder="+91 98290 12345 | Talwandi, Kota"
                value={text.contact}
                onChange={(e) => setPart({ contact: e.target.value })}
              />
            </div>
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
            <div className="space-y-2 text-sm text-slate-700 dark:text-slate-200">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={endCard}
                  onChange={(e) => {
                    changed();
                    setEndCard(e.target.checked);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600"
                />
                End with a closing card (3 seconds)
              </label>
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
                      current ? { ...current, seconds: Math.round(seconds) } : current,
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
                Making the video: {Math.round(progress * total)} of {Math.round(total)} seconds.
                Keep this tab open and in front until it is done.
              </p>
            </div>
          )}
          {result && (
            <p className="text-center text-xs text-muted">
              {result.seconds} seconds, {megabytes(result.blob.size)}, MP4. No music.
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
