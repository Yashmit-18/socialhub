import mongoose from 'mongoose';
import {
  ACTIVITY_ACTIONS,
  CONTENT_PACKAGE_STATUS,
  MEDIA_STATUS,
  PERMISSIONS,
  REVIEW_STATES,
  memberCan,
} from '@socialhub/shared';
import { conflict, forbidden, notFound, validationError } from '../../lib/errors.js';
import { audienceOf } from '../../models/audienceSchema.js';
import { ContentPackage, DraftComment, MediaAsset, SocialAccount } from '../../models/index.js';
import { recordActivity } from '../activity/activity.service.js';
import { reviewDecided, reviewRequested } from '../notifications/notifications.service.js';
import { hiddenMediaIds, mediaView } from '../media/media.service.js';
import { accessibleAccountFilter } from '../socialAccounts/socialAccount.service.js';
import { restrictedAccountIds, targetsAreVisible } from './contentAccess.js';

/**
 * Composer drafts (docs/COMPOSER_API_CONTRACT.md §4). A draft is a ContentPackage in status
 * DRAFT.
 *
 * Rules:
 *  - Every query is scoped to the workspace.
 *  - A draft can only target accounts its author can use (accessibleAccountFilter).
 *  - Visibility (contentAccess.js): owners, admins and members with access to all accounts
 *    see every draft. Anyone else sees a draft only if they may use EVERY account it targets;
 *    otherwise the draft does not exist for them (lists leave it out inside the query, and
 *    reading, updating or deleting it answers 404 like an unknown id). A draft with no
 *    accounts follows the content permissions alone.
 *  - Updates are full saves guarded by `version`: a stale version answers 409 and writes
 *    nothing, so two people can never silently overwrite each other.
 */

/** "Updated" activity entries are written at most this often per draft (autosave is frequent). */
export const UPDATE_LOG_INTERVAL_MS = 10 * 60 * 1000;

const ids = (list) => list.map(String);

/** Ids, out of `candidates`, of accounts in the workspace the member may use. */
async function accessibleAmong(membership, candidates) {
  if (candidates.length === 0) return new Set();
  const rows = await SocialAccount.find({
    $and: [accessibleAccountFilter(membership), { _id: { $in: candidates } }],
  }).select('_id');
  return new Set(rows.map((row) => String(row._id)));
}

function encodeCursor(doc) {
  return Buffer.from(`${doc.updatedAt.getTime()}.${doc._id}`).toString('base64url');
}

