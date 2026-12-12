import mongoose from 'mongoose';
import {
  ACTIVE_JOB_STATUSES,
  ACTIVITY_ACTIONS,
  AI_API_ERRORS,
  COMPOSER_LIMITS,
  ERROR_CODES,
  MEDIA_KINDS,
  MEDIA_MIME_TYPES,
  MEDIA_STATUS,
  PERMISSIONS,
  hasPermission,
} from '@socialhub/shared';
import { config } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { randomToken } from '../../lib/crypto.js';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors.js';

import { ContentPackage, MediaAsset, PublishJob, Workspace } from '../../models/index.js';
import { getStorage, requireStorage } from '../../storage/index.js';
import { probeMedia } from '../../storage/mediaProbe.js';
import { recordActivity } from '../activity/activity.service.js';
import { restrictedAccountIds } from '../contentPackages/contentAccess.js';

/**
 * Media uploads for the composer (docs/COMPOSER_API_CONTRACT.md §5).
 *
 *   1. createUpload   issues a short-lived upload slot bound to a server-generated upload
 *                     key, the declared type and the declared size. Nothing is "uploaded" yet.
 *   2. (browser)      PUTs the bytes straight to storage, at the upload key.
 *   3. completeUpload copies the object to its final key (which no link can write to) and
 *                     verifies the copy: declared size, real type, dimensions. Only then is
 *                     the asset READY, and from then on its bytes cannot be changed.
 */

const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

/** How long one completion request may hold an asset before another may take over. */
export const VERIFY_CLAIM_MS = 2 * 60 * 1000;
/** Unfinished uploads are kept this long after their slot expired, then removed. */
export const ABANDONED_UPLOAD_GRACE_MS = 60 * 60 * 1000;
/** How long a link to show a file in SocialHub stays valid (a new one comes with every read). */
export const VIEW_LINK_TTL_SECONDS = 6 * 60 * 60;
/** Verified or failed files that no draft references are removed after this long. */
export const UNREFERENCED_MEDIA_TTL_MS = 24 * 60 * 60 * 1000;

/** API shape of an asset (contract §5.2). `url` is only present for verified files. */
export function mediaView(asset, storage = getStorage()) {
  const servable =
    asset.status === MEDIA_STATUS.READY && storage && storage.name === asset.storageDriver;
  // For the browser: a same-origin, signed link that expires (local storage), or the public
  // storage URL (S3). Never a link Meta would use.
  const view = storage?.viewUrl ?? storage?.publicUrl;
  const url = servable ? view(asset.storageKey, { expiresInSeconds: VIEW_LINK_TTL_SECONDS }) : null;
  return {
    id: String(asset._id),
    kind: asset.kind,
    status: asset.status,
    fileName: asset.fileName,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    width: asset.width ?? null,
    height: asset.height ?? null,
    durationSec: asset.durationSec ?? null,
    url,
    // No thumbnails are generated yet: images are their own thumbnail, videos have none.
    thumbnailUrl: asset.kind === MEDIA_KINDS.IMAGE ? url : null,
    failureReason: asset.failureReason ?? null,
    aiGenerated: asset.aiGenerated?.provider
      ? { provider: asset.aiGenerated.provider, simulated: Boolean(asset.aiGenerated.simulated) }
      : null,
    createdAt: asset.createdAt,
  };
}

const neededByActiveJob = (mediaId) =>
  PublishJob.exists({ 'content.media.media': mediaId, status: { $in: ACTIVE_JOB_STATUSES } });

async function findAsset(workspace, mediaId) {
  const asset = mongoose.isValidObjectId(mediaId)
    ? await MediaAsset.findOne({ _id: mediaId, workspace: workspace._id })
    : null;
  // Unknown and other-workspace ids look the same, so ids cannot be probed.
  if (!asset) throw notFound('File not found');
  return asset;
}

