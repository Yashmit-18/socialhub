import {
  addWhatsappLine,
  isRepeatedCaption,
  removeWhatsappLines,
  whatsappLine,
  AI_ASSIST_GOALS,
  AI_POSTER_LIMITS,
  AI_LANGUAGES,
  AI_LIMITS,
  AI_PROVIDER_LABELS,
  COMPOSER_LIMITS,
  MEDIA_KINDS,
  PERMISSIONS,
  SOCIAL_PLATFORMS,
} from '@socialhub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  ImageOff,
  ImagePlus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Spinner } from '../../components/ui/Feedback.jsx';
import { FormError, Input, Select, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api, resolveApiLink } from '../../lib/api.js';
import { useSocialAccounts } from '../../lib/queries.js';
import { cn } from '../../lib/utils.js';
import { normalizeAccounts } from '../composer/model/accounts.js';
import { getComposerCapabilities } from '../composer/services/capabilities.js';
import {
  completeMediaUpload,
  createDraft,
  createMediaUpload,
  getMedia,
  uploadFileToStorage,
} from '../composer/services/composerApi.js';
import { errorMessages, newIdempotencyKey } from '../publishing/labels.js';
import {
  slotLabel,
  slotLongLabel,
  useFreePostingSlots,
  weekdayOf,
} from '../publishing/postingSlots.js';
import { PlatformIcon } from '../publishing/PublishingBadges.jsx';
import { RealPostConfirmation } from '../publishing/RealPostConfirmation.jsx';
import { publishingKeys } from '../publishing/usePublishing.js';
import { readyProvider } from './labels.js';
import { hasPlaceholder, parseHashtags } from './planWeek.js';
import { repeatText, useSimilarPosts } from '../publishing/similarPosts.js';
import { useDebounced } from '../composer/components/audience/api.js';
import {
  POSTER_STYLES,
  hasPosterText,
  posterDetails,
  posterFile,
  posterTextFromCaption,
  rememberPosterStyle,
  rememberedPosterStyle,
} from './poster.js';
import { canStamp, stampedFile } from './stamp.js';
import { useAiStatus } from './useAi.js';
import { useHashtagSetActions, useHashtagSets } from '../hashtagSets/api.js';
import { whatsappOf } from '../whatsapp/whatsapp.js';

const GOALS = [
  { value: AI_ASSIST_GOALS.REACH, label: 'Reach more people' },
  { value: AI_ASSIST_GOALS.ENGAGEMENT, label: 'Get more comments' },
  { value: AI_ASSIST_GOALS.SALES, label: 'Get enquiries and orders' },
];
/** The plan looks this many days ahead. */
const PLAN_DAYS = 7;
const DEFAULT_POSTS = 7;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Uploads a finished picture like any photo and waits until the server has checked it. */
async function uploadImage(workspaceId, file) {
  const { media, upload } = await createMediaUpload(workspaceId, {
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    kind: MEDIA_KINDS.IMAGE,
  });
  await uploadFileToStorage(upload, file);
  let { media: current } = await completeMediaUpload(workspaceId, media.id);
  for (let i = 0; current.status === 'PROCESSING' && i < 20; i += 1) {
    await pause(1000);
    ({ media: current } = await getMedia(workspaceId, media.id));
  }
  if (current.status !== 'READY') throw new Error('The finished picture could not be saved.');
  return current;
}

