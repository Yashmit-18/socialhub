import {
  NOTIFICATION_TYPES,
  NOTIFICATION_UNREAD_MAX,
  PERMISSIONS,
  memberCan,
} from '@socialhub/shared';
import { logger } from '../../config/logger.js';
import { ContentPackage, Membership, Notification, PublishJob } from '../../models/index.js';
import {
  hiddenJobIds,
  restrictedAccountIds,
  targetsAreVisible,
} from '../contentPackages/contentAccess.js';

const T = NOTIFICATION_TYPES;
const PREVIEW_CHARS = 80;
const idOf = (value) => ((value?._id ?? value) ? String(value?._id ?? value) : null);

export function captionPreview(text) {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...clean];
  return chars.length > PREVIEW_CHARS ? `${chars.slice(0, PREVIEW_CHARS).join('')}…` : clean;
}

/**
 * Writes one notification per recipient. Never throws: a notification that cannot be written
 * must not undo or fail the action it is about. The actor is never told about their own action.
 */
export async function notify({ workspace, recipients, type, actor, ...fields }) {
  try {
    const actorId = idOf(actor);
    const users = [...new Set(recipients.map(idOf).filter(Boolean))].filter((id) => id !== actorId);
    if (users.length === 0) return 0;
    await Notification.insertMany(
      users.map((user) => ({
        workspace: workspace._id ?? workspace,
        user,
        type,
        actor: actorId ?? undefined,
        actorName: actor?.name,
        ...fields,
      })),
    );
    return users.length;
  } catch (err) {
    logger.warn({ err, type }, 'Could not write a notification');
    return 0;
  }
}

/** Everyone who may approve this draft: may publish in the workspace and may see the draft. */
async function reviewersOf(workspace, pkg) {
  const members = await Membership.find({ workspace: workspace._id }).select(
    'user role accountAccess workspace',
  );
  const out = [];
  for (const member of members) {
    if (!memberCan(member.role, PERMISSIONS.CONTENT_PUBLISH, workspace)) continue;
    if (!targetsAreVisible(await restrictedAccountIds(member), pkg.targetAccounts ?? [])) continue;
    out.push(member.user);
  }
  return out;
}

export async function reviewRequested(workspace, actor, pkg, note) {
  try {
    await notify({
      workspace,
      recipients: await reviewersOf(workspace, pkg),
      type: T.REVIEW_REQUESTED,
      actor,
      draft: pkg._id,
      preview: captionPreview(pkg.caption),
      message: note ?? '',
    });
  } catch (err) {
    logger.warn({ err }, 'Could not notify reviewers');
  }
}

/** The draft's author hears the decision (`approve`), with the reviewer's comment. */
export async function reviewDecided(workspace, actor, pkg, { approve, comment, viaPublish }) {
  const author = pkg.review?.requestedBy;
  if (!author) return;
  await notify({
    workspace,
    recipients: [author],
    type: approve ? T.REVIEW_APPROVED : T.REVIEW_CHANGES_REQUESTED,
    actor,
    draft: pkg._id,
    preview: captionPreview(pkg.caption),
    message: comment ?? '',
    viaPublish: viaPublish || undefined,
  });
}

/** Called once when a post finishes: its creator hears about accounts that failed. */
export async function postFinished(jobId) {
  try {
    const job = await PublishJob.findById(jobId)
      .select('workspace createdBy counts content.caption mode status')
      .lean();
    const failed = job?.counts?.FAILED ?? 0;
    if (!job || failed === 0) return;
    await notify({
      workspace: job.workspace,
      recipients: [job.createdBy],
      type: T.POST_FAILED,
      job: job._id,
      preview: captionPreview(job.content?.caption),
      failed,
      published: job.counts?.PUBLISHED ?? 0,
      simulated: job.mode === 'SIMULATED',
    });
  } catch (err) {
    logger.warn({ err }, 'Could not notify about a failed post');
  }
}

function view(row) {
  return {
    id: String(row._id),
    type: row.type,
    actorName: row.actorName ?? null,
    draftId: row.draft ? String(row.draft) : null,
    jobId: row.job ? String(row.job) : null,
    preview: row.preview ?? '',
    message: row.message ?? '',
    failed: row.failed ?? null,
    published: row.published ?? null,
    viaPublish: Boolean(row.viaPublish),
    simulated: Boolean(row.simulated),
    read: Boolean(row.readAt),
    createdAt: row.createdAt,
  };
}

/**
 * Drops notifications about drafts or posts the member can no longer open (deleted, or hidden
 * from them by account access), so the bell never shows a caption the Posts page would hide.
 */
async function visibleOnly(workspace, membership, rows) {
  if (rows.length === 0) return rows;
  const draftIds = rows.map((r) => r.draft).filter(Boolean);
  const jobIds = rows.map((r) => r.job).filter(Boolean);
  const [restricted, drafts, jobs, hiddenJobs] = await Promise.all([
    restrictedAccountIds(membership),
    draftIds.length
      ? ContentPackage.find({ workspace: workspace._id, _id: { $in: draftIds } })
          .select('targetAccounts')
          .lean()
      : [],
    jobIds.length
      ? PublishJob.find({ workspace: workspace._id, _id: { $in: jobIds } })
          .select('_id')
          .lean()
      : [],
    jobIds.length ? hiddenJobIds(workspace, membership) : [],
  ]);
  const okDrafts = new Set(
    drafts
      .filter((d) => targetsAreVisible(restricted, d.targetAccounts ?? []))
      .map((d) => String(d._id)),
  );
  const hidden = new Set(hiddenJobs.map(String));
  const okJobs = new Set(jobs.map((j) => String(j._id)).filter((id) => !hidden.has(id)));
  return rows.filter((row) =>
    row.draft ? okDrafts.has(String(row.draft)) : row.job ? okJobs.has(String(row.job)) : true,
  );
}

export async function listNotifications(workspace, membership, user, { limit }) {
  const mine = { workspace: workspace._id, user: user._id };
  // Read a little more than asked, so hidden ones do not leave the list short.
  const [rows, unreadRows] = await Promise.all([
    Notification.find(mine)
      .sort({ _id: -1 })
      .limit(limit * 2)
      .lean(),
    Notification.find({ ...mine, readAt: null })
      .sort({ _id: -1 })
      .limit(NOTIFICATION_UNREAD_MAX + 1)
      .select('draft job')
      .lean(),
  ]);
  const [shown, unread] = await Promise.all([
    visibleOnly(workspace, membership, rows),
    visibleOnly(workspace, membership, unreadRows),
  ]);
  return { items: shown.slice(0, limit).map(view), unreadCount: unread.length };
}

export async function markRead(workspace, user, { ids, all }) {
  const filter = { workspace: workspace._id, user: user._id, readAt: null };
  if (!all) filter._id = { $in: ids };
  const result = await Notification.updateMany(filter, { $set: { readAt: new Date() } });
  return { updated: result.modifiedCount ?? 0 };
}
