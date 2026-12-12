import { AI_LIMITS, AI_PROVIDER_LABELS, PERMISSIONS } from '@socialhub/shared';
import { useMutation } from '@tanstack/react-query';
import { ImagePlus, RefreshCw, Sparkles, Wand2 } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { FormError, Select, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api, resolveApiLink } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import { composerActions } from '../composer/model/composerState.js';
import { mediaItemFromAsset } from '../composer/model/serialize.js';
import { readyProvider } from './labels.js';
import {
  EMPTY_POSTER,
  POSTER_STYLES,
  hasPosterText,
  posterDetails,
  posterFile,
  posterTextFromCaption,
  rememberPosterStyle,
  rememberedPosterStyle,
} from './poster.js';
import { PosterEditor } from './PosterEditor.jsx';
import { canStamp, stampedFile } from './stamp.js';
import { useAiStatus } from './useAi.js';

/** Who makes the pictures, in words (GET /ai/status → images.provider). */
const SERVICE_NAMES = {
  CLOUDFLARE: 'Cloudflare Workers AI',
  GEMINI: 'Google Gemini',
  OPENAI: 'ChatGPT (OpenAI)',
};

const SHAPES = {
  '1:1': { label: 'Square', hint: 'Facebook and Instagram feed' },
  '4:5': { label: 'Portrait', hint: 'Takes the most space in the feed' },
  '16:9': { label: 'Landscape', hint: 'Wide, like a banner' },
  '9:16': { label: 'Story', hint: 'Full screen on a phone' },
};

/** The Cloudflare model that made a free image, in words (the server reports its id). */
const CLOUDFLARE_MODELS = {
  '@cf/black-forest-labs/flux-2-klein-4b': 'FLUX.2',
  '@cf/black-forest-labs/flux-1-schnell': 'FLUX.1',
};