function decodeCursor(cursor) {
  const [time, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('.');
  const at = new Date(Number(time));
  if (!Number.isFinite(at.getTime()) || !mongoose.isValidObjectId(id)) {
    throw validationError({ fields: { cursor: 'This page link is not valid' } });
  }
  return { at, id: new mongoose.Types.ObjectId(id) };
}

const person = (user) => (user?._id ? { id: String(user._id), name: user.name } : null);

function reviewView(review) {
  if (!review?.state) return null;
  return {
    state: review.state,
    note: review.note ?? '',
    requestedBy: person(review.requestedBy),
    requestedAt: review.requestedAt ?? null,
    comment: review.comment ?? '',
    reviewedBy: person(review.reviewedBy),
    reviewedAt: review.reviewedAt ?? null,
    version: review.version ?? null,
  };
}

function view(pkg, visibleAccounts, assets) {
  const platformCaptions = {};
  for (const [platform, caption] of Object.entries(pkg.platformCaptions?.toObject?.() ?? {})) {
    if (typeof caption === 'string') platformCaptions[platform] = caption;
  }
  return {
    id: String(pkg._id),
    status: pkg.status,
    version: pkg.version,
    caption: pkg.caption,
    platformCaptions,
    hashtags: [...pkg.hashtags],
    hashtagPlacement: pkg.hashtagPlacement,
    keywords: [...pkg.keywords],
    firstComment: pkg.firstComment,
    audience: audienceOf(pkg.audience),
    facebookReel: Boolean(pkg.facebookReel),
    story: Boolean(pkg.story),
    media: pkg.media
      .filter((entry) => assets.has(String(entry.media)))
      .map((entry) => ({
        mediaId: String(entry.media),
        altText: entry.altText,
        media: mediaView(assets.get(String(entry.media))),
      })),
    // Never reveals accounts the reader cannot use.
    targetAccountIds: ids(pkg.targetAccounts).filter((id) => visibleAccounts.has(id)),
    createdBy: person(pkg.createdBy),
    updatedBy: person(pkg.updatedBy),
    review: reviewView(pkg.review),
    createdAt: pkg.createdAt,
    updatedAt: pkg.updatedAt,
  };
}

async function present(packages, membership) {
  const accountIds = [...new Set(packages.flatMap((p) => ids(p.targetAccounts)))];
  const mediaIds = [...new Set(packages.flatMap((p) => p.media.map((m) => String(m.media))))];
  const [visible, assets] = await Promise.all([
    accessibleAmong(membership, accountIds),
    mediaIds.length ? MediaAsset.find({ _id: { $in: mediaIds } }) : [],
  ]);
  const byId = new Map(assets.map((asset) => [String(asset._id), asset]));
  return packages.map((pkg) => view(pkg, visible, byId));
}

const withPeople = (query) =>
  query
    .populate('createdBy', 'name')
    .populate('updatedBy', 'name')
    .populate('review.requestedBy', 'name')
    .populate('review.reviewedBy', 'name');

/**
 * A draft the member may see. Unknown ids, other workspaces' drafts and drafts that target an
 * account the member cannot use all get the same 404, so nothing about them can be probed.
 */
/** The draft, if the member may see it; otherwise 404 (same as a missing one). */
export async function load(workspace, membership, packageId) {
  const pkg = mongoose.isValidObjectId(packageId)
    ? await withPeople(ContentPackage.findOne({ _id: packageId, workspace: workspace._id }))
    : null;
  if (!pkg || !targetsAreVisible(await restrictedAccountIds(membership), pkg.targetAccounts)) {
    throw notFound('Draft not found');
  }
  return pkg;
}

/**
 * Checks the body against the workspace: account access and usable media. A file the member
 * may not see (one on a draft hidden from them) gets the same answer as a missing one.
 */
async function resolveInput(workspace, membership, actor, input) {
  const fields = {};
  const allowed = await accessibleAmong(membership, input.targetAccountIds);
  if (input.targetAccountIds.some((id) => !allowed.has(id.toLowerCase()))) {
    fields.targetAccountIds =
      'One or more selected accounts are not available to you in this workspace';
  }
  const mediaIds = input.media.map((m) => m.mediaId);
  if (mediaIds.length) {
    const usable = await MediaAsset.countDocuments({
      workspace: workspace._id,
      _id: { $in: mediaIds },
      status: { $in: [MEDIA_STATUS.READY, MEDIA_STATUS.PROCESSING] },
    });
    if (
      usable !== mediaIds.length ||
      (await hiddenMediaIds(workspace, membership, actor, mediaIds)).length
    ) {
      fields.media = 'One or more attached files are missing or were not uploaded successfully';
    }
  }
  if (Object.keys(fields).length) throw validationError({ fields });
  return {
    caption: input.caption,
    platformCaptions: input.platformCaptions,
    hashtags: input.hashtags,
    hashtagPlacement: input.hashtagPlacement,
    keywords: input.keywords,
    firstComment: input.firstComment,
    audience: input.audience ?? null,
    facebookReel: input.facebookReel ?? false,
    story: input.story ?? false,
    media: input.media.map((m) => ({ media: m.mediaId, altText: m.altText })),
    targetAccounts: input.targetAccountIds,
  };
}

const logMeta = (pkg) => ({
  mediaCount: pkg.media.length,
  accountCount: pkg.targetAccounts.length,
});

export async function listDrafts(workspace, membership, { status, review, cursor, limit }) {
  const filter = { workspace: workspace._id, status };
  if (review) filter['review.state'] = review;
  // Drafts that target an account the member cannot use are left out by the query itself.
  const restricted = await restrictedAccountIds(membership);
  if (restricted?.length) filter.targetAccounts = { $nin: restricted };
  if (cursor) {
    const { at, id } = decodeCursor(cursor);
    filter.$or = [{ updatedAt: { $lt: at } }, { updatedAt: at, _id: { $lt: id } }];
  }
  const rows = await withPeople(
    ContentPackage.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit + 1),
  );
  // Second check on what the query returned (an account's access can change mid-request).
  const page = rows.slice(0, limit);
  return {
    items: await present(
      page.filter((pkg) => targetsAreVisible(restricted, pkg.targetAccounts)),
      membership,
    ),
    nextCursor: rows.length > limit ? encodeCursor(page.at(-1)) : null,
  };
}

