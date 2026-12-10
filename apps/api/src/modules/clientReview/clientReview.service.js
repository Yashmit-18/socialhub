import {
  ACTIVITY_ACTIONS,
  CLIENT_REVIEW_DECISIONS,
  CLIENT_REVIEW_LIMITS,
  NOTIFICATION_TYPES,
  PUBLISH_JOB_STATUS,
  SOCIAL_PLATFORMS,
  composeCaption,
} from '@socialhub/shared';
import { config } from '../../config/env.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { conflict, notFound, validationError } from '../../lib/errors.js';
import {
  ClientFeedback,
  ClientReviewLink,
  MediaAsset,
  Membership,
  PublishDestination,
  PublishJob,
  SocialAccount,
  User,
  Workspace,
} from '../../models/index.js';
import { recordActivity } from '../activity/activity.service.js';
import { hiddenJobIds } from '../contentPackages/contentAccess.js';
import { mediaView } from '../media/media.service.js';
import { captionPreview, notify } from '../notifications/notifications.service.js';
import { accessibleAccountFilter } from '../socialAccounts/socialAccount.service.js';

/**
 * Client review links (docs/PUBLISHING_API.md, "Client review links"). A member who may publish
 * makes a link for the posts scheduled in the next 7, 14 or 30 days; a client opens it without
 * an account and approves each post or asks for changes. Feedback only informs the team.
 */
const DAY_MS = 86_400_000;
const L = CLIENT_REVIEW_LIMITS;
const gone = () => notFound('This review link does not work any more. Ask for a new one.');

function linkView(link, { feedback = 0 } = {}, now = new Date()) {
  return {
    id: String(link._id),
    label: link.label,
    posts: link.jobs.length,
    feedback,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
    revokedAt: link.revokedAt ?? null,
    active: !link.revokedAt && link.expiresAt > now,
    lastViewedAt: link.lastViewedAt ?? null,
    views: link.views ?? 0,
  };
}

/** POST /client-review-links: a new link. Its URL is in the answer once, never again. */
export async function createLink(
  workspace,
  membership,
  actor,
  input,
  context,
  { now = new Date() } = {},
) {
  const active = await ClientReviewLink.countDocuments({
    workspace: workspace._id,
    revokedAt: null,
    expiresAt: { $gt: now },
  });
  if (active >= L.ACTIVE_LINKS_MAX) {
    throw conflict(
      `At most ${L.ACTIVE_LINKS_MAX} review links can be active. Switch some off first.`,
    );
  }
  const accountFilter = input.socialAccountIds?.length
    ? { $and: [accessibleAccountFilter(membership), { _id: { $in: input.socialAccountIds } }] }
    : accessibleAccountFilter(membership);
  const accounts = await SocialAccount.find(accountFilter).select('_id').lean();
  const until = new Date(now.getTime() + input.days * DAY_MS);
  const jobIds = accounts.length
    ? await PublishDestination.distinct('job', {
        workspace: workspace._id,
        socialAccount: { $in: accounts.map((a) => a._id) },
        scheduledAt: { $gt: now, $lte: until },
      })
    : [];
  const hidden = new Set((await hiddenJobIds(workspace, membership)).map(String));
  const jobs = await PublishJob.find({
    _id: { $in: jobIds.filter((id) => !hidden.has(String(id))) },
    workspace: workspace._id,
    status: PUBLISH_JOB_STATUS.SCHEDULED,
  })
    .sort({ scheduledAt: 1 })
    .limit(L.POSTS_MAX)
    .select('_id')
    .lean();
  if (jobs.length === 0) {
    throw validationError(
      {
        fields: { days: `There are no scheduled posts in the next ${input.days} days to review.` },
      },
      'Nothing to review',
    );
  }
  const token = randomToken(32);
  const link = await ClientReviewLink.create({
    workspace: workspace._id,
    tokenHash: sha256(token),
    label: input.label,
    jobs: jobs.map((j) => j._id),
    createdBy: actor._id,
    expiresAt: new Date(now.getTime() + input.expiresInDays * DAY_MS),
  });
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CLIENT_REVIEW_LINK_CREATED,
    target: { type: 'client_review_link', id: link._id, label: link.label },
    metadata: { posts: jobs.length, expiresAt: link.expiresAt },
    context,
  });
  return { link: linkView(link, {}, now), url: `${config.appUrl}/review/${token}` };
}