function ShapePicker({ ratios, value, onChange, disabled }) {
  const name = useId();
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">Shape</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ratios.map((ratio) => (
          <label
            key={ratio}
            className={cn(
              'flex cursor-pointer flex-col rounded-xl border p-2.5 text-sm transition',
              value === ratio
                ? 'border-brand-500 bg-brand-50/60 dark:border-brand-400 dark:bg-brand-500/10'
                : 'border-slate-200 hover:border-slate-300 dark:border-white/10',
            )}
          >
            <input
              type="radio"
              name={name}
              value={ratio}
              checked={value === ratio}
              onChange={() => onChange(ratio)}
              className="sr-only"
            />
            <span className="font-medium text-slate-900 dark:text-white">
              {SHAPES[ratio].label} <span className="text-xs font-normal text-muted">{ratio}</span>
            </span>
            <span className="mt-0.5 text-xs text-muted">{SHAPES[ratio].hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * "Create image with AI" in the composer's photos section: the person describes a picture and
 * picks its shape; the server's image service creates one image (Cloudflare Workers AI, free and
 * square only, the workspace's Google Gemini key, billed by Google, or, when the workspace chose
 * ChatGPT pictures on the Brand kit page, its OpenAI key, following its picture designs), which
 * SocialHub keeps as
 * one of their files. It is shown first and only goes into the post when they choose "Add to
 * post". Nothing is created without a click.
 *
 * With "Put text on the picture" (on by default when photos can be uploaded) the picture is made
 * as an advert, the AI writer writes a short headline, line, label and call to action, and the
 * browser draws them on it (poster.js); the person can change every word and the look first.
 */
export function AiImageButton({ state, dispatch, pageName, mediaMax, onAddFiles, className }) {
  const { workspace, can } = useWorkspace();
  const status = useAiStatus(workspace.id);
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [shape, setShape] = useState('1:1');
  const [useBrand, setUseBrand] = useState(true);
  const [improve, setImprove] = useState(true);
  const [stamp, setStamp] = useState(true);
  const [followDesigns, setFollowDesigns] = useState(true);
  const [poster, setPoster] = useState(true);
  const [posterText, setPosterText] = useState(EMPTY_POSTER);
  // The look last chosen in this workspace, and the luxury look's registration and contact line.
  const [posterStyle, setPosterStyle] = useState(() => rememberedPosterStyle(workspace.id));
  const [details, setDetails] = useState(() => posterDetails(workspace));
  const chooseStyle = (style) => {
    setPosterStyle(style);
    rememberPosterStyle(workspace.id, style);
  };
  const [adding, setAdding] = useState(false);
  const create = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspace.id}/ai/assist/image`, body),
  });

  if (!can(PERMISSIONS.AI_USE) || !status.data?.enabled) return null;
  // What the server offers (GET /ai/status → images): service, cost and shapes.
  const images = status.data.images;
  if (!images) return null;
  const ready = images.available;
  const ratios = images.aspectRatios?.length ? images.aspectRatios : ['1:1'];
  const service = SERVICE_NAMES[images.provider] ?? 'Google Gemini';
  // ChatGPT pictures (chosen on the Brand kit page) can follow the brand's picture designs.
  const chatGpt = images.provider === 'OPENAI';
  const designCount = chatGpt ? (images.designs ?? 0) : 0;
  const withDesigns = designCount > 0 && followDesigns;
  // The workspace's AI writer can write the short idea out in detail first (better pictures).
  const writer = readyProvider(status.data);
  const writerName = writer ? AI_PROVIDER_LABELS[writer.provider] : null;
  const improving = Boolean(writer) && improve;
  const chosenShape = ratios.includes(shape) ? shape : ratios[0];
  // The workspace's signature look (the Brand kit page), applied to every image unless the
  // person switches it off for this one.
  const brandKit = workspace.brandKit ?? {};
  const hasBrandStyle = Boolean(brandKit.imageStyle?.trim() || brandKit.colors?.length);
  const stampable = canStamp(brandKit);
  const full = state.media.length >= mediaMax;
  // The text is drawn in the browser and the new picture uploaded, so it needs uploads.
  const withPoster = Boolean(onAddFiles) && poster;
  const result = create.data;
  const close = () => {
    setOpen(false);
    create.reset();
  };
  const ask = () =>
    create.mutate(
      {
        description: description.trim(),
        aspectRatio: chosenShape,
        caption: state.caption.trim().slice(0, AI_LIMITS.ASSIST_TEXT_MAX),
        ...(pageName ? { pageName } : {}),
        useBrandStyle: hasBrandStyle && useBrand,
        enhance: improving,
        // The look decides where the picture keeps calm space for the text.
        ...(withPoster ? { poster: true, posterStyle } : {}),
        ...(chatGpt ? { followDesigns: withDesigns } : {}),
      },
      {
        // The AI writer's text for the picture; without one, the caption's first sentence
        // (text the person already changed is kept).
        onSuccess: (answer) =>
          setPosterText((current) =>
            answer?.poster
              ? { ...EMPTY_POSTER, ...answer.poster }
              : hasPosterText(current)
                ? current
                : posterTextFromCaption(state.caption),
          ),
      },
    );
  const add = async () => {
    // With text on the picture, the drawn copy is uploaded like any photo instead.
    if (withPoster && hasPosterText(posterText)) {
      setAdding(true);
      try {
        const file = await posterFile(
          result.media.url,
          {
            text: posterText,
            style: posterStyle,
            kit: brandKit,
            withLogo: stampable && stamp,
            details,
          },
          result.media.fileName,
        );
        onAddFiles([file]);
      } catch (err) {
        toast.error(err?.message || 'The text could not be put on this image.');
        setAdding(false);
        return;
      }
      setAdding(false);
    } else if (stampable && stamp && onAddFiles) {
      // With "Add my logo and frame", the stamped copy is uploaded like any photo instead.
      setAdding(true);
      try {
        const file = await stampedFile(result.media.url, brandKit, result.media.fileName);
        onAddFiles([file]);
      } catch (err) {
        toast.error(err?.message || 'Your logo could not be added to this image.');
        setAdding(false);
        return;
      }
      setAdding(false);
    } else {
      dispatch(composerActions.addMedia([mediaItemFromAsset(result.media, result.media.id)]));
    }
    toast.success('The image is in your post', {
      description: 'Check it in the preview before you publish.',
    });
    close();
    setDescription('');
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <Button variant="tonal" size="sm" disabled={!ready || full} onClick={() => setOpen(true)}>
        <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
        Create image with AI
      </Button>
      {!ready && (
        <span className="text-xs text-muted">
          {can(PERMISSIONS.AI_PROVIDERS_MANAGE)
            ? chatGpt
              ? 'ChatGPT pictures need your OpenAI key switched on in Settings › AI providers.'
              : 'Needs a Google Gemini key in Settings › AI providers.'
            : 'An owner or admin can switch this on in Settings › AI providers.'}
        </span>
      )}
      {ready && images.free && !full && (
        <span className="text-xs text-muted">Free, square images.</span>
      )}
      {ready && full && (
        <span className="text-xs text-muted">This post already has the most files allowed.</span>
      )}

      {open && ready && (
        <Modal
          open
          onClose={create.isPending ? undefined : close}
          dismissible={!create.isPending}
          size="lg"
          title="Create image with AI"
          description={`Describe the picture you want. ${service} creates it, and you decide whether it goes into your post.`}
          footer={
            result ? (
              <>
                <Button variant="secondary" onClick={close}>
                  Close
                </Button>
                <Button variant="secondary" loading={create.isPending} onClick={ask}>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Create another
                </Button>
                <Button onClick={add} loading={adding}>
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  Add to post
                </Button>
              </>
            ) : (
              <>
                <Button variant="secondary" onClick={close} disabled={create.isPending}>
                  Close
                </Button>
                <Button
                  loading={create.isPending}
                  disabled={description.trim().length < 3}
                  onClick={ask}
                >
                  <Wand2 className="h-4 w-4" aria-hidden="true" />
                  {create.isPending
                    ? `Creating… (up to ${chatGpt ? 'two minutes' : 'a minute'})`
                    : 'Create image'}
                </Button>
              </>
            )
          }
        >
          <div className="space-y-4">
            <Textarea
              label="Describe the picture"
              rows={3}
              maxLength={AI_LIMITS.IMAGE_DESCRIPTION_MAX}
              placeholder="For example: a warm bakery counter with fresh croissants in the morning light"
              value={description}
              disabled={create.isPending}
              onChange={(e) => setDescription(e.target.value)}
            />
            {state.caption.trim() && !description.trim() && (
              <button
                type="button"
                className="-mt-2 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
                onClick={() => setDescription(state.caption.trim().slice(0, 300))}
              >
                Use my caption as the idea
              </button>
            )}
            {writer && (
              <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                  checked={improve}
                  disabled={create.isPending}
                  onChange={(e) => setImprove(e.target.checked)}
                />
                <span>
                  Let AI improve my description
                  <span className="block text-xs text-muted">
                    {writerName} writes your idea out in detail (light, setting, colours, angle)
                    first, for a better picture.
                  </span>
                </span>
              </label>
            )}
            {hasBrandStyle ? (
              <label className="flex items-start gap-2.5 rounded-xl border border-brand-200 bg-brand-50/60 p-3 text-sm dark:border-brand-400/20 dark:bg-brand-500/10">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                  checked={useBrand}
                  disabled={create.isPending}
                  onChange={(e) => setUseBrand(e.target.checked)}
                />
                <span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    Use my brand style
                  </span>
                  <span className="mt-0.5 block text-xs text-muted">
                    {brandKit.imageStyle?.trim() || 'Your brand colours'}
                    {brandKit.colors?.length ? ` · ${brandKit.colors.join(', ')}` : ''}
                  </span>
                </span>
              </label>
            ) : (
              <p className="text-xs text-muted">
                Tip: set a signature style and background on the Brand kit page, so all your images
                look alike.
              </p>
            )}
            {designCount > 0 && (
              <label className="flex items-start gap-2.5 rounded-xl border border-brand-200 bg-brand-50/60 p-3 text-sm dark:border-brand-400/20 dark:bg-brand-500/10">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                  checked={followDesigns}
                  disabled={create.isPending}
                  onChange={(e) => setFollowDesigns(e.target.checked)}
                />
                <span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    Follow my picture designs ({designCount})
                  </span>
                  <span className="mt-0.5 block text-xs text-muted">
                    ChatGPT makes the picture in the look of the designs on your Brand kit page.
                  </span>
                </span>
              </label>
            )}
            {chatGpt && designCount === 0 && (
              <p className="text-xs text-muted">
                Tip: add pictures you like under Picture designs on the Brand kit page, and ChatGPT
                makes every picture in their look.
              </p>
            )}
            {onAddFiles && (
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                  checked={poster}
                  disabled={create.isPending || adding}
                  onChange={(e) => setPoster(e.target.checked)}
                />
                <span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    Put text on the picture
                  </span>
                  <span className="mt-0.5 block text-xs text-muted">
                    An eye-catching advert picture with a headline, a label and a call to action
                    {improving ? `, written by ${writerName}` : ', made from your caption'} and
                    drawn in your brand colours. You can change every word before it goes in your
                    post.
                  </span>
                </span>
              </label>
            )}
            {withPoster && !result && (
              <Select
                label="Look of the text"
                hint="Luxury keeps the top of the picture bright for the text, in warm golden light."
                value={posterStyle}
                disabled={create.isPending}
                onChange={(e) => chooseStyle(e.target.value)}
              >
                {POSTER_STYLES.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}: {option.hint}
                  </option>
                ))}
              </Select>
            )}
            {stampable && onAddFiles && (
              <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                  checked={stamp}
                  disabled={create.isPending || adding}
                  onChange={(e) => setStamp(e.target.checked)}
                />
                <span>
                  Add my logo{brandKit.frame ? ' and frame' : ''}
                  <span className="block text-xs text-muted">
                    From your Brand kit, added when you put the image in your post
                    {withPoster ? ' (in a top corner, clear of the text)' : ''}.
                  </span>
                </span>
              </label>
            )}
            {ratios.length > 1 && (
              <ShapePicker
                ratios={ratios}
                value={chosenShape}
                onChange={setShape}
                disabled={create.isPending}
              />
            )}
            <p className="text-xs text-muted">
              Sent to{' '}
              {improving && writerName !== service ? `${writerName} and ${service}` : service}: your
              description
              {state.caption.trim() ? ', your caption (as context)' : ''}
              {withDesigns ? `, your ${designCount} picture designs` : ''}
              {pageName ? ` and the Page name (${pageName})` : ''}.{' '}
              {images.free
                ? 'Free, square images.'
                : chatGpt
                  ? 'OpenAI bills your account for each picture.'
                  : 'Each image costs about ₹3 on your Google bill.'}{' '}
              Facebook may label AI images as “AI info”.
            </p>
            {create.error && <FormError message={create.error.message} />}
            {result && (
              <section aria-label="Created image" className="space-y-2">
                {result.simulated && (
                  <Callout tone="violet" size="sm">
                    Simulated image: no AI provider was contacted.
                  </Callout>
                )}
                {withPoster ? (
                  <PosterEditor
                    source={result.media.url}
                    previewUrl={resolveApiLink(result.media.url) ?? result.media.url}
                    pictureAlt={`Created with AI: ${description.trim()}`}
                    text={posterText}
                    onTextChange={setPosterText}
                    style={posterStyle}
                    onStyleChange={chooseStyle}
                    kit={brandKit}
                    withLogo={stampable && stamp}
                    details={details}
                    onDetailsChange={setDetails}
                    disabled={create.isPending || adding}
                  />
                ) : (
                  <img
                    src={resolveApiLink(result.media.url) ?? result.media.url}
                    alt={`Created with AI: ${description.trim()}`}
                    className="mx-auto max-h-80 rounded-xl border border-slate-200 object-contain dark:border-white/10"
                  />
                )}
                {result.enhancedDescription && (
                  <details className="rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10">
                    <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-900 dark:text-white">
                      <Sparkles className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                      AI improved your description
                    </summary>
                    <p className="mt-2 text-slate-700 dark:text-slate-200">
                      {result.enhancedDescription}
                    </p>
                    <button
                      type="button"
                      className="mt-2 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
                      onClick={() => setDescription(result.enhancedDescription)}
                    >
                      Edit this description
                    </button>
                  </details>
                )}
                <p className="text-center text-xs text-muted">
                  {result.media.width} × {result.media.height}
                  {CLOUDFLARE_MODELS[result.model]
                    ? ` · Made with ${CLOUDFLARE_MODELS[result.model]}`
                    : ''}
                  {result.provider === 'OPENAI' ? ' · Made with ChatGPT' : ''}
                  {result.designsUsed > 0
                    ? ` · Follows ${result.designsUsed} ${result.designsUsed === 1 ? 'design' : 'designs'}`
                    : ''}
                  {Number.isFinite(result.remainingToday)
                    ? ` · ${result.remainingToday} more AI images allowed today`
                    : ''}
                </p>
              </section>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
