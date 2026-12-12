import {
  AUDIENCE_MODES,
  MEDIA_KINDS,
  PUBLISHING_LIMITS,
  PUBLISHING_MODES,
  SOCIAL_PLATFORMS,
} from '@socialhub/shared';
import {
  CircleDashed,
  CircleX,
  Clapperboard,
  Film,
  FlaskConical,
  Images,
  MapPin,
  TriangleAlert,
  UsersRound,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Spinner } from '../../components/ui/Feedback.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { audienceSummary } from '../composer/components/audience/countries.js';
import { useNow } from '../composer/hooks/useNow.js';
import { useAutoShare, useGroupCountsByPage } from '../groups/api.js';
import { autoShareMessage } from '../groups/helpers.js';
import { PostPreview } from './PostPreview.jsx';
import { PlatformIcon } from './PublishingBadges.jsx';
import { RealPostConfirmation } from './RealPostConfirmation.jsx';
import { WhenPicker } from './ScheduleFields.jsx';
import { Notice, StatusBanner } from './StatusBanner.jsx';
import {
  createdMessage,
  errorMessages,
  platformLabel,
  postsCreatedMessage,
  statusNotices,
} from './labels.js';
import { useBestTimeSuggestion } from './bestTime.js';
import { useNextPostingSlot } from './postingSlots.js';
import { repeatText, useSimilarPosts } from './similarPosts.js';
import { useOptionalWorkspace } from '../../context/WorkspaceContext.jsx';
import { defaultTimeZone, resolveSchedule, suggestedSchedule } from './schedule.js';
import { useIdempotencyKeys } from './useIdempotencyKeys.js';
import { useCreatePublishJob, usePublishingStatus } from './usePublishing.js';
import { separateVideoPosts } from './videoPosts.js';

/** Answers to creating one of several posts that mean that very post is already on its way. */
const ALREADY_ON_ITS_WAY = new Set(['IN_PROGRESS', 'ALREADY_PUBLISHED']);

/**
 * Several photos: one post with all of them (an album on Facebook, a carousel on Instagram), or
 * one post per photo, all going out at the same time.
 */
function ImagePostsChoice({ count, perImage, disabled, onChange }) {
  const option = (value, title, text) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50/50 has-[:disabled]:cursor-not-allowed dark:border-white/10 dark:has-[:checked]:bg-brand-500/10">
      <input
        type="radio"
        name="image-posts"
        className="mt-0.5 h-4 w-4 shrink-0"
        checked={perImage === value}
        disabled={disabled}
        onChange={() => onChange(value)}
      />
      <span className="min-w-0">
        <span className="block font-medium text-slate-900 dark:text-white">{title}</span>
        <span className="mt-0.5 block text-xs text-muted">{text}</span>
      </span>
    </label>
  );
  return (
    <fieldset>
      <legend className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
        <Images className="h-4 w-4" aria-hidden="true" />
        How to post these {count} images
      </legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {option(
          false,
          `One post with all ${count} images`,
          'An album post on Facebook, a carousel on Instagram.',
        )}
        {option(
          true,
          `${count} separate posts`,
          'One image each, with the same text, all at the same time.',
        )}
      </div>
    </fieldset>
  );
}

/**
 * "Also share it as a story": a story copy of the post, with its own job (composer/hooks/
 * useStoryCopy.js). Shown disabled, with the reasons, when the file cannot be a story.
 */