export async function createUpload(workspace, actor, { fileName, mimeType, sizeBytes, kind }) {
  const storage = requireStorage();
  // A driver with little space (the database) takes smaller files than the composer allows.
  if (storage.maxFileBytes && sizeBytes > storage.maxFileBytes) {
    throw new AppError(
      413,
      ERROR_CODES.PAYLOAD_TOO_LARGE,
      `This server keeps files up to ${Math.floor(storage.maxFileBytes / 1_000_000)} MB. Choose a smaller file or shorten the video.`,
    );
  }
  const now = new Date();
  const ttl = config.storage.uploadTtlSeconds;
  const id = new mongoose.Types.ObjectId();
  const extension = EXTENSIONS[mimeType];
  // Both keys are generated here: the client can never choose where a file is written.
  // The upload link is signed for `uploadKey` only. `storageKey` is where the verified
  // file will live; nothing outside this API can write to it.
  const uploadKey = `uploads/${workspace._id}/${id}/${randomToken(18)}.${extension}`;
  const storageKey = `workspaces/${workspace._id}/media/${id}/${randomToken(18)}.${extension}`;
  const upload = storage.createUpload({
    key: uploadKey,
    contentType: mimeType,
    sizeBytes,
    expiresInSeconds: ttl,
    now,
  });
  const asset = await MediaAsset.create({
    _id: id,
    workspace: workspace._id,
    kind,
    fileName,
    mimeType,
    sizeBytes,
    storageKey,
    uploadKey,
    storageDriver: storage.name,
    uploadedBy: actor._id,
    uploadExpiresAt: new Date(now.getTime() + ttl * 1000),
  });
  return { media: { id: String(asset._id), status: asset.status }, upload };
}

/** Removes everything this asset may have in storage (best effort). */
async function removeObjects(asset, storage) {
  for (const key of new Set([asset.uploadKey, asset.storageKey].filter(Boolean))) {
    await storage.remove(key).catch((err) => {
      logger.warn({ err, mediaId: String(asset._id) }, 'Could not remove a stored file');
    });
  }
}

async function fail(asset, storage, reason) {
  // A file that failed verification must not stay in storage, under either key.
  await removeObjects(asset, storage);
  const failed = await MediaAsset.findOneAndUpdate(
    { _id: asset._id },
    {
      $set: { status: MEDIA_STATUS.FAILED, failureReason: reason, completedAt: new Date() },
      $unset: { verifyingAt: 1, uploadKey: 1 },
    },
    { returnDocument: 'after' },
  );
  return { media: mediaView(failed, storage) };
}

const releaseClaim = (asset) =>
  MediaAsset.updateOne({ _id: asset._id }, { $unset: { verifyingAt: 1 } });

const notArrived = () =>
  new AppError(
    409,
    ERROR_CODES.UPLOAD_INCOMPLETE,
    'The file has not arrived in storage yet. Upload it again.',
  );

/** Checks the bytes stored at `key`. Returns `{ reason }` on failure or `{ probe }`. */
async function inspect(asset, storage, key) {
  const stored = await storage.stat(key);
  if (!stored || stored.sizeBytes !== asset.sizeBytes) {
    return { reason: 'The stored file is not the size that was announced.' };
  }
  const probe = await probeMedia(
    (start, length) => storage.read(key, start, length),
    stored.sizeBytes,
  );
  // Images must be exactly the declared format. MP4 and MOV share one container family,
  // so for videos any supported video container is accepted.
  const matches =
    asset.kind === MEDIA_KINDS.IMAGE
      ? probe.mimeType === asset.mimeType
      : MEDIA_MIME_TYPES[MEDIA_KINDS.VIDEO].includes(probe.mimeType);
  if (!matches) return { reason: 'The file content does not match its type.' };
  if (asset.kind === MEDIA_KINDS.IMAGE && !(probe.width && probe.height)) {
    return { reason: 'The image could not be read. It may be damaged.' };
  }
  if (Math.max(probe.width ?? 0, probe.height ?? 0) > COMPOSER_LIMITS.DIMENSION_MAX) {
    return {
      reason: `The file is larger than ${COMPOSER_LIMITS.DIMENSION_MAX.toLocaleString('en-US')} pixels on one side.`,
    };
  }
  return { probe };
}

/**
 * Verifies an upload and makes it permanent.
 *
 *  1. Claim: only one completion request works on an asset at a time.
 *  2. Copy the uploaded object to the asset's final key, which no upload link can write to.
 *  3. Verify the bytes AT THE FINAL KEY (size, real type, dimensions). What becomes READY is
 *     therefore exactly what was checked, whatever happens to the upload object meanwhile.
 *  4. READY is terminal: the final object is never copied over again.
 *
 * Reusing the upload link afterwards can only rewrite the upload object, which nothing
 * refers to any more and which the clean-up removes.
 */
