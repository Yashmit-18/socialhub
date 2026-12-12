import {
  AI_LIMITS,
  AI_PROVIDER_LABELS,
  AI_VIDEO_PROMPT_LIMITS,
  AI_VIDEO_SCENE_LIMITS,
  PERMISSIONS,
} from '@socialhub/shared';
import { CheckCircle2, Circle, Sparkles, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Spinner } from '../../components/ui/Feedback.jsx';
import { Select, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api, resolveApiLink } from '../../lib/api.js';
import { readyProvider } from '../ai/labels.js';
import { useAiStatus } from '../ai/useAi.js';
import { startingIdea } from '../flow/flowVideo.js';
import { errorMessages } from '../publishing/labels.js';
import { VIDEO_LIMITS, VIDEO_SHAPES } from '../video/slideshow.js';
import { VideoDialog } from '../video/VideoFromPhotosButton.jsx';
import { SCENE_COUNTS, pictureRatioFor, roughSeconds, templateScenes } from './aiVideo.js';

const clipped = (text, max) => [...String(text ?? '')].slice(0, max).join('');

/** One line of the progress list. */
function Step({ state, children }) {
  const icon =
    state === 'done' ? (
      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
    ) : state === 'failed' ? (
      <XCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
    ) : state === 'working' ? (
      <Spinner className="h-4 w-4 shrink-0" label="Working" />
    ) : (
      <Circle className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
    );
  return (
    <li className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
      {icon}
      <span className="min-w-0">{children}</span>
    </li>
  );
}