export async function getDraft(workspace, membership, packageId) {
  const [contentPackage] = await present(
    [await load(workspace, membership, packageId)],
    membership,
  );
  return { contentPackage };
}

export async function createDraft(workspace, membership, actor, input, context) {
  const data = await resolveInput(workspace, membership, actor, input);
  const pkg = await ContentPackage.create({
    ...data,
    workspace: workspace._id,
    status: CONTENT_PACKAGE_STATUS.DRAFT,
    createdBy: actor._id,
    updatedBy: actor._id,
  });
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CONTENT_PACKAGE_CREATED,
    target: { type: 'content_package', id: pkg._id },
    metadata: logMeta(pkg),
    context,
  });
  return getDraft(workspace, membership, pkg._id);
}

export async function updateDraft(workspace, membership, actor, packageId, body, context) {
  const { version, ...input } = body;
  const current = await load(workspace, membership, packageId);
  const data = await resolveInput(workspace, membership, actor, input);

  const now = new Date();
  const logIt = !current.updateLoggedAt || now - current.updateLoggedAt >= UPDATE_LOG_INTERVAL_MS;
  // An approval is for what the reviewer saw: editing an approved draft ends its review.
  // A draft waiting for review (or sent back) stays in review; the reviewer sees the latest.
  const endsApproval = current.review?.state === REVIEW_STATES.APPROVED;
  // The version is part of the filter, so the check and the write are one atomic step.
  const updated = await ContentPackage.findOneAndUpdate(
    { _id: current._id, workspace: workspace._id, version },
    {
      $set: { ...data, updatedBy: actor._id, ...(logIt ? { updateLoggedAt: now } : {}) },
      $inc: { version: 1 },
      ...(endsApproval ? { $unset: { review: 1 } } : {}),
    },
    { returnDocument: 'after' },
  );
  if (!updated) {
    const latest = await ContentPackage.findOne({ _id: current._id }).select('version');
    if (!latest) throw notFound('Draft not found');
    throw conflict('Someone else saved this draft. Reload it to see their changes.', {
      currentVersion: latest.version,
    });
  }
  if (logIt) {
    await recordActivity({
      workspace,
      actor,
      action: ACTIVITY_ACTIONS.CONTENT_PACKAGE_UPDATED,
      target: { type: 'content_package', id: updated._id },
      metadata: logMeta(updated),
      context,
    });
  }
  return getDraft(workspace, membership, updated._id);
}

export async function deleteDraft(workspace, membership, actor, packageId, context) {
  const pkg = await load(workspace, membership, packageId);
  await ContentPackage.deleteOne({ _id: pkg._id, workspace: workspace._id });
  await DraftComment.deleteMany({ workspace: workspace._id, draft: pkg._id });
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CONTENT_PACKAGE_DELETED,
    target: { type: 'content_package', id: pkg._id },
    metadata: logMeta(pkg),
    context,
  });
}

/* ------------------------------------------------------------------ review (approval) */

const reviewTarget = (pkg) => ({
  type: 'content_package',
  id: pkg._id,
  label: [...(pkg.caption ?? '').trim()].slice(0, 60).join('') || undefined,
});

/**
 * Sends a draft for review, with an optional note for the reviewer. Allowed again after
 * changes were asked for (or after an approval, for another look).
 */
export async function requestReview(workspace, membership, actor, packageId, { note }, context) {
  const pkg = await load(workspace, membership, packageId);
  if (pkg.review?.state === REVIEW_STATES.PENDING) {
    throw conflict('This draft is already waiting for review.', { reason: 'ALREADY_IN_REVIEW' });
  }
  await ContentPackage.updateOne(
    { _id: pkg._id, workspace: workspace._id },
    {
      $set: {
        review: {
          state: REVIEW_STATES.PENDING,
          note,
          requestedBy: actor._id,
          requestedAt: new Date(),
          comment: '',
          version: pkg.version,
        },
      },
    },
  );
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CONTENT_REVIEW_REQUESTED,
    target: reviewTarget(pkg),
    metadata: { hasNote: Boolean(note) },
    context,
  });
  await reviewRequested(workspace, actor, pkg, note);
  return getDraft(workspace, membership, pkg._id);
}