export async function completeUpload(workspace, actor, mediaId, context) {
  const found = await findAsset(workspace, mediaId);
  // Only the person who started the upload finishes it. Anyone else gets the same answer as
  // an unknown id: completing an existing file would otherwise return its URL.
  if (String(found.uploadedBy) !== String(actor._id)) throw notFound('File not found');
  const storage = requireStorage();
  // Completing twice is harmless: the outcome of the first verification stands.
  if (found.status !== MEDIA_STATUS.PENDING_UPLOAD) return { media: mediaView(found, storage) };
  if (found.storageDriver !== storage.name) {
    throw conflict('This upload was started with a different storage configuration.');
  }

  const now = new Date();
  const asset = await MediaAsset.findOneAndUpdate(
    {
      _id: found._id,
      status: MEDIA_STATUS.PENDING_UPLOAD,
      $or: [
        { verifyingAt: null },
        // A claim left behind by a crashed request stops counting after a while.
        { verifyingAt: { $lt: new Date(now.getTime() - VERIFY_CLAIM_MS) } },
      ],
    },
    { $set: { verifyingAt: now } },
    { returnDocument: 'after' },
  );
  if (!asset) {
    const current = await findAsset(workspace, mediaId);
    if (current.status !== MEDIA_STATUS.PENDING_UPLOAD) {
      return { media: mediaView(current, storage) };
    }
    throw conflict('This file is being verified. Try again in a moment.');
  }

  let outcome;
  try {
    // Assets created before uploads had their own key are verified in place.
    const uploadKey = asset.uploadKey ?? asset.storageKey;
    const arrived = await storage.stat(uploadKey);
    if (!arrived) throw notArrived();
    if (uploadKey !== asset.storageKey && !(await storage.copy(uploadKey, asset.storageKey))) {
      throw notArrived();
    }
    outcome = await inspect(asset, storage, asset.storageKey);
  } catch (err) {
    // Not arrived yet, or a storage outage: the upload stays pending and can be retried.
    await releaseClaim(asset).catch(() => {});
    throw err;
  }

  if (outcome.reason) return fail(asset, storage, outcome.reason);

  const { probe } = outcome;
  const ready = await MediaAsset.findOneAndUpdate(
    { _id: asset._id, status: MEDIA_STATUS.PENDING_UPLOAD },
    {
      $set: {
        status: MEDIA_STATUS.READY,
        completedAt: new Date(),
        ...(probe.width ? { width: probe.width } : {}),
        ...(probe.height ? { height: probe.height } : {}),
        ...(probe.durationSec ? { durationSec: probe.durationSec } : {}),
      },
      $unset: { verifyingAt: 1, failureReason: 1 },
    },
    { returnDocument: 'after' },
  );
  if (!ready) return { media: mediaView(await findAsset(workspace, mediaId), storage) };

  // The upload object has served its purpose. If this fails, the clean-up removes it later.
  if (asset.uploadKey && asset.uploadKey !== asset.storageKey) {
    await storage.retireUpload(asset.uploadKey).catch((err) => {
      logger.warn({ err, mediaId: String(asset._id) }, 'Could not retire an upload object');
    });
  }
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.MEDIA_UPLOADED,
    target: { type: 'media', id: ready._id, label: ready.fileName },
    metadata: { kind: ready.kind, sizeBytes: ready.sizeBytes },
    context,
  });
  return { media: mediaView(ready, storage) };
}

/**
 * Saves an image the API made itself (created with AI) as a READY asset of `actor`, checked
 * exactly like an upload: the real type must be the declared one, it must have dimensions and
 * must not be too large. Throws 502 (reason UNUSABLE_ANSWER) when the bytes are not a usable
 * image; nothing is kept in that case.
 */