function AiVideoDialog({ caption, pageName, images, onAdd, onClose }) {
  const { workspace } = useWorkspace();
  const status = useAiStatus(workspace.id);
  const writer = readyProvider(status.data);
  const writerName = writer ? AI_PROVIDER_LABELS[writer.provider] : null;
  const style = String(workspace.brandKit?.imageStyle ?? '').trim();
  const service = images.provider === 'CLOUDFLARE' ? 'Cloudflare' : 'Google Gemini';

  const [idea, setIdea] = useState(() => startingIdea(caption));
  const [shape, setShape] = useState('tall');
  const [count, setCount] = useState(AI_VIDEO_SCENE_LIMITS.SCENES_DEFAULT);
  const [useBrand, setUseBrand] = useState(true);
  // describe → making → edit (the video editor, with the pictures and the AI's text)
  const [stage, setStage] = useState('describe');
  const [planState, setPlanState] = useState('waiting');
  const [withAi, setWithAi] = useState(true);
  const [plan, setPlan] = useState(null);
  const [pictures, setPictures] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const stopRef = useRef(false);
  const openRef = useRef(true);
  useEffect(
    () => () => {
      openRef.current = false;
      stopRef.current = true;
    },
    [],
  );

  const brandOn = Boolean(style) && useBrand;
  const words = idea.trim();

  async function make(ai) {
    if ([...words].length < 3) {
      setError('Say in a few words what the video should show.');
      return;
    }
    stopRef.current = false;
    setError(null);
    setWithAi(ai);
    setStage('making');
    setBusy(true);
    setPictures([]);
    setPlan(null);

    let planned;
    if (ai) {
      setPlanState('working');
      try {
        planned = await api.post(`/workspaces/${workspace.id}/ai/assist/video-scenes`, {
          idea: words,
          ...(caption.trim() ? { caption: clipped(caption, AI_LIMITS.ASSIST_TEXT_MAX) } : {}),
          ...(pageName ? { pageName } : {}),
          scenes: count,
          useBrandStyle: brandOn,
        });
      } catch (err) {
        if (!openRef.current) return;
        setPlanState('failed');
        setError(errorMessages(err).join(' ') || 'The scenes could not be planned.');
        setBusy(false);
        return;
      }
    } else {
      planned = templateScenes(words, count);
    }
    if (!openRef.current) return;
    setPlanState(ai ? 'done' : 'skipped');
    setPlan(planned);

    const made = planned.scenes.map(() => ({ state: 'waiting' }));
    setPictures([...made]);
    const aspectRatio = pictureRatioFor(shape, images.aspectRatios);
    for (let i = 0; i < planned.scenes.length; i += 1) {
      if (stopRef.current) break;
      made[i] = { state: 'working' };
      setPictures([...made]);
      try {
        const result = await api.post(`/workspaces/${workspace.id}/ai/assist/image`, {
          description: clipped(planned.scenes[i].picture, AI_LIMITS.IMAGE_DESCRIPTION_MAX),
          aspectRatio,
          caption: clipped(caption, AI_LIMITS.ASSIST_TEXT_MAX),
          ...(pageName ? { pageName } : {}),
          useBrandStyle: brandOn,
          // The scenes are already detailed picture descriptions: no extra AI call.
          enhance: false,
        });
        made[i] = { state: 'done', media: result.media };
      } catch (err) {
        const limit = err?.status === 429;
        made[i] = {
          state: 'failed',
          error: limit
            ? 'Today’s AI picture limit is reached.'
            : errorMessages(err).join(' ') || 'The picture could not be made.',
        };
        if (limit) stopRef.current = true;
      }
      if (!openRef.current) return;
      setPictures([...made]);
    }
    setBusy(false);
    const ready = made.filter((p) => p.state === 'done').length;
    if (ready >= VIDEO_LIMITS.PHOTOS_MIN) setStage('edit');
    else {
      setError(
        `Only ${ready} of ${made.length} pictures could be made, and a video needs at least ${VIDEO_LIMITS.PHOTOS_MIN}. Try again in a moment.`,
      );
    }
  }

  if (stage === 'edit' && plan) {
    const done = pictures
      .map((picture, i) => ({ ...picture, scene: plan.scenes[i] }))
      .filter((picture) => picture.state === 'done');
    return (
      <VideoDialog
        photos={done.map((picture, i) => ({
          id: picture.media.id,
          previewUrl: resolveApiLink(picture.media.url) ?? picture.media.url,
          fileName: picture.media.fileName ?? `AI picture ${i + 1}`,
        }))}
        media={{}}
        caption={caption}
        initialLabels={Object.fromEntries(done.map((p) => [p.media.id, p.scene?.label ?? '']))}
        initialText={{ headline: plan.headline, cta: plan.cta }}
        inPost={false}
        title="Your AI video"
        description={`The ${done.length} AI pictures become a video with slow camera moves, the labels, your headline, logo and music. Change anything, then make the video: it is made here in your browser.`}
        onDone={(file) => onAdd(file)}
        onClose={onClose}
      />
    );
  }

  const describing = stage === 'describe';
  const pictureCount = pictures.length || count;
  const footer = busy ? (
    <Button variant="secondary" onClick={() => (stopRef.current = true)}>
      Stop after this picture
    </Button>
  ) : (
    <>
      <Button variant="secondary" onClick={describing ? onClose : () => setStage('describe')}>
        {describing ? 'Close' : 'Back'}
      </Button>
      {describing ? (
        <Button disabled={[...words].length < 3} onClick={() => make(Boolean(writer))}>
          <Sparkles className="h-4 w-4" aria-hidden="true" /> Make the video
        </Button>
      ) : (
        <>
          {withAi && planState === 'failed' && (
            <Button variant="secondary" onClick={() => make(false)}>
              Make it without AI writing
            </Button>
          )}
          <Button onClick={() => make(withAi)}>Try again</Button>
        </>
      )}
    </>
  );

  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      dismissible={!busy}
      size="lg"
      title="Make an AI video"
      description="AI plans the scenes, makes a picture for each one, and SocialHub turns them into a video with camera moves, text and music. Everything happens in SocialHub: nothing to download or upload."
      footer={footer}
    >
      {describing ? (
        <div className="space-y-4">
          {error && (
            <Callout tone="danger" role="alert">
              {error}
            </Callout>
          )}
          <Textarea
            label="What should the video show?"
            rows={3}
            maxLength={AI_VIDEO_PROMPT_LIMITS.IDEA_MAX}
            placeholder="Our luxury villas in Kota at sunset: the clubhouse, the garden and the gated entrance"
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
          />
          <SegmentedControl
            label="Shape"
            model="radio"
            size="sm"
            options={VIDEO_SHAPES.map((s) => [s.id, s.name])}
            value={shape}
            onChange={setShape}
          />
          <Select
            label="Scenes"
            value={String(count)}
            onChange={(e) => setCount(Number(e.target.value))}
          >
            {SCENE_COUNTS.map((n) => (
              <option key={n} value={n}>
                {n} scenes (about {roughSeconds(n)} seconds)
              </option>
            ))}
          </Select>
          {style && (
            <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={useBrand}
                onChange={(e) => setUseBrand(e.target.checked)}
              />
              <span>
                Use my brand style
                <span className="block text-xs text-muted">
                  From your Brand kit: {style.length > 90 ? `${style.slice(0, 90)}…` : style}
                </span>
              </span>
            </label>
          )}
          <p className="text-xs text-muted">
            {writerName
              ? `${writerName} plans the scenes. `
              : 'No AI writer is set up, so the scenes are made from your idea. '}
            {service} makes {count} pictures
            {images.free ? ' for free' : ''}; they count toward today’s AI pictures. Real moving AI
            video (like Google Veo) is paid, so this video is made from still pictures with camera
            moves.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {error && (
            <Callout tone="danger" role="alert">
              {error}
            </Callout>
          )}
          <ol className="space-y-2" aria-label="Progress">
            <Step state={planState === 'skipped' ? 'done' : planState}>
              {withAi
                ? `Planning ${count} scenes with ${writerName ?? 'AI'}`
                : 'Scenes made from your idea (no AI writing)'}
            </Step>
            {Array.from({ length: pictureCount }, (_, i) => {
              const picture = pictures[i];
              const label = plan?.scenes[i]?.label;
              return (
                <Step key={i} state={picture?.state ?? 'waiting'}>
                  Picture {i + 1} of {pictureCount}
                  {label ? ` · ${label}` : ''}
                  {picture?.error && (
                    <span className="block text-xs text-red-700 dark:text-red-300">
                      {picture.error}
                    </span>
                  )}
                </Step>
              );
            })}
          </ol>
          {pictures.some((p) => p.state === 'done') && (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label="Pictures made">
              {pictures.map((picture, i) =>
                picture.state === 'done' ? (
                  <li key={picture.media.id}>
                    <img
                      src={resolveApiLink(picture.media.url) ?? picture.media.url}
                      alt={plan?.scenes[i]?.label || `AI picture ${i + 1}`}
                      className="aspect-square w-full rounded-lg object-cover"
                    />
                  </li>
                ) : null,
              )}
            </ul>
          )}
          {busy && (
            <p className="text-xs text-muted">
              Each picture takes about 10 to 30 seconds. Keep this window open.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

/**
 * "Make an AI video" in the composer: AI plans the scenes, each gets a free AI picture, and the
 * video editor turns them into an MP4 in the browser, added to the post. Offered when AI
 * pictures can be made in this workspace.
 */
export function AiVideoButton({ onAddFiles, caption = '', pageName, className }) {
  const { workspace, can } = useWorkspace();
  const status = useAiStatus(workspace.id);
  const [open, setOpen] = useState(false);
  const images = status.data?.images;
  if (!onAddFiles || !can(PERMISSIONS.AI_USE) || !status.data?.enabled || !images?.available) {
    return null;
  }

  const add = (file) => {
    onAddFiles([file]);
    setOpen(false);
    toast.success('The AI video is in your post', {
      description: 'Check it in the preview before you publish.',
    });
  };

  return (
    <div className={className}>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        Make an AI video
      </Button>
      {open && (
        <AiVideoDialog
          caption={caption}
          pageName={pageName}
          images={images}
          onAdd={add}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
