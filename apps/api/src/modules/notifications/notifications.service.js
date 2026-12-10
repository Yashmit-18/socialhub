import {
  EMAIL_KIND_BY_NOTIFICATION,
  NOTIFICATION_TYPES,
  NOTIFICATION_UNREAD_MAX,
  PERMISSIONS,
  PUBLISH_ERROR_CODES,
  memberCan,
} from '@socialhub/shared';
import { config } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { sendNotificationEmail } from '../../lib/mailer.js';
import {
  ContentPackage,
  Membership,
  Notification,
  PublishDestination,
  PublishJob,
  User,
  Workspace,
} from '../../models/index.js';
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
    const emailKind = EMAIL_KIND_BY_NOTIFICATION[type];
    if (emailKind) {
      // Sent in the background: a slow mail server never holds up the action itself.
      emailCopies({ workspace, users, type, actor, fields, emailKind }).catch((err) =>
        logger.warn({ err, type }, 'Could not send notification emails'),
      );
    }
    return users.length;
  } catch (err) {
    logger.warn({ err, type }, 'Could not write a notification');
    return 0;
  }
}

function emailContent(type, actorName, fields) {
  const who = actorName || 'A teammate';
  const caption = { label: 'Post', text: fields.preview };
  switch (type) {
    case T.REVIEW_REQUESTED:
      return {
        subject: `${who} sent a post for your review`,
        quotes: [caption, { label: `Note from ${who}`, text: fields.message }],
        ctaLabel: 'Review the post',
      };
    case T.REVIEW_APPROVED:
      return {
        subject: fields.viaPublish
          ? `${who} approved and published your post`
          : `${who} approved your post`,
        quotes: [caption, { label: 'Comment', text: fields.message }],
        ctaLabel: 'Open the post',
      };
    case T.REVIEW_CHANGES_REQUESTED:
      return {
        subject: `${who} asked for changes to your post`,
        quotes: [caption, { label: `What ${who} asked for`, text: fields.message }],
        ctaLabel: 'Make the changes',
      };
    case T.COMMENT_ADDED:
      return {
        subject: `${who} commented on a post`,
        quotes: [caption, { label: `${who} wrote`, text: fields.message }],
        ctaLabel: 'Reply',
      };
    case T.CLIENT_FEEDBACK:
      return {
        subject:
          fields.decision === 'APPROVED'
            ? `${fields.actorName ?? 'Your client'} approved a post`
            : `${fields.actorName ?? 'Your client'} asked for changes to a post`,
        quotes: [caption, { label: 'Comment', text: fields.message }],
        ctaLabel: 'Open the post',
      };
    case T.POST_FAILED:
      // Simulated posts never reach Facebook: the bell is enough for those.
      if (fields.simulated) return null;
      return {
        subject: fields.tooLate
          ? 'A scheduled post was held back because it was late'
          : fields.published
            ? `Your post could not be posted to ${fields.failed} ${fields.failed === 1 ? 'account' : 'accounts'}`
            : 'Your post could not be posted',
        quotes: [caption, { label: 'What happened', text: fields.message }],
        ctaLabel: 'Open the post',
      };
    default:
      return null;
  }
}

/** Email copies for the people who keep that kind of email on (EMAIL_PREFERENCE_KEYS). */
async function emailCopies({ workspace, users, type, actor, fields, emailKind }) {
  const ws =
    workspace.slug && workspace.name
      ? workspace
      : await Workspace.findById(workspace._id ?? workspace)
          .select('name slug')
          .lean();
  if (!ws || (!fields.draft && !fields.job)) return;
  const content = emailContent(type, actor?.name, fields);
  if (!content) return;
  const people = await User.find({ _id: { $in: users }, status: 'ACTIVE' })
    .select('email emailNotifications')
    .lean();
  const tab = type === T.POST_FAILED ? (fields.published ? 'partial' : 'failed') : 'scheduled';
  const url = fields.draft
    ? `${config.appUrl}/w/${ws.slug}/compose?draft=${idOf(fields.draft)}`
    : `${config.appUrl}/w/${ws.slug}/publishing?tab=${tab}&post=${idOf(fields.job)}`;
  for (const person of people) {
    if (person.emailNotifications?.[emailKind] === false) continue;
    await sendNotificationEmail({
      to: person.email,
      subject: `${content.subject} · ${ws.name}`,
      heading: content.subject,
      lines: [`In ${ws.name} on SocialHub.`],
      quotes: content.quotes,
      ctaLabel: content.ctaLabel,
      url,
      settingsUrl: `${config.appUrl}/account`,
      kind: `notification_${type.toLowerCase()}`,
    }).catch((err) => logger.warn({ err, type }, 'A notification email was not sent'));
  }
}

async function canSeeDraft(workspace, userId, pkg) {
  try {
    const member = await Membership.findOne({
      workspace: workspace._id ?? workspace,
      user: userId?._id ?? userId,
    }).select('user role accountAccess workspace');
    if (!member) return false;
    return targetsAreVisible(await restrictedAccountIds(member), pkg.targetAccounts ?? []);
  } catch (err) {
    logger.warn({ err }, 'Could not check who may see a draft');
    return false;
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
  // The writer may have lost access to the draft's accounts since sending it: then they hear
  // nothing (no caption in an email or the bell).
  if (!(await canSeeDraft(workspace, author, pkg))) return;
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
    // Posts held back because they were late say so (the message tells what to do).
    const late = await PublishDestination.findOne({
      job: job._id,
      state: 'FAILED',
      'error.code': PUBLISH_ERROR_CODES.TOO_LATE,
    })
      .select('error.message')
      .lean();
    await notify({
      workspace: job.workspace,
      recipients: [job.createdBy],
      type: T.POST_FAILED,
      job: job._id,
      preview: captionPreview(job.content?.caption),
      failed,
      published: job.counts?.PUBLISHED ?? 0,
      simulated: job.mode === 'SIMULATED',
      // `tooLate` only shapes the email; the bell shows the message.
      ...(late ? { message: late.error.message, tooLate: true } : {}),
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
    decision: row.decision ?? null,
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