function Check({ checked, onChange, disabled, title, hint }) {
  return (
    <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-brand-600"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="font-medium text-slate-900 dark:text-white">{title}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** The picture's description for people who cannot see it, with the text drawn on it. */
function altTextOf(post) {
  const text = post.image.drawn;
  const words = text ? [text.badge, text.headline, text.subline, text.cta].filter(Boolean) : [];
  return words.length
    ? `${post.imagePrompt} Text on the picture: ${words.join(' · ')}`
    : post.imagePrompt;
}

const PICTURE_TEXT_FIELDS = [
  ['headline', 'Headline', AI_POSTER_LIMITS.HEADLINE_MAX],
  ['subline', 'Second line', AI_POSTER_LIMITS.SUBLINE_MAX],
  ['badge', 'Label', AI_POSTER_LIMITS.BADGE_MAX],
  ['cta', 'Button text', AI_POSTER_LIMITS.CTA_MAX],
];

/** The text drawn on a planned post's picture: shown folded, redrawn on request. */
function PictureText({ post, disabled, onChange, onRedraw }) {
  const poster = post.poster ?? {};
  const changed =
    post.image.state === 'ready' &&
    PICTURE_TEXT_FIELDS.some(
      ([field]) => (poster[field] ?? '') !== (post.image.drawn?.[field] ?? ''),
    );
  return (
    <details className="rounded-xl border border-slate-200 p-2.5 text-sm dark:border-white/10">
      <summary className="cursor-pointer font-medium text-slate-900 dark:text-white">
        Text on the picture
        {hasPosterText(poster) ? `: ${poster.headline}` : ' (none)'}
      </summary>
      <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
        {PICTURE_TEXT_FIELDS.map(([field, label, max]) => (
          <Input
            key={field}
            label={`${label} for ${post.title}`}
            maxLength={max}
            value={poster[field] ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ ...poster, [field]: e.target.value })}
          />
        ))}
      </div>
      {onRedraw && changed && (
        <Button
          className="mt-2.5"
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={onRedraw}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {hasPosterText(poster)
            ? 'Put this text on the picture'
            : 'Remove the text from the picture'}
        </Button>
      )}
    </details>
  );
}

function PostImage({ image, title, disabled, onRetry, onRemove, onAdd }) {
  const box =
    'flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-white/[0.03]';
  if (image.state === 'ready') {
    return (
      <div className="space-y-1.5">
        <img
          src={resolveApiLink(image.media.url) ?? image.media.url}
          alt={`Picture for ${title}`}
          className={cn(box, 'object-cover')}
        />
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" disabled={disabled} onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">New picture for {title}</span>
          </Button>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={onRemove}>
            <ImageOff className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">Remove the picture of {title}</span>
          </Button>
        </div>
      </div>
    );
  }
  if (image.state === 'creating' || image.state === 'waiting') {
    return (
      <div className={box}>
        <Spinner label={image.state === 'creating' ? 'Creating picture' : 'Waiting'} />
      </div>
    );
  }
  return (
    <div className="w-28 space-y-1.5">
      <div className={cn(box, 'text-center text-xs text-muted')}>
        {image.state === 'failed' ? 'No picture' : 'Text only'}
      </div>
      {image.error && <p className="text-xs text-rose-700 dark:text-rose-300">{image.error}</p>}
      {onAdd && (
        <Button variant="ghost" size="sm" disabled={disabled} onClick={onAdd}>
          <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
          Picture
        </Button>
      )}
    </div>
  );
}

/**
 * "Plan my week" (Posts page): the workspace's AI writer drafts one post for each free posting
 * time of the next 7 days, from the person's notes, goal, brand kit and Page name, and the
 * free image service makes a matching picture for each. Everything is shown and editable; the
 * posts are only scheduled when the person confirms them all at once, with the same real-post
 * confirmation as Bulk upload. Each post is saved as a team draft, then scheduled with its own
 * idempotency key, so trying again after a failure never creates a post twice.
 */