export async function createMediaFromBytes(
  workspace,
  actor,
  { bytes, mimeType, fileName, aiGenerated },
  context,
) {
  const storage = requireStorage();
  const extension = EXTENSIONS[mimeType];
  const unusable = (reason) =>
    new AppError(502, AI_API_ERRORS.AI_PROVIDER_ERROR, reason, { reason: 'UNUSABLE_ANSWER' });
  if (!extension || !mimeType.startsWith('image/')) {
    throw unusable('The image came back in a format SocialHub cannot use. Please try again.');
  }
  if (bytes.length === 0 || bytes.length > COMPOSER_LIMITS.IMAGE_MAX_BYTES) {
    throw unusable('The image came back empty or too large. Please try again.');
  }
  const id = new mongoose.Types.ObjectId();
  const storageKey = `workspaces/${workspace._id}/media/${id}/${randomToken(18)}.${extension}`;
  await storage.write(storageKey, bytes, mimeType);
  const draft = { kind: MEDIA_KINDS.IMAGE, mimeType, sizeBytes: bytes.length };
  let outcome;
  try {
    outcome = await inspect(draft, storage, storageKey);
  } catch (err) {
    await storage.remove(storageKey).catch(() => {});
    throw err;
  }
  if (outcome.reason) {
    await storage.remove(storageKey).catch(() => {});
    throw unusable(`The created image could not be used: ${outcome.reason}`);
  }
  const now = new Date();
  const asset = await MediaAsset.create({
    _id: id,
    workspace: workspace._id,
    kind: MEDIA_KINDS.IMAGE,
    fileName,
    mimeType,
    sizeBytes: bytes.length,
    storageKey,
    storageDriver: storage.name,
    uploadedBy: actor._id,
    uploadExpiresAt: now,
    status: MEDIA_STATUS.READY,
    completedAt: now,
    width: outcome.probe.width,
    height: outcome.probe.height,
    ...(aiGenerated ? { aiGenerated } : {}),
  });
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.MEDIA_UPLOADED,
    target: { type: 'media', id: asset._id, label: asset.fileName },
    metadata: {
      kind: asset.kind,
      sizeBytes: asset.sizeBytes,
      ...(aiGenerated ? { ai: true } : {}),
    },
    context,
  });
  return asset;
}

/**
 * Whether the member may see a file (and its URL). Files are unpublished content, so they
 * follow the draft visibility rule (contentPackages/contentAccess.js): members who may use
 * every account see every file; anyone else sees files they uploaded themselves and files on
 * at least one draft they can see. Everything else answers like an unknown id, so ids
 * (which are partly sequential) cannot be stepped through to reach hidden drafts' files.
 */
async function canSeeAsset(workspace, membership, actor, asset) {
  if (String(asset.uploadedBy) === String(actor._id)) return true;
  return (await hiddenMediaIds(workspace, membership, actor, [asset._id])).length === 0;
}

/**
 * The ids among `mediaIds` that the member may not see, by the same rule as canSeeAsset.
 * Drafts use it too: attaching a hidden draft's file to one's own draft would otherwise
 * reveal it (and make it visible from then on).
 */
export async function hiddenMediaIds(workspace, membership, actor, mediaIds) {
  if (!mediaIds.length) return [];
  const restricted = await restrictedAccountIds(membership);
  if (!restricted?.length) return [];
  const ids = [...new Set(mediaIds.map((id) => String(id).toLowerCase()))];
  const own = new Set(
    (
      await MediaAsset.distinct('_id', {
        workspace: workspace._id,
        _id: { $in: ids },
        uploadedBy: actor._id,
      })
    ).map(String),
  );
  const others = ids.filter((id) => !own.has(id));
  if (!others.length) return [];
  const onVisibleDraft = new Set(
    (
      await ContentPackage.distinct('media.media', {
        workspace: workspace._id,
        'media.media': { $in: others },
        targetAccounts: { $nin: restricted },
      })
    ).map(String),
  );
  return others.filter((id) => !onVisibleDraft.has(id));
}

export async function getMedia(workspace, membership, actor, mediaId) {
  const asset = await findAsset(workspace, mediaId);
  if (!(await canSeeAsset(workspace, membership, actor, asset))) throw notFound('File not found');
  return { media: mediaView(asset) };
}

/** True when a workspace's AI pictures follow this picture (Brand kit › Picture designs). */
const isPictureDesign = (mediaId) => Workspace.exists({ 'pictureDesigns.designs': mediaId });

export async function deleteMedia(workspace, membership, actor, mediaId, context) {
  const asset = await findAsset(workspace, mediaId);
  const own = String(asset.uploadedBy) === String(actor._id);
  // A file the member may not see answers like an unknown id (not 403), so deleting cannot
  // be used to find out which ids exist.
  if (!own && !(await canSeeAsset(workspace, membership, actor, asset))) {
    throw notFound('File not found');
  }
  if (!own && !hasPermission(membership.role, PERMISSIONS.MEMBERS_MANAGE)) {
    throw forbidden('Only the person who uploaded this file, or an admin, can delete it.');
  }
  if (await ContentPackage.exists({ workspace: workspace._id, 'media.media': asset._id })) {
    throw conflict('This file is used by a draft. Remove it from the draft first.');
  }
  if (await neededByActiveJob(asset._id)) {
    throw conflict('This file belongs to a post that is still being published.');
  }
  if (await isPictureDesign(asset._id)) {
    throw conflict(
      'This picture is one of your picture designs. Remove it on the Brand kit page first.',
    );
  }
  const storage = getStorage();
  if (storage && storage.name === asset.storageDriver) {
    await storage.remove(asset.storageKey);
    if (asset.uploadKey) await storage.remove(asset.uploadKey);
  }
  await MediaAsset.deleteOne({ _id: asset._id });
  if (asset.status === MEDIA_STATUS.READY) {
    await recordActivity({
      workspace,
      actor,
      action: ACTIVITY_ACTIONS.MEDIA_DELETED,
      target: { type: 'media', id: asset._id, label: asset.fileName },
      metadata: { kind: asset.kind },
      context,
    });
  }
}