/**
 * A reviewer's decision (the route checks they may publish): approve, or ask for changes with a
 * comment. `version` is the draft version they read; if the draft changed since, nothing is
 * decided (409), so an approval never covers text the reviewer did not see.
 */
export async function decideReview(
  workspace,
  membership,
  actor,
  packageId,
  { decision, comment, version },
  context,
) {
  const pkg = await load(workspace, membership, packageId);
  if (!pkg.review || pkg.review.state === REVIEW_STATES.APPROVED) {
    throw conflict('This draft is not waiting for review.', { reason: 'NOT_IN_REVIEW' });
  }
  const approve = decision === 'APPROVE';
  const updated = await ContentPackage.findOneAndUpdate(
    { _id: pkg._id, workspace: workspace._id, version, 'review.state': pkg.review.state },
    {
      $set: {
        'review.state': approve ? REVIEW_STATES.APPROVED : REVIEW_STATES.CHANGES_REQUESTED,
        'review.comment': comment,
        'review.reviewedBy': actor._id,
        'review.reviewedAt': new Date(),
        'review.version': version,
      },
    },
    { returnDocument: 'after' },
  );
  if (!updated) {
    throw conflict('The draft changed since you opened it. Reload it and review it again.', {
      reason: 'DRAFT_CHANGED',
    });
  }
  await recordActivity({
    workspace,
    actor,
    action: approve
      ? ACTIVITY_ACTIONS.CONTENT_REVIEW_APPROVED
      : ACTIVITY_ACTIONS.CONTENT_REVIEW_CHANGES_REQUESTED,
    target: reviewTarget(pkg),
    metadata: {},
    context,
  });
  await reviewDecided(workspace, actor, pkg, { approve, comment });
  return getDraft(workspace, membership, pkg._id);
}

/** Takes a draft out of review (its author changed their mind, or wants to start again). */
export async function withdrawReview(workspace, membership, actor, packageId, context) {
  const pkg = await load(workspace, membership, packageId);
  if (!pkg.review) {
    throw conflict('This draft is not in review.', { reason: 'NOT_IN_REVIEW' });
  }
  // Only the person who sent it, or someone who may approve, takes a draft out of review; an
  // approval is ended by editing the draft, not by withdrawing it.
  const reviewer = memberCan(membership.role, PERMISSIONS.CONTENT_PUBLISH, workspace);
  const sender =
    String(pkg.review.requestedBy?._id ?? pkg.review.requestedBy) === String(actor._id);
  if (!reviewer && !sender) {
    throw forbidden(
      'Only the person who sent this draft for review, an owner or an admin can take it out of review.',
    );
  }
  if (pkg.review.state === REVIEW_STATES.APPROVED && !reviewer) {
    throw conflict('This draft is already approved. Edit it to send it for review again.', {
      reason: 'ALREADY_APPROVED',
    });
  }
  await ContentPackage.updateOne(
    { _id: pkg._id, workspace: workspace._id },
    { $unset: { review: 1 } },
  );
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CONTENT_REVIEW_WITHDRAWN,
    target: reviewTarget(pkg),
    metadata: {},
    context,
  });
  return getDraft(workspace, membership, pkg._id);
}

/** A reviewer published a draft that was in review: that is its approval (publishing.service). */
export async function approveByPublishing(workspace, actor, pkg, context) {
  const updated = await ContentPackage.findOneAndUpdate(
    { _id: pkg._id, workspace: workspace._id, 'review.state': { $ne: REVIEW_STATES.APPROVED } },
    {
      $set: {
        'review.state': REVIEW_STATES.APPROVED,
        'review.reviewedBy': actor._id,
        'review.reviewedAt': new Date(),
        'review.version': pkg.version,
      },
    },
  );
  if (!updated) return;
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CONTENT_REVIEW_APPROVED,
    target: reviewTarget(pkg),
    metadata: { published: true },
    context,
  });
  await reviewDecided(workspace, actor, updated, { approve: true, viaPublish: true });
}