/** GET /client-review-links: the workspace's links, newest first (never their tokens). */
export async function listLinks(workspace, { now = new Date() } = {}) {
  const links = await ClientReviewLink.find({ workspace: workspace._id })
    .sort({ createdAt: -1 })
    .limit(50);
  const counts = await ClientFeedback.aggregate([
    { $match: { workspace: workspace._id, link: { $in: links.map((l) => l._id) } } },
    { $group: { _id: '$link', n: { $sum: 1 } } },
  ]);
  const byLink = new Map(counts.map((c) => [String(c._id), c.n]));
  return {
    items: links.map((link) =>
      linkView(link, { feedback: byLink.get(String(link._id)) ?? 0 }, now),
    ),
  };
}

/** DELETE /client-review-links/:linkId: switches a link off at once. */
export async function revokeLink(workspace, actor, linkId, context, { now = new Date() } = {}) {
  const link = await ClientReviewLink.findOneAndUpdate(
    { _id: linkId, workspace: workspace._id, revokedAt: null },
    { $set: { revokedAt: now, revokedBy: actor._id } },
    { new: true },
  );
  if (!link) throw notFound('Review link not found');
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CLIENT_REVIEW_LINK_REVOKED,
    target: { type: 'client_review_link', id: link._id, label: link.label },
    context,
  });
  return { link: linkView(link, {}, now) };
}

/** GET /publish-jobs/:jobId/client-feedback: what clients said about one post. */
export async function jobFeedback(workspace, membership, jobId) {
  const job = await PublishJob.exists({ _id: jobId, workspace: workspace._id });
  const hidden = new Set((await hiddenJobIds(workspace, membership)).map(String));
  if (!job || hidden.has(String(jobId))) throw notFound('Post not found');
  const rows = await ClientFeedback.find({ workspace: workspace._id, job: jobId })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();
  return {
    items: rows.map((r) => ({
      id: String(r._id),
      decision: r.decision,
      comment: r.comment,
      name: r.name,
      createdAt: r.createdAt,
    })),
  };
}

/* ------------------------------------------------------------------ public side */

/**
 * The link behind a token, while it works: not revoked or expired, its workspace exists, and
 * the person who made it is still an active member. Anything else answers like an unknown link.
 */
async function openLink(token, now) {
  const link = await ClientReviewLink.findOne({ tokenHash: sha256(token) });
  if (!link || link.revokedAt || link.expiresAt <= now) throw gone();
  const [workspace, membership, creator] = await Promise.all([
    Workspace.findById(link.workspace).select('name slug timezone'),
    Membership.findOne({ workspace: link.workspace, user: link.createdBy }),
    User.findById(link.createdBy).select('status name'),
  ]);
  if (!workspace || !membership || creator?.status !== 'ACTIVE') throw gone();
  return { link, workspace, membership, creator };
}

/** The posts of a link the maker may still see, in time order. */
async function visibleJobs(link, workspace, membership) {
  const hidden = new Set((await hiddenJobIds(workspace, membership)).map(String));
  const ids = link.jobs.filter((id) => !hidden.has(String(id)));
  return PublishJob.find({ _id: { $in: ids }, workspace: workspace._id }).sort({ scheduledAt: 1 });
}

const STATE_FOR_CLIENT = {
  [PUBLISH_JOB_STATUS.SCHEDULED]: 'SCHEDULED',
  [PUBLISH_JOB_STATUS.QUEUED]: 'SCHEDULED',
  [PUBLISH_JOB_STATUS.PROCESSING]: 'SCHEDULED',
  [PUBLISH_JOB_STATUS.PUBLISHED]: 'PUBLISHED',
  [PUBLISH_JOB_STATUS.PARTIALLY_PUBLISHED]: 'PUBLISHED',
  [PUBLISH_JOB_STATUS.FAILED]: 'NOT_POSTED',
  [PUBLISH_JOB_STATUS.CANCELLED]: 'CANCELLED',
};