export function PlanWeekDialog({ simulatedMode, onClose }) {
  const { workspace, can } = useWorkspace();
  const queryClient = useQueryClient();
  const status = useAiStatus(workspace.id);
  const accountsQuery = useSocialAccounts(workspace.id);
  const pages = normalizeAccounts(accountsQuery.data ?? []).filter(
    (account) => account.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE && account.publishable,
  );
  const [picked, setPicked] = useState(null); // null: every Page
  const accountIds = picked ?? pages.map((p) => p.id);
  const free = useFreePostingSlots(workspace, { accountIds, days: PLAN_DAYS });
  const [count, setCount] = useState(null);
  const [notes, setNotes] = useState('');
  const [goal, setGoal] = useState(AI_ASSIST_GOALS.REACH);
  const [language, setLanguage] = useState('');
  const [makeImages, setMakeImages] = useState(true);
  const [useBrand, setUseBrand] = useState(true);
  const [stamp, setStamp] = useState(true);
  const [withText, setWithText] = useState(true);
  const [posterStyle, setPosterStyle] = useState(() => rememberedPosterStyle(workspace.id));
  const [avoidRecent, setAvoidRecent] = useState(true);
  const [addWhatsapp, setAddWhatsapp] = useState(true);
  const [posts, setPosts] = useState(null);
  const [results, setResults] = useState({});
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const provider = readyProvider(status.data);
  const writerName = provider ? AI_PROVIDER_LABELS[provider.provider] : 'AI';
  const images = status.data?.images;
  const imagesReady = Boolean(images?.available);
  const brandKit = workspace.brandKit ?? {};
  const hasBrandStyle = Boolean(brandKit.imageStyle?.trim() || brandKit.colors?.length);
  // A stamped picture is uploaded like a photo, so stamping needs uploads.
  const uploads = getComposerCapabilities().mediaUpload;
  const stampable = canStamp(brandKit) && uploads;
  // So does a picture with text drawn on it.
  const drawText = withText && uploads;
  // The saved "Message us on WhatsApp" line (Brand kit), added at the end of each caption.
  const savedWhatsappLine = whatsappLine(whatsappOf(workspace));
  const pageNames = pages.filter((p) => accountIds.includes(p.id)).map((p) => p.name);
  const pageName = pageNames[0]?.slice(0, AI_LIMITS.ASSIST_LABEL_MAX);
  const maxPosts = Math.min(AI_LIMITS.WEEK_PLAN_POSTS_MAX, free.slots.length);
  const howMany = Math.min(count ?? DEFAULT_POSTS, maxPosts);
  const chosen = free.slots.slice(0, howMany);
  // Editors who need approval send the posts for review instead of scheduling them.
  const forReview = !can(PERMISSIONS.CONTENT_PUBLISH);
  const real = !simulatedMode && !forReview;
  const hashtagSets = useHashtagSets(workspace.id);
  const setActions = useHashtagSetActions(workspace.id);
  const [setId, setSetId] = useState('');
  const chosenSet = (hashtagSets.data?.items ?? []).find((s) => s.id === setId) ?? null;
  // Weekly themes (Posting schedule page): what each weekday's post is about.
  const themeByDay = new Map((workspace.weeklyThemes ?? []).map((t) => [t.weekday, t.theme]));
  const hasThemes = themeByDay.size > 0;
  const themeOf = (slot) => themeByDay.get(weekdayOf(slot.date)) ?? '';

  const write = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspace.id}/ai/assist/week`, body),
  });

  const updatePost = (index, patch) =>
    setPosts((current) =>
      current?.map((post, i) =>
        i === index ? { ...post, ...(typeof patch === 'function' ? patch(post) : patch) } : post,
      ),
    );

  /**
   * The picture as it is posted: with the post's text drawn on it, or with the logo stamped on,
   * uploaded like any photo; otherwise the AI picture itself. `drawn` is the text drawn on it.
   */
  async function finishedPicture(original, poster) {
    const source = resolveApiLink(original.url) ?? original.url;
    if (drawText && hasPosterText(poster)) {
      const file = await posterFile(
        source,
        {
          text: poster,
          style: posterStyle,
          kit: brandKit,
          withLogo: stampable && stamp,
          details: posterDetails(workspace),
        },
        original.fileName,
      );
      return { media: await uploadImage(workspace.id, file), drawn: poster };
    }
    if (stampable && stamp) {
      const file = await stampedFile(source, brandKit, original.fileName);
      return { media: await uploadImage(workspace.id, file), drawn: null };
    }
    return { media: original, drawn: null };
  }

  async function createPicture(index, post) {
    updatePost(index, { image: { state: 'creating' } });
    try {
      const made = await api.post(`/workspaces/${workspace.id}/ai/assist/image`, {
        description: (post.imagePrompt || post.title).slice(0, AI_LIMITS.IMAGE_DESCRIPTION_MAX),
        aspectRatio: '1:1',
        // Without the WhatsApp line: the number is not needed for a picture.
        caption: removeWhatsappLines(post.caption).slice(0, AI_LIMITS.ASSIST_TEXT_MAX),
        ...(pageName ? { pageName } : {}),
        useBrandStyle: hasBrandStyle && useBrand,
        // Its picture descriptions are already detailed: no extra AI call.
        enhance: false,
        // An advert picture with calm space for the text drawn on it.
        ...(drawText ? { poster: true, posterStyle } : {}),
      });
      const finished = await finishedPicture(made.media, post.poster);
      if (open.current) {
        updatePost(index, { image: { state: 'ready', ...finished, original: made.media } });
      }
      return true;
    } catch (error) {
      const limit = error?.status === 429;
      if (open.current) {
        updatePost(index, {
          image: {
            state: 'failed',
            error: limit
              ? 'Today’s AI picture limit is reached.'
              : errorMessages(error).join(' ') || 'The picture could not be made.',
          },
        });
      }
      return !limit;
    }
  }

  /** Draws the post's (changed) text on the same AI picture again: no new AI picture. */
  async function redrawPicture(index, post) {
    const { original } = post.image;
    updatePost(index, { image: { ...post.image, state: 'creating' } });
    try {
      const finished = await finishedPicture(original, post.poster);
      if (open.current) updatePost(index, { image: { state: 'ready', ...finished, original } });
    } catch (error) {
      if (open.current) updatePost(index, { image: post.image });
      toast.error(errorMessages(error).join(' ') || 'The text could not be put on the picture.');
    }
  }

  async function createPictures(list) {
    for (const [index, post] of list.entries()) {
      if (!open.current) return;
      const goOn = await createPicture(index, post);
      if (!goOn) {
        setPosts((current) =>
          current?.map((p) =>
            p.image.state === 'waiting'
              ? { ...p, image: { state: 'failed', error: 'Today’s AI picture limit is reached.' } }
              : p,
          ),
        );
        return;
      }
    }
  }

  function writePosts() {
    setResults({});
    setConfirmed(false);
    write.mutate(
      {
        times: chosen.map(slotLongLabel),
        themes: chosen.map(themeOf),
        ...(language ? { language } : {}),
        notes: notes.trim(),
        goal,
        ...(pageName ? { pageName } : {}),
        avoidRecent,
      },
      {
        onSuccess: (answer) => {
          const list = answer.posts.map((post) => ({
            key: `${post.time}-${chosen[post.time].instant.getTime()}`,
            slot: chosen[post.time],
            title: post.title,
            caption:
              addWhatsapp && savedWhatsappLine
                ? addWhatsappLine(post.caption, savedWhatsappLine)
                : post.caption,
            hashtagsText: [...post.hashtags, ...(chosenSet?.hashtags ?? [])]
              .filter(
                (t, i, all) => all.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i,
              )
              .map((t) => `#${t}`)
              .join(' '),
            imagePrompt: post.imagePrompt,
            needsDetails: post.needsDetails,
            // The text for its picture; without one from AI, the caption's first sentence.
            poster: post.poster ?? posterTextFromCaption(post.caption),
            include: true,
            image: { state: makeImages && imagesReady ? 'waiting' : 'none' },
          }));
          setPosts(list);
          if (chosenSet) setActions.markUsed(chosenSet.id);
          if (makeImages && imagesReady) createPictures(list);
        },
      },
    );
  }

  const included = (posts ?? []).filter((p) => p.include && p.caption.trim());
  const left = included.filter((p) => !results[p.key]?.done);
  const picturesBusy = (posts ?? []).some(
    (p) => p.include && (p.image.state === 'creating' || p.image.state === 'waiting'),
  );
  const canSend =
    !sending && !picturesBusy && left.length > 0 && accountIds.length > 0 && (!real || confirmed);

  async function schedule() {
    if (busy.current || !canSend) return;
    busy.current = true;
    setSending(true);
    const next = { ...results };
    let failed = false;
    for (const post of left) {
      const state = { ...next[post.key], error: null };
      try {
        if (!state.draftId) {
          const media =
            post.image.state === 'ready'
              ? [
                  {
                    mediaId: post.image.media.id,
                    altText: altTextOf(post).slice(0, COMPOSER_LIMITS.ALT_TEXT_MAX),
                  },
                ]
              : [];
          const { contentPackage } = await createDraft(workspace.id, {
            caption: post.caption.trim(),
            hashtags: parseHashtags(post.hashtagsText),
            media,
            targetAccountIds: accountIds,
          });
          state.draftId = contentPackage.id;
        }
        if (forReview) {
          // The reviewer sees the planned time in the note and schedules the post.
          await api.post(`/workspaces/${workspace.id}/content-packages/${state.draftId}/review`, {
            note: `Planned with Plan my week for ${slotLongLabel(post.slot)}.`,
          });
        } else {
          state.idempotencyKey ??= newIdempotencyKey();
          const { publishJob } = await api.post(`/workspaces/${workspace.id}/publish-jobs`, {
            contentPackageId: state.draftId,
            idempotencyKey: state.idempotencyKey,
            socialAccountIds: accountIds,
            scheduledAt: post.slot.instant.toISOString(),
            ...(real && confirmed ? { confirmRealPost: true } : {}),
          });
          state.jobId = publishJob.id;
        }
        state.done = true;
      } catch (error) {
        state.error = errorMessages(error).join(' ');
        failed = true;
      }
      next[post.key] = state;
      setResults({ ...next });
      if (failed) break;
    }
    await queryClient.invalidateQueries({ queryKey: publishingKeys.all(workspace.id) });
    busy.current = false;
    setSending(false);
    if (!failed) {
      const n = included.length;
      if (forReview) {
        toast.success(`${n} ${n === 1 ? 'post' : 'posts'} sent for review`, {
          description: 'An owner or admin checks them and schedules them at the planned times.',
        });
      } else {
        toast.success(
          `${n} ${n === 1 ? 'post' : 'posts'} ${simulatedMode ? 'scheduled as simulations' : 'scheduled'}`,
          {
            description: simulatedMode
              ? 'Nothing will be posted to Facebook.'
              : 'You can change or cancel them on the Posts page until they go out.',
          },
        );
      }
      onClose();
    }
  }

  const done = included.length - left.length;
  const reviewing = posts !== null;
  // Repeated posts: each caption against the last 30 days on these Pages, and against the
  // other posts of this plan. Checked again a moment after the person stops typing.
  const captionsNow = (posts ?? []).map((p) => p.caption);
  // Compared as text, so a new list with the same captions does not restart the wait.
  const settledCaptions = JSON.parse(useDebounced(JSON.stringify(captionsNow), 600));
  const similar = useSimilarPosts(workspace.id, {
    captions: settledCaptions,
    accountIds,
    enabled: reviewing && settledCaptions.length > 0,
  });
  const repeatOf = (index) => {
    const recent = similar.data?.results?.[index]?.matches?.[0];
    if (recent) return `Very close to ${repeatText(recent)}.`;
    const twin = (posts ?? []).findIndex(
      (other, i) =>
        i < index && other.include && isRepeatedCaption(other.caption, posts[index].caption),
    );
    return twin >= 0
      ? `Very close to the post for ${slotLabel(posts[twin].slot)} in this plan.`
      : null;
  };
  const togglePage = (id) => {
    setPicked((current) => {
      const base = current ?? pages.map((p) => p.id);
      return base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
    });
  };

  if (!can(PERMISSIONS.AI_USE) || !can(PERMISSIONS.CONTENT_CREATE)) return null;

  return (
    <Modal
      open
      onClose={sending || write.isPending ? undefined : onClose}
      dismissible={!sending && !write.isPending}
      size="lg"
      title="Plan my week with AI"
      description={`${writerName} writes a post for each free posting time in the next ${PLAN_DAYS} days. You check and change them, then schedule them all at once. ${
        simulatedMode ? 'Simulation mode: nothing will be sent to Facebook.' : ''
      }`}
      footer={
        reviewing ? (
          <>
            <Button
              variant="secondary"
              disabled={sending || done > 0}
              onClick={() => {
                setPosts(null);
                setResults({});
              }}
            >
              Back
            </Button>
            <Button
              disabled={!canSend}
              loading={sending}
              onClick={schedule}
              title={picturesBusy ? 'Wait until the pictures are ready' : undefined}
            >
              {sending
                ? `${forReview ? 'Sending' : 'Scheduling'} ${Math.min(done + 1, included.length)} of ${included.length}`
                : picturesBusy
                  ? 'Creating pictures…'
                  : done > 0
                    ? `${forReview ? 'Send' : 'Schedule'} the other ${left.length}`
                    : forReview
                      ? `Send ${left.length} ${left.length === 1 ? 'post' : 'posts'} for review`
                      : `Schedule ${left.length} ${left.length === 1 ? 'post' : 'posts'}`}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={write.isPending}>
              Close
            </Button>
            <Button
              loading={write.isPending}
              disabled={!provider || chosen.length === 0 || accountIds.length === 0}
              onClick={writePosts}
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {write.isPending ? 'Writing… (up to a minute)' : `Write ${howMany || ''} posts`}
            </Button>
          </>
        )
      }
    >
      {!reviewing ? (
        <div className="space-y-5">
          {!provider && !status.isPending && (
            <Callout tone="warning">
              {can(PERMISSIONS.AI_PROVIDERS_MANAGE)
                ? 'Add an AI key and choose a default model in Settings › AI providers first.'
                : 'An owner or admin needs to switch on an AI provider in Settings › AI providers first.'}
            </Callout>
          )}

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              1. Facebook Pages
            </h3>
            {accountsQuery.isPending ? (
              <Spinner label="Loading Pages" />
            ) : pages.length === 0 ? (
              <p className="text-sm text-muted">
                No Facebook Page is ready for posting. Connect one on the Social accounts page.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {pages.map((page) => (
                  <li key={page.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-white/10">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-brand-600"
                        checked={accountIds.includes(page.id)}
                        disabled={write.isPending}
                        onChange={() => togglePage(page.id)}
                      />
                      <PlatformIcon platform={page.platform} />
                      <span className="min-w-0 truncate">{page.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              2. Posting times
            </h3>
            {!free.hasSchedule ? (
              <Callout tone="info">
                Set your weekly posting times first, so the AI knows when to post.{' '}
                <Link
                  to={`/w/${workspace.slug}/schedule`}
                  className="font-medium underline"
                  onClick={onClose}
                >
                  Set posting times
                </Link>
              </Callout>
            ) : free.loading ? (
              <Spinner label="Checking your calendar" />
            ) : free.slots.length === 0 ? (
              <p className="text-sm text-muted">
                Every posting time in the next {PLAN_DAYS} days already has a post on these Pages.
              </p>
            ) : (
              <>
                <Select
                  label={`How many posts? (${free.slots.length} free posting ${
                    free.slots.length === 1 ? 'time' : 'times'
                  } in the next ${PLAN_DAYS} days)`}
                  value={String(howMany)}
                  disabled={write.isPending}
                  onChange={(e) => setCount(Number(e.target.value))}
                >
                  {Array.from({ length: maxPosts }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'post' : 'posts'}
                    </option>
                  ))}
                </Select>
                <div className="flex items-start gap-2 text-xs text-muted">
                  <CalendarRange className="h-3.5 w-3.5" aria-hidden="true" />
                  <ul
                    className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted"
                    aria-label="Posting times"
                  >
                    {chosen.map((slot) => (
                      <li key={slot.instant.getTime()}>
                        {slotLabel(slot)}
                        {themeOf(slot) && (
                          <span className="text-brand-700 dark:text-brand-300">
                            {' '}
                            · {themeOf(slot)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="text-xs text-muted">
                  {hasThemes
                    ? 'Each post follows its day’s theme. '
                    : 'Give each weekday a theme so the week is balanced. '}
                  <Link
                    to={`/w/${workspace.slug}/schedule`}
                    className="font-medium text-brand-700 hover:underline dark:text-brand-300"
                    onClick={onClose}
                  >
                    {hasThemes ? 'Change weekly themes' : 'Set weekly themes'}
                  </Link>
                </p>
              </>
            )}
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">3. This week</h3>
            <Textarea
              label={
                <>
                  What&apos;s happening this week?{' '}
                  <span className="font-normal text-muted">(optional)</span>
                </>
              }
              rows={3}
              maxLength={AI_LIMITS.ASSIST_TOPIC_MAX}
              placeholder="For example: new winter menu from Friday, 10% off cakes on Sunday, we are hiring"
              value={notes}
              disabled={write.isPending}
              onChange={(e) => setNotes(e.target.value)}
            />
            <Select
              label="What should the posts do?"
              value={goal}
              disabled={write.isPending}
              onChange={(e) => setGoal(e.target.value)}
            >
              {GOALS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </Select>
            <Select
              label="Language of the posts"
              value={language}
              disabled={write.isPending}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="">Same as my notes (or English)</option>
              {Object.entries(AI_LANGUAGES).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </Select>
            {(hashtagSets.data?.items ?? []).length > 0 && (
              <Select
                label="Add a hashtag set to every post"
                value={setId}
                disabled={write.isPending}
                onChange={(e) => setSetId(e.target.value)}
              >
                <option value="">No set</option>
                {hashtagSets.data.items.map((set) => (
                  <option key={set.id} value={set.id}>
                    {set.name} ({set.hashtags.length})
                  </option>
                ))}
              </Select>
            )}
            <div className="space-y-2.5">
              {imagesReady && (
                <Check
                  checked={makeImages}
                  onChange={setMakeImages}
                  disabled={write.isPending}
                  title="Create a picture for each post"
                  hint={
                    images.free
                      ? 'Free, square pictures.'
                      : images.provider === 'OPENAI'
                        ? `ChatGPT pictures, billed by OpenAI per picture${
                            images.designs ? ', in the look of your picture designs' : ''
                          }.`
                        : 'Billed by Google per picture.'
                  }
                />
              )}
              {imagesReady && makeImages && hasBrandStyle && (
                <Check
                  checked={useBrand}
                  onChange={setUseBrand}
                  disabled={write.isPending}
                  title="Use my brand style"
                  hint={brandKit.imageStyle?.trim() || 'Your brand colours'}
                />
              )}
              {imagesReady && makeImages && uploads && (
                <Check
                  checked={withText}
                  onChange={setWithText}
                  disabled={write.isPending}
                  title="Put text on the pictures"
                  hint={`Eye-catching advert pictures: ${writerName} writes a short headline, label and call to action for each, drawn in your brand colours. You can change the words.`}
                />
              )}
              {imagesReady && makeImages && drawText && (
                <Select
                  label="Look of the text"
                  value={posterStyle}
                  disabled={write.isPending}
                  onChange={(e) => {
                    setPosterStyle(e.target.value);
                    rememberPosterStyle(workspace.id, e.target.value);
                  }}
                >
                  {POSTER_STYLES.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}: {option.hint}
                    </option>
                  ))}
                </Select>
              )}
              {imagesReady && makeImages && stampable && (
                <Check
                  checked={stamp}
                  onChange={setStamp}
                  disabled={write.isPending}
                  title={`Add my logo${brandKit.frame ? ' and frame' : ''}`}
                  hint="From your Brand kit."
                />
              )}
              {savedWhatsappLine && (
                <Check
                  checked={addWhatsapp}
                  onChange={setAddWhatsapp}
                  disabled={write.isPending}
                  title="Add my WhatsApp link to each post"
                  hint="At the end of each caption, from your Brand kit. Not sent to AI."
                />
              )}
              <Check
                checked={avoidRecent}
                onChange={setAvoidRecent}
                disabled={write.isPending}
                title="Don’t repeat my recent posts"
                hint="The AI sees the first lines of your last 10 posts."
              />
            </div>
          </section>

          <p className="text-xs text-muted">
            Sent to {writerName}: your notes, the goal, the Page name, your brand kit, the day and
            time of each post{hasThemes ? ' with its theme' : ''}
            {avoidRecent ? ' and the first lines of your last 10 posts' : ''}.
            {imagesReady && makeImages
              ? images.provider === 'OPENAI'
                ? ` Each picture description${
                    images.designs ? ' and your picture designs go' : ' goes'
                  } to OpenAI.`
                : ` Each picture description goes to ${
                    images.provider === 'CLOUDFLARE' ? 'Cloudflare' : 'Google'
                  }.`
              : ''}{' '}
            Nothing is posted until you confirm.
          </p>
          {write.error && <FormError message={write.error.message} />}
        </div>
      ) : (
        <div className="space-y-4">
          {write.data?.simulated && (
            <Callout tone="violet" size="sm">
              Simulated answer: no AI provider was contacted.
            </Callout>
          )}
          <p className="text-sm text-muted">
            Read every post and change what you like. Untick a post to leave it out. AI can make
            mistakes: check names, prices and dates.
          </p>
          <ul className="space-y-3" aria-label="Planned posts">
            {posts.map((post, index) => {
              const result = results[post.key];
              const locked = sending || Boolean(result?.draftId);
              return (
                <li
                  key={post.key}
                  className={cn(
                    'rounded-xl border p-3.5 dark:border-white/10',
                    post.include ? 'border-slate-200' : 'border-dashed border-slate-200 opacity-60',
                  )}
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-brand-600"
                        checked={post.include}
                        disabled={locked}
                        onChange={(e) => updatePost(index, { include: e.target.checked })}
                        aria-label={`Include ${post.title}`}
                      />
                      {slotLabel(post.slot)} · {post.title}
                    </label>
                    {result?.done ? (
                      <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {forReview ? 'Sent for review' : 'Scheduled'}
                      </span>
                    ) : result?.error ? (
                      <span className="text-xs text-rose-700 dark:text-rose-300">
                        {forReview ? 'Not sent' : 'Not scheduled'}: {result.error}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <PostImage
                      image={post.image}
                      title={post.title}
                      disabled={locked || picturesBusy}
                      onRetry={() => createPicture(index, post)}
                      onRemove={() => updatePost(index, { image: { state: 'none' } })}
                      onAdd={imagesReady ? () => createPicture(index, post) : null}
                    />
                    <div className="min-w-0 flex-1 space-y-2">
                      <Textarea
                        label={`Caption for ${slotLabel(post.slot)}`}
                        rows={5}
                        maxLength={COMPOSER_LIMITS.CAPTION_MAX}
                        value={post.caption}
                        disabled={locked}
                        onChange={(e) => updatePost(index, { caption: e.target.value })}
                      />
                      <Input
                        label="Hashtags"
                        value={post.hashtagsText}
                        disabled={locked}
                        onChange={(e) => updatePost(index, { hashtagsText: e.target.value })}
                      />
                      {drawText && imagesReady && (
                        <PictureText
                          post={post}
                          disabled={locked || picturesBusy}
                          onChange={(poster) => updatePost(index, { poster })}
                          onRedraw={
                            post.image.state === 'ready' && post.image.original
                              ? () => redrawPicture(index, post)
                              : null
                          }
                        />
                      )}
                      {post.include && repeatOf(index) && (
                        <p className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-200">
                          <AlertTriangle
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          {repeatOf(index)} Facebook shows repeated posts to fewer people: change
                          the wording a little.
                        </p>
                      )}
                      {hasPlaceholder(post.caption) && (
                        <p className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-200">
                          <AlertTriangle
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          Fill in the part in [square brackets] before you schedule.
                        </p>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {real && left.length > 0 && accountIds.length > 0 && (
            <RealPostConfirmation
              accountNames={pageNames}
              scheduled
              postCount={left.length}
              severalText="Each one is published as its own post"
              scheduledText=" at the times shown above"
              checked={confirmed}
              disabled={sending}
              onChange={setConfirmed}
            />
          )}
          {done > 0 && !sending && left.length > 0 && (
            <Callout tone="warning" role="status">
              {done} of {included.length} posts are scheduled. The rest were not: see the posts
              above, then try again. Posts already scheduled are not created twice.
            </Callout>
          )}
          <p className="text-xs text-muted">
            Facebook may show AI pictures as “AI info”, and shows realistic-looking AI pictures to
            fewer people when they are not labelled.
          </p>
        </div>
      )}
    </Modal>
  );
}

/** "Plan my week" on the Posts page: shown when AI is switched on for this workspace. */
export function PlanWeekButton({ simulatedMode }) {
  const { workspace, can } = useWorkspace();
  const status = useAiStatus(workspace.id);
  const [open, setOpen] = useState(false);
  if (!can(PERMISSIONS.AI_USE) || !can(PERMISSIONS.CONTENT_CREATE) || !status.data?.enabled) {
    return null;
  }
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        Plan my week
      </Button>
      {open && <PlanWeekDialog simulatedMode={simulatedMode} onClose={() => setOpen(false)} />}
    </>
  );
}