/* ------------------------------------------------------------------ media library */

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Library entry: the file, whether it is kept, and whether drafts or posts still use it. */
function libraryView(asset, { drafts = 0, busy = false, canManage = false, actor } = {}) {
  const saved = Boolean(asset.savedAt);
  const inUse = drafts > 0 || busy;
  const own = String(asset.uploadedBy) === String(actor?._id);
  return {
    ...mediaView(asset),
    saved,
    usedInDrafts: drafts,
    inUse,
    canDelete: (own || canManage) && !inUse,
    // A file nobody keeps and nothing uses is removed by the clean-up after this moment.
    removedAfter:
      !saved && !inUse && asset.completedAt
        ? new Date(asset.completedAt.getTime() + UNREFERENCED_MEDIA_TTL_MS)
        : null,
  };
}

/** Usage of each file in `assets`: drafts that use it, and whether a post still needs it. */
async function usageOf(workspace, assets) {
  const ids = assets.map((a) => a._id);
  if (!ids.length) return { drafts: new Map(), busy: new Set() };
  const [rows, busy] = await Promise.all([
    ContentPackage.aggregate([
      { $match: { workspace: workspace._id, 'media.media': { $in: ids } } },
      { $unwind: '$media' },
      { $match: { 'media.media': { $in: ids } } },
      { $group: { _id: '$media.media', drafts: { $addToSet: '$_id' } } },
    ]),
    PublishJob.distinct('content.media.media', {
      workspace: workspace._id,
      'content.media.media': { $in: ids },
      status: { $in: ACTIVE_JOB_STATUSES },
    }),
  ]);
  return {
    drafts: new Map(rows.map((r) => [String(r._id), r.drafts.length])),
    busy: new Set(busy.map(String)),
  };
}

/**
 * GET /media: the workspace's ready pictures and videos the member may see (the same rule as
 * one file: everything for members who may use every account, otherwise their own files and
 * files on drafts they can see), newest first, with the workspace's storage use.
 */
export async function listLibrary(workspace, membership, actor, query) {
  const filter = { workspace: workspace._id, status: MEDIA_STATUS.READY };
  if (query.kind) filter.kind = query.kind;
  if (query.source === 'ai') filter['aiGenerated.provider'] = { $exists: true };
  if (query.source === 'upload') filter['aiGenerated.provider'] = { $exists: false };
  if (query.saved === true) filter.savedAt = { $ne: null };
  if (query.saved === false) filter.savedAt = null;
  if (query.q) filter.fileName = { $regex: escapeRegex(query.q), $options: 'i' };
  if (query.cursor) filter._id = { $lt: new mongoose.Types.ObjectId(query.cursor) };
  const restricted = await restrictedAccountIds(membership);
  if (restricted?.length) {
    const onVisibleDraft = await ContentPackage.distinct('media.media', {
      workspace: workspace._id,
      targetAccounts: { $nin: restricted },
    });
    filter.$or = [{ uploadedBy: actor._id }, { _id: { $in: onVisibleDraft } }];
  }
  const rows = await MediaAsset.find(filter)
    .sort({ _id: -1 })
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const [usage, totals] = await Promise.all([
    usageOf(workspace, page),
    MediaAsset.aggregate([
      { $match: { workspace: workspace._id, status: MEDIA_STATUS.READY } },
      { $group: { _id: null, files: { $sum: 1 }, bytes: { $sum: '$sizeBytes' } } },
    ]),
  ]);
  const canManage = hasPermission(membership.role, PERMISSIONS.MEMBERS_MANAGE);
  return {
    items: page.map((asset) =>
      libraryView(asset, {
        drafts: usage.drafts.get(String(asset._id)) ?? 0,
        busy: usage.busy.has(String(asset._id)),
        canManage,
        actor,
      }),
    ),
    nextCursor: rows.length > query.limit ? String(page.at(-1)._id) : null,
    storage: { files: totals[0]?.files ?? 0, bytes: totals[0]?.bytes ?? 0 },
  };
}