/** GET /client-review/:token (no sign-in): the posts to review, as the client sees them. */
export async function publicView(token, { now = new Date() } = {}) {
  const { link, workspace, membership, creator } = await openLink(token, now);
  const jobs = await visibleJobs(link, workspace, membership);
  const jobIds = jobs.map((j) => j._id);
  const [destinations, assets, feedback] = await Promise.all([
    PublishDestination.find({ job: { $in: jobIds } })
      .select('job accountName platform')
      .lean(),
    MediaAsset.find({
      _id: { $in: jobs.flatMap((j) => j.content.media.map((m) => m.media)) },
      workspace: workspace._id,
    }),
    ClientFeedback.find({ link: link._id, job: { $in: jobIds } })
      .sort({ createdAt: -1 })
      .lean(),
  ]);
  const assetById = new Map(assets.map((a) => [String(a._id), a]));
  // Opened again within a minute counts once.
  if (!link.lastViewedAt || now - link.lastViewedAt > 60_000) {
    await ClientReviewLink.updateOne(
      { _id: link._id },
      { $set: { lastViewedAt: now }, $inc: { views: 1 } },
    );
  }
  return {
    workspace: { name: workspace.name, timezone: workspace.timezone || 'UTC' },
    label: link.label,
    sharedBy: creator.name,
    expiresAt: link.expiresAt,
    posts: jobs.map((job) => {
      const latest = feedback.find((f) => String(f.job) === String(job._id));
      return {
        id: String(job._id),
        scheduledAt: job.scheduledAt ?? null,
        state: STATE_FOR_CLIENT[job.status] ?? 'SCHEDULED',
        accounts: destinations
          .filter((d) => String(d.job) === String(job._id))
          .map((d) => ({ name: d.accountName, platform: d.platform })),
        caption: composeCaption(job.content, SOCIAL_PLATFORMS.FACEBOOK_PAGE),
        media: job.content.media
          .map((m) => assetById.get(String(m.media)))
          .filter(Boolean)
          .map((asset) => {
            const view = mediaView(asset);
            return { kind: view.kind, url: view.url, width: view.width, height: view.height };
          })
          .filter((m) => m.url),
        feedback: latest
          ? {
              decision: latest.decision,
              comment: latest.comment,
              name: latest.name,
              at: latest.createdAt,
            }
          : null,
      };
    }),
  };
}

/** POST /client-review/:token/feedback (no sign-in): the client's answer about one post. */
export async function submitFeedback(token, input, { now = new Date() } = {}) {
  const { link, workspace, membership } = await openLink(token, now);
  if (!link.jobs.some((id) => String(id) === input.jobId)) throw notFound('Post not found');
  const [job] = (await visibleJobs(link, workspace, membership)).filter(
    (j) => String(j._id) === input.jobId,
  );
  if (!job) throw notFound('Post not found');
  const recent = await ClientFeedback.countDocuments({
    link: link._id,
    createdAt: { $gt: new Date(now.getTime() - 3_600_000) },
  });
  if (recent >= 200) throw conflict('Too many answers in a short time. Please try again later.');
  const row = await ClientFeedback.create({
    workspace: workspace._id,
    link: link._id,
    job: job._id,
    decision: input.decision,
    comment: input.comment,
    name: input.name,
  });
  await notify({
    workspace,
    recipients: [link.createdBy, job.createdBy],
    type: NOTIFICATION_TYPES.CLIENT_FEEDBACK,
    actorName: `${input.name} (client)`,
    job: job._id,
    preview: captionPreview(job.content?.caption),
    message: input.comment,
    decision: input.decision,
  });
  return {
    feedback: {
      decision: row.decision,
      comment: row.comment,
      name: row.name,
      at: row.createdAt,
    },
    approved: input.decision === CLIENT_REVIEW_DECISIONS.APPROVED,
  };
}