function StoryCopyChoice({ where, video, problems, checked, disabled, onChange }) {
  const blocked = problems.length > 0;
  return (
    <div className="rounded-xl border border-slate-200 px-3.5 py-3 text-sm dark:border-white/10">
      <label className="flex items-start gap-2.5">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-brand-600"
          checked={checked && !blocked}
          disabled={disabled || blocked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
            <CircleDashed className="h-4 w-4 text-brand-500" aria-hidden="true" />
            Also share it as a story on {where}
          </span>
          <span className="mt-0.5 block text-xs text-muted">
            The {video ? 'video' : 'photo'} also goes out as a story, shown for 24 hours, without
            the caption. It is a second post, with its own status in the posts list.
          </span>
        </span>
      </label>
      {blocked && (
        <ul className="mt-2 space-y-1 pl-6 text-xs text-amber-800 dark:text-amber-200">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProblemList({ title, items, tone }) {
  if (!items.length) return null;
  const Icon = tone === 'danger' ? CircleX : TriangleAlert;
  return (
    <div
      role={tone === 'danger' ? 'alert' : undefined}
      className={
        tone === 'danger'
          ? 'rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
          : 'rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:border-amber-400/20 dark:bg-amber-500/10 dark:text-amber-100'
      }
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        {title}
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {items.map((item) => (
          <li key={item} className="break-words">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Also share in Facebook Groups": for a real post to Facebook Pages that are members of
 * groups. Facebook does not let apps post in groups, so this only prepares one sharing task per
 * group, created as each Page's post goes live; people post in the groups themselves.
 */
function GroupSharingOption({ pageCount, groupCount, checked, disabled, onChange }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 px-3.5 py-3 text-sm has-[:disabled]:cursor-not-allowed dark:border-white/10">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
          <UsersRound className="h-4 w-4 text-[#1877F2]" aria-hidden="true" />
          Also share in Facebook Groups
        </span>
        <span className="mt-0.5 block text-xs text-muted">
          {pageCount === 1 ? 'This Page is' : 'These Pages are'} in {groupCount}{' '}
          {groupCount === 1 ? 'group' : 'groups'}. Once the post is live, each matching group gets a
          ready-to-share task under Group sharing: a group matches when one of its tags is in the
          post’s hashtags or keywords, or when it has no tags. Facebook doesn’t let apps post in
          groups, so you post each one yourself.
        </span>
      </span>
    </label>
  );
}

/**
 * The composer's "Publish" step: who gets the post, when, and what stands in the way.
 *
 *  - `accounts`: the selected accounts (normalized), sent as `socialAccountIds`.
 *  - `errors` / `warnings`: readiness messages from the composer's validation (Meta's rules
 *    for each platform). Errors block; the server checks the same rules again.
 *  - `blockers`: other reasons the post cannot go yet (files still uploading, …).
 *  - `mediaCount`: attached files. In real (LIVE) mode Meta must download them over public
 *    HTTPS, which local storage cannot offer, so they block; the server refuses them too.
 *  - `prepare()`: saves the draft so the server publishes exactly what is on screen, and
 *    resolves to its id.
 *  - `videoPosts`: the composer's one-post-per-video helper (composer/hooks/useVideoPosts.js).
 *    With several videos for a Facebook Page (videoPosts.js), each video is published as its
 *    own post: one job per video, created one after the other. A stop part-way through says
 *    how many were created, and publishing again carries on with the rest.
 *
 * Mounted only while open. Nothing is shown as sent before the server has answered, and a
 * simulated job is never described as published.
 */
export function ComposerPublishDialog({
  workspaceId,
  workspaceTimeZone,
  accounts,
  errors = [],
  warnings = [],
  blockers = [],
  hasFirstComment = false,
  hashtagsInFirstComment = false,
  audience = null,
  facebookReel = false,
  story = false,
  storyCopy = null,
  mediaCount = 0,
  media = [],
  captions = [],
  prepare,
  videoPosts = null,
  plannedDate = null,
  onClose,
  onCreated,
}) {
  const status = usePublishingStatus(workspaceId);
  const create = useCreatePublishJob(workspaceId);
  const keyFor = useIdempotencyKeys();
  const now = useNow(30_000);
  // A post planned from the calendar starts as scheduled on that day.
  const [when, setWhen] = useState(plannedDate ? 'schedule' : 'now');
  const [schedule, setSchedule] = useState(() => {
    const suggested = suggestedSchedule(defaultTimeZone(workspaceTimeZone));
    return plannedDate && plannedDate > suggested.date
      ? { ...suggested, date: plannedDate, time: '10:00' }
      : suggested;
  });
  const bestTime = useBestTimeSuggestion(workspaceId, defaultTimeZone(workspaceTimeZone), {
    now: new Date(now),
  });
  const nextSlot = useNextPostingSlot(useOptionalWorkspace()?.workspace, {
    accountIds: accounts.map((account) => account.id),
    now: new Date(now),
    enabled: when === 'schedule',
  });
  const [scheduleTouched, setScheduleTouched] = useState(false);
  const [step, setStep] = useState('idle'); // idle | saving | sending
  const [prepareError, setPrepareError] = useState(null);
  const busy = useRef(false);
  // One post per video (several videos for a Facebook Page) is required; one post per image
  // is the person's choice. How many posts, and how many are left.
  const videoCount = videoPosts ? separateVideoPosts(accounts, media) : 0;
  const canSplitImages =
    Boolean(videoPosts) &&
    videoCount <= 1 &&
    media.length > 1 &&
    media.every((item) => item.kind === MEDIA_KINDS.IMAGE);
  const [perImageChoice, setPerImage] = useState(false);
  const perImage = canSplitImages && perImageChoice;
  const postCount = perImage ? media.length : videoCount;
  const splitting = postCount > 1;
  const pending = perImage ? videoPosts?.pendingFiles : videoPosts?.pending;
  const postsLeft = splitting && pending > 0 ? pending : postCount;
  const per = perImage ? 'image' : 'video';
  // "Also share it as a story": offered for one photo or video that is not a story itself.
  const offerStory = Boolean(storyCopy) && !story && !splitting;
  const [alsoStoryChoice, setAlsoStory] = useState(false);
  const alsoStory = offerStory && alsoStoryChoice && storyCopy.problems.length === 0;
  const storyVideo = media[0]?.kind === MEDIA_KINDS.VIDEO;
  const [progress, setProgress] = useState(null); // { done, total } while creating them
  const [stopped, setStopped] = useState(null); // { created, total, label } after a refusal
  const [allSent, setAllSent] = useState(false); // every one was already sent from here

  const mode = status.data?.mode;
  const simulated = mode === PUBLISHING_MODES.SIMULATED;
  // Real publishing needs one more deliberate step: the person confirms, in this dialog, that a
  // real public post is created on the accounts listed. The confirmation belongs to what it was
  // given for: the workspace, the mode, the accounts, the files and the captions. It is cleared
  // when any of them changes (also when the mode goes to simulation and back), and the dialog
  // starts unconfirmed on every opening.
  const live = mode === PUBLISHING_MODES.LIVE;
  const subject = JSON.stringify([
    accounts.map((account) => account.id),
    media.map((item) => item.id),
    captions.map((caption) => [caption.platform, caption.text]),
    perImage,
    alsoStory,
  ]);
  const [confirmation, setConfirmation] = useState({
    confirmed: false,
    workspaceId,
    mode,
    subject,
  });
  const stale =
    confirmation.workspaceId !== workspaceId ||
    confirmation.mode !== mode ||
    confirmation.subject !== subject;
  if (stale) setConfirmation({ confirmed: false, workspaceId, mode, subject });
  const confirmedLive = live && confirmation.confirmed && !stale;
  // Group sharing is offered for real posts to Pages that are listed as members of groups.
  const facebookPages = accounts.filter(
    (account) => account.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE,
  );
  const audiencePlaces = audienceSummary(audience);
  // "Post as a Reel": the Pages get the video as a Reel, which takes no audience location.
  const reelPages = facebookReel ? facebookPages : [];
  // Repeated posts: the same (or almost the same) caption on these accounts in the last 30 days.
  const repeatCaption =
    captions.find((c) => c.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE)?.text ??
    captions[0]?.text ??
    '';
  const similar = useSimilarPosts(workspaceId, {
    captions: [repeatCaption],
    accountIds: accounts.map((account) => account.id),
    enabled: accounts.length > 0,
  });
  const repeat = similar.data?.results?.[0]?.matches?.[0];
  const groupCounts = useGroupCountsByPage(workspaceId, {
    enabled: live && facebookPages.length > 0,
  });
  // A group several of these Pages are in is counted once per Page here (it gets one task).
  const groupCount = facebookPages.reduce(
    (total, page) => total + (groupCounts.data?.[page.id] ?? 0),
    0,
  );
  // A story cannot be shared in groups (it disappears after 24 hours).
  const offerGroups = live && groupCount > 0 && !story;
  const [shareInGroups, setShareInGroups] = useState(true);
  const autoShare = useAutoShare(workspaceId);
  const resolved = when === 'schedule' ? resolveSchedule(schedule, new Date(now)) : null;
  const notReady = accounts.filter((account) => !account.publishable);
  const serverBlocks = !status.data?.canPublish;
  // Real publishing needs files Meta can download over HTTPS.
  const needsPublicMedia =
    mode === PUBLISHING_MODES.LIVE && mediaCount > 0 && status.data?.storage?.publicUrls === false;
  const blocking = [
    ...(accounts.length === 0 ? ['Choose at least one account.'] : []),
    // The server refuses more; checked here so nothing is saved or sent first.
    ...(accounts.length > PUBLISHING_LIMITS.DESTINATIONS_MAX
      ? [
          `A post can go to at most ${PUBLISHING_LIMITS.DESTINATIONS_MAX} accounts at once. ${accounts.length} are selected.`,
        ]
      : []),
    ...errors,
    ...blockers,
    ...(needsPublicMedia
      ? [
          'The files are stored where Facebook and Instagram cannot fetch them. Real publishing needs media storage that is reachable from the internet over HTTPS.',
        ]
      : []),
  ];
  const conflict = create.error?.status === 409 ? create.error : null;
  const alreadyPublished = conflict?.details?.reason === 'ALREADY_PUBLISHED' || allSent;
  const conflictAccounts = conflict?.details?.accounts ?? [];
  const canSubmit =
    !status.isPending &&
    !serverBlocks &&
    blocking.length === 0 &&
    step === 'idle' &&
    (!live || confirmedLive);

  /**
   * Sharing tasks for the real Facebook posts just created, when asked for. Not awaited: the
   * posts are on their way whatever happens here. The promise (unlike mutate callbacks) still
   * settles after this dialog has closed.
   */
  const setUpGroupSharing = (jobs) => {
    const real = jobs.filter((job) => job?.id && job.simulated === false);
    if (!offerGroups || !shareInGroups || real.length === 0) return;
    Promise.all(real.map((job) => autoShare.mutateAsync(job.id)))
      .then((results) => {
        const groups = autoShareMessage({
          tasksCreated: results.reduce((sum, result) => sum + (result?.tasksCreated ?? 0), 0),
          pagesWaiting: results.reduce((sum, result) => sum + (result?.pagesWaiting ?? 0), 0),
        });
        toast.success(groups.title, { description: groups.description });
      })
      .catch((err) =>
        toast.error('Group sharing could not be set up', {
          description: `${err?.message ?? 'Please try again.'} You can set it up later from the post’s details.`,
        }),
      );
  };

  /** The post as it is: one job for the draft. */
  const sendPost = async (republish) => {
    setStep('saving');
    let contentPackageId;
    try {
      contentPackageId = await prepare();
    } catch (err) {
      setPrepareError(err);
      return;
    }
    setStep('sending');
    const scheduledAt = resolved?.instant.toISOString();
    const request = {
      contentPackageId,
      socialAccountIds: accounts.map((account) => account.id),
      scheduledAt,
      republish,
    };
    try {
      const { publishJob, created } = await create.mutateAsync({
        ...request,
        // Outside `request`: the key stays the same whether or not the post is confirmed.
        idempotencyKey: keyFor(request),
        // Only when the person ticked "This creates a REAL public post". The server refuses
        // a real post without it, also when this screen still believed it was simulated.
        confirmRealPost: confirmedLive,
      });
      const message = createdMessage({
        simulated: publishJob?.simulated ?? simulated,
        scheduledAt,
        timeZone: schedule.timeZone,
        created,
      });
      if (created === false) toast.info(message.title);
      else toast.success(message.title, { description: message.description });
      setUpGroupSharing([publishJob]);
      if (alsoStory) await sendStory(scheduledAt, republish);
      onCreated?.(publishJob);
    } catch {
      // Shown in the dialog from create.error.
    }
  };

  /**
   * The story copy, after its post was created: a job of its own for the same accounts and
   * time. If it is refused the post stays as it is, and the person is told the story was not
   * created.
   */
  const sendStory = async (scheduledAt, republish) => {
    try {
      const contentPackageId = await storyCopy.prepare();
      const request = {
        contentPackageId,
        socialAccountIds: accounts.map((account) => account.id),
        scheduledAt,
        republish,
      };
      await create.mutateAsync({
        ...request,
        idempotencyKey: keyFor(request),
        confirmRealPost: confirmedLive,
      });
      storyCopy.markSent();
      toast.success(
        simulated
          ? 'The story is being simulated too.'
          : scheduledAt
            ? 'The story is scheduled too.'
            : 'The story is on its way too.',
      );
    } catch (err) {
      toast.error('The post was created, but its story was not.', {
        description: `${errorMessages(err).join(' ') || 'Please try again.'} You can publish the story from the composer.`,
      });
    }
  };

  /**
   * One post per video: one job for each video's draft copy, one after the other. Posts already
   * sent from this composer are skipped (unless `republish`), so after a refusal, publishing
   * again carries on with the rest.
   */
  const sendVideoPosts = async (republish) => {
    setStep('saving');
    let posts;
    try {
      // The team draft keeps every video, as on screen; each post gets a one-video copy.
      await prepare();
      posts = await videoPosts.prepare({ again: republish, allFiles: perImage });
    } catch (err) {
      setPrepareError(err);
      return;
    }
    if (posts.length === 0) {
      setAllSent(true);
      return;
    }
    setStep('sending');
    const scheduledAt = resolved?.instant.toISOString();
    const socialAccountIds = accounts.map((account) => account.id);
    const jobs = [];
    for (const [index, post] of posts.entries()) {
      setProgress({ done: index, total: posts.length });
      const request = {
        contentPackageId: post.contentPackageId,
        socialAccountIds,
        scheduledAt,
        republish,
      };
      try {
        const { publishJob } = await create.mutateAsync({
          ...request,
          idempotencyKey: keyFor(request),
          confirmRealPost: confirmedLive,
        });
        if (publishJob) jobs.push(publishJob);
        videoPosts.markSent(post.key);
      } catch (err) {
        // This very post is already on its way (an earlier answer did not arrive).
        if (err?.status === 409 && ALREADY_ON_ITS_WAY.has(err?.details?.reason)) {
          videoPosts.markSent(post.key);
          create.reset();
          continue;
        }
        // The rest are not sent: the person sees why first (shown from create.error).
        setStopped({ created: index, total: posts.length, label: post.label });
        return;
      }
    }
    const message = postsCreatedMessage({
      simulated: jobs[0]?.simulated ?? simulated,
      scheduledAt,
      timeZone: schedule.timeZone,
      count: posts.length,
      per,
    });
    toast.success(message.title, { description: message.description });
    setUpGroupSharing(jobs);
    // Several jobs: the Publishing page lists them; there is no single post to show.
    onCreated?.(null);
  };

  const submit = async (republish = false) => {
    if (busy.current || !canSubmit) return;
    if (resolved?.error) {
      setScheduleTouched(true);
      return;
    }
    busy.current = true;
    setPrepareError(null);
    setStopped(null);
    setAllSent(false);
    create.reset();
    try {
      await (splitting ? sendVideoPosts(republish) : sendPost(republish));
    } finally {
      busy.current = false;
      setStep('idle');
      setProgress(null);
    }
  };

  const postsLabel = `${postsLeft} ${postsLeft === 1 ? 'post' : 'posts'}`;
  const confirmLabel = splitting
    ? when === 'schedule'
      ? simulated
        ? `Schedule ${postsLeft === 1 ? '1 simulation' : `${postsLeft} simulations`}`
        : `Schedule ${postsLabel}`
      : simulated
        ? `Simulate ${postsLabel}`
        : `Publish ${postsLabel}`
    : when === 'schedule'
      ? simulated
        ? 'Schedule simulation'
        : 'Schedule post'
      : simulated
        ? 'Start simulation'
        : 'Publish now';
  const sendingLabel = progress ? `Sending ${progress.done + 1} of ${progress.total}…` : 'Sending…';

  return (
    <Modal
      open
      onClose={step === 'idle' ? onClose : undefined}
      dismissible={step === 'idle'}
      size="lg"
      title={simulated ? 'Publish (simulation)' : story ? 'Publish story' : 'Publish post'}
      description={`${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'} selected${
        splitting ? ` · ${postCount} posts, one per ${per}` : ''
      }`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={step !== 'idle'}>
            Close
          </Button>
          {alreadyPublished ? (
            <Button
              variant="danger"
              loading={step !== 'idle'}
              disabled={!canSubmit}
              onClick={() => submit(true)}
            >
              Publish again anyway
            </Button>
          ) : (
            <Button
              loading={step !== 'idle'}
              disabled={!canSubmit || Boolean(scheduleTouched && resolved?.error)}
              onClick={() => submit(false)}
            >
              {step === 'saving'
                ? 'Saving draft…'
                : step === 'sending'
                  ? sendingLabel
                  : confirmLabel}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        {status.isPending ? (
          <div className="flex justify-center py-2">
            <Spinner label="Checking whether publishing is available" />
          </div>
        ) : status.error ? (
          <Notice
            tone="warning"
            title="We could not check whether publishing is available."
            text="Try again in a moment."
          />
        ) : (
          <>
            {simulated && (
              <Notice
                tone="info"
                icon={FlaskConical}
                title="Simulation mode: nothing will be posted to Facebook or Instagram."
                text="The post goes through the real queue and worker, and each account gets a simulated result. No post is created on Meta and no post ID is shown."
              />
            )}
            <StatusBanner
              notices={statusNotices(status.data).filter((notice) => notice.key !== 'simulated')}
            />
          </>
        )}

        {splitting && !perImage && (
          <Notice
            tone="info"
            icon={Film}
            title={`${postCount} videos, so ${postCount} posts.`}
            text="Facebook takes one video per post, so each video is published as its own post, with the same text, on every account below."
          />
        )}

        {/* A story shows only its photo or video, so no caption is previewed for one. */}
        <PostPreview media={media} captions={story ? [] : captions} />

        {canSplitImages && (
          <ImagePostsChoice
            count={media.length}
            perImage={perImage}
            disabled={step !== 'idle'}
            onChange={(next) => {
              setPerImage(next);
              create.reset();
              setAllSent(false);
              setStopped(null);
            }}
          />
        )}

        {offerStory && (
          <StoryCopyChoice
            where={storyCopy.where}
            video={storyVideo}
            problems={storyCopy.problems}
            checked={alsoStoryChoice}
            disabled={step !== 'idle'}
            onChange={(next) => {
              setAlsoStory(next);
              create.reset();
            }}
          />
        )}

        <section aria-label="Accounts">
          <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Sending to</h3>
          {accounts.length === 0 ? (
            <p className="text-sm text-muted">No accounts selected.</p>
          ) : (
            <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {accounts.map((account) => (
                <li
                  key={account.id}
                  className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm dark:border-white/10"
                >
                  <PlatformIcon platform={account.platform} className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-800 dark:text-slate-100">
                    {account.name}
                  </span>
                  <span className="hidden shrink-0 text-xs text-muted sm:inline">
                    {platformLabel(account.platform)}
                  </span>
                  {!account.publishable && (
                    <span className="shrink-0 text-xs font-medium text-amber-700 dark:text-amber-300">
                      Needs attention
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {notReady.length > 0 && (
            <p className="mt-2 text-xs text-amber-800 dark:text-amber-200">
              Accounts that need attention cannot receive posts until they are reconnected or fixed
              on the Social accounts page.
            </p>
          )}
        </section>

        <WhenPicker
          mode={when}
          onModeChange={(next) => {
            setWhen(next);
            create.reset();
            setAllSent(false);
          }}
          schedule={schedule}
          onScheduleChange={(next) => {
            setSchedule(next);
            create.reset();
            setAllSent(false);
          }}
          scheduleError={scheduleTouched ? resolved?.error : null}
          now={new Date(now)}
          disabled={step !== 'idle'}
          workspaceTimeZone={workspaceTimeZone}
          simulated={simulated}
          suggestion={bestTime}
          slot={nextSlot}
        />

        {offerGroups && (
          <GroupSharingOption
            pageCount={facebookPages.length}
            groupCount={groupCount}
            checked={shareInGroups}
            disabled={step !== 'idle'}
            onChange={setShareInGroups}
          />
        )}

        {live && accounts.length > 0 && (
          <RealPostConfirmation
            accountNames={accounts.map((account) => account.name)}
            scheduled={when === 'schedule'}
            postCount={splitting ? postsLeft : alsoStory ? 2 : 1}
            {...(perImage ? { severalText: 'Each image is published as its own post' } : {})}
            {...(alsoStory ? { severalText: 'The post and its story are published' } : {})}
            checked={confirmedLive}
            disabled={step !== 'idle'}
            onChange={(confirmed) => setConfirmation({ confirmed, workspaceId, mode, subject })}
          />
        )}

        {reelPages.length > 0 && (
          <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700 dark:bg-white/[0.04] dark:text-slate-200">
            <Clapperboard className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" />
            <span>
              {mediaCount > 1
                ? 'Each video goes out as a Reel on '
                : 'The video goes out as a Reel on '}
              <span className="font-medium">{reelPages.map((page) => page.name).join(', ')}</span>.
            </span>
          </p>
        )}

        {story && (
          <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700 dark:bg-white/[0.04] dark:text-slate-200">
            <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" />
            <span>
              The {storyVideo ? 'video' : 'photo'} goes out as a story on{' '}
              <span className="font-medium">
                {accounts.map((account) => account.name).join(', ')}
              </span>
              , shown for 24 hours.
            </span>
          </p>
        )}

        {audiencePlaces && facebookPages.length > 0 && reelPages.length === 0 && !story && (
          <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700 dark:bg-white/[0.04] dark:text-slate-200">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" />
            <span>
              {audience.mode === AUDIENCE_MODES.ONLY
                ? 'On Facebook, only people in '
                : 'Facebook will show this more to people in '}
              <span className="font-medium">{audiencePlaces}</span>
              {audience.mode === AUDIENCE_MODES.ONLY ? ' can see it.' : '.'}
            </span>
          </p>
        )}

        <ProblemList title="Fix these before publishing" items={blocking} tone="danger" />
        <ProblemList
          title="Worth checking"
          items={[
            ...warnings,
            ...(repeat
              ? [
                  `This caption is the same as, or very close to, ${repeatText(repeat)}. Facebook shows repeated posts to fewer people: change the wording a little.`,
                ]
              : []),
            ...(audiencePlaces &&
            accounts.some((a) => a.platform === SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT)
              ? ['Instagram has no audience location: the post shows there as usual.']
              : []),
            ...(audiencePlaces && reelPages.length > 0
              ? [
                  'The audience location is not used for the Reel: Facebook does not take one for Reels.',
                ]
              : []),
            ...(audiencePlaces && story
              ? ['The audience location is not used for a story: Facebook does not take one.']
              : []),
            ...(hasFirstComment
              ? ['The first comment is saved with the draft but is not sent with the post yet.']
              : []),
            // Even without comment text: the hashtags would go in that (unsent) comment.
            ...(hashtagsInFirstComment
              ? [
                  'The hashtags are set to go in the first comment, which is not sent yet, so they will not be posted. Put them in the caption to include them.',
                ]
              : []),
          ]}
          tone="warning"
        />

        {prepareError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
          >
            <p className="font-semibold">The draft could not be saved, so nothing was sent.</p>
            <p className="mt-0.5 break-words">{prepareError.message}</p>
          </div>
        )}
        {allSent && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
          >
            <p>
              These {per === 'image' ? 'images' : 'videos'} were already sent from here, one post
              each.
            </p>
            <p className="mt-1">
              If you publish again, these accounts will get the same posts a second time.
            </p>
          </div>
        )}
        {create.error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
          >
            {stopped && (
              <p className="mb-1 font-semibold">
                {stopped.created} of {stopped.total} posts {stopped.created === 1 ? 'was' : 'were'}{' '}
                created. The post for “{stopped.label}” was not, and the rest were not sent:
              </p>
            )}
            {errorMessages(create.error).map((message) => (
              <p key={message} className="break-words">
                {message}
              </p>
            ))}
            {conflictAccounts.length > 0 && (
              <p className="mt-1 break-words">Accounts: {conflictAccounts.join(', ')}</p>
            )}
            {alreadyPublished && (
              <p className="mt-1">
                {story
                  ? 'If you publish again, these accounts get it again, as a story.'
                  : 'If you publish again, these accounts will get the same post a second time.'}
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