/** PUT /media/:mediaId/saved: keep a file in the library, or let the clean-up remove it. */
export async function setSaved(workspace, membership, actor, mediaId, { saved }) {
  const asset = await findAsset(workspace, mediaId);
  if (!(await canSeeAsset(workspace, membership, actor, asset))) throw notFound('File not found');
  if (asset.status !== MEDIA_STATUS.READY) {
    throw conflict('Only a file that finished uploading can be kept.');
  }
  const update = saved
    ? { $set: { savedAt: new Date(), savedBy: actor._id } }
    : { $unset: { savedAt: 1, savedBy: 1 } };
  const updated = await MediaAsset.findOneAndUpdate({ _id: asset._id }, update, { new: true });
  const usage = await usageOf(workspace, [updated]);
  return {
    media: libraryView(updated, {
      drafts: usage.drafts.get(String(updated._id)) ?? 0,
      busy: usage.busy.has(String(updated._id)),
      canManage: hasPermission(membership.role, PERMISSIONS.MEMBERS_MANAGE),
      actor,
    }),
  };
}

/**
 * Removes uploads that were never finished, and verified or failed files that no draft
 * uses. Run it on a schedule (`npm run media:cleanup -w @socialhub/api`).
 * Returns counts; a storage failure for one file leaves that file for the next run.
 */
export async function cleanupMedia({ now = new Date(), limit = 500 } = {}) {
  const storage = getStorage();
  const result = { abandoned: 0, unreferenced: 0, uploadObjects: 0, failed: 0 };
  const usable = (asset) => storage && storage.name === asset.storageDriver;

  // Upload objects of finished assets: their links have expired, so nothing can write to
  // them any more (a link reused before it expired may have left an object behind).
  const finished = await MediaAsset.find({
    status: { $ne: MEDIA_STATUS.PENDING_UPLOAD },
    uploadKey: { $exists: true },
    uploadExpiresAt: { $lt: now },
  })
    .sort({ _id: 1 })
    .limit(limit);
  for (const asset of finished) {
    try {
      if (usable(asset)) await storage.remove(asset.uploadKey);
      await MediaAsset.updateOne({ _id: asset._id }, { $unset: { uploadKey: 1 } });
      result.uploadObjects += 1;
    } catch (err) {
      result.failed += 1;
      logger.warn({ err, mediaId: String(asset._id) }, 'Could not remove an upload object');
    }
  }

  const candidates = await MediaAsset.find({
    $or: [
      {
        status: MEDIA_STATUS.PENDING_UPLOAD,
        uploadExpiresAt: { $lt: new Date(now.getTime() - ABANDONED_UPLOAD_GRACE_MS) },
      },
      {
        status: { $ne: MEDIA_STATUS.PENDING_UPLOAD },
        completedAt: { $lt: new Date(now.getTime() - UNREFERENCED_MEDIA_TTL_MS) },
        // Files kept in the media library stay.
        savedAt: null,
      },
    ],
  })
    .sort({ _id: 1 })
    .limit(limit);

  for (const asset of candidates) {
    const pending = asset.status === MEDIA_STATUS.PENDING_UPLOAD;
    if (!pending && (await ContentPackage.exists({ 'media.media': asset._id }))) continue;
    // A post that is scheduled or on its way still needs its files, draft or no draft.
    if (!pending && (await neededByActiveJob(asset._id))) continue;
    // A picture design stays, even when someone stopped keeping it in the library.
    if (!pending && (await isPictureDesign(asset._id))) continue;
    try {
      // A late upload to an expired slot may have left an object behind: remove it too.
      if (usable(asset)) {
        await storage.remove(asset.storageKey);
        if (asset.uploadKey) await storage.remove(asset.uploadKey);
      }
      await MediaAsset.deleteOne({ _id: asset._id });
      result[pending ? 'abandoned' : 'unreferenced'] += 1;
    } catch (err) {
      result.failed += 1;
      logger.warn({ err, mediaId: String(asset._id) }, 'Media clean-up failed for one file');
    }
  }
  return result;
}

/** Removes every stored object of a workspace (called before the workspace is deleted). */
export async function removeWorkspaceObjects(workspaceId) {
  const storage = getStorage();
  if (!storage) return;
  const assets = await MediaAsset.find({ workspace: workspaceId }).select(
    'storageKey uploadKey storageDriver',
  );
  for (const asset of assets) {
    if (asset.storageDriver === storage.name) await removeObjects(asset, storage);
  }
}
