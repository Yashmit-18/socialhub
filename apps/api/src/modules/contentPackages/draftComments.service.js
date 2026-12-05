import { DRAFT_COMMENTS_PER_DRAFT_MAX, NOTIFICATION_TYPES, ROLES } from '@socialhub/shared';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { DraftComment, Membership } from '../../models/index.js';
import { captionPreview, notify } from '../notifications/notifications.service.js';
import { restrictedAccountIds, targetsAreVisible } from './contentAccess.js';
import { load } from './contentPackage.service.js';

/**
 * Comments on a draft: teammates talk about the post where it is written. Whoever may see the
 * draft sees its comments (the draft's own visibility rule, contentAccess.js); people who may
 * write drafts may comment. Authors delete their own; owners and admins delete any.
 */

const idOf = (value) => String(value?._id ?? value);
const MANAGERS = new Set([ROLES.OWNER, ROLES.ADMIN]);

function view(comment, user, membership) {
  return {
    id: String(comment._id),
    body: comment.body,
    author: { id: idOf(comment.author), name: comment.authorName ?? 'Former member' },
    createdAt: comment.createdAt,
    canDelete: idOf(comment.author) === idOf(user._id) || MANAGERS.has(membership.role),
  };
}

export async function listComments(workspace, membership, user, draftId) {
  const pkg = await load(workspace, membership, draftId);
  const rows = await DraftComment.find({ workspace: workspace._id, draft: pkg._id })
    .sort({ _id: 1 })
    .limit(DRAFT_COMMENTS_PER_DRAFT_MAX)
    .lean();
  return { items: rows.map((row) => view(row, user, membership)) };
}

/**
 * Who hears about a new comment: the draft's writer, whoever sent it for review and reviewed
 * it, and everyone who commented before; only while they are members who may see the draft.
 */
async function participants(workspace, pkg) {
  const earlier = await DraftComment.distinct('author', {
    workspace: workspace._id,
    draft: pkg._id,
  });
  const ids = [pkg.createdBy, pkg.review?.requestedBy, pkg.review?.reviewedBy, ...earlier]
    .filter(Boolean)
    .map(idOf);
  const members = await Membership.find({
    workspace: workspace._id,
    user: { $in: [...new Set(ids)] },
  }).select('user role accountAccess workspace');
  const out = [];
  for (const member of members) {
    if (targetsAreVisible(await restrictedAccountIds(member), pkg.targetAccounts ?? [])) {
      out.push(member.user);
    }
  }
  return out;
}

export async function addComment(workspace, membership, user, draftId, { body }) {
  const pkg = await load(workspace, membership, draftId);
  const count = await DraftComment.countDocuments({ workspace: workspace._id, draft: pkg._id });
  if (count >= DRAFT_COMMENTS_PER_DRAFT_MAX) {
    throw conflict('This draft has too many comments. Delete some old ones first.', {
      reason: 'TOO_MANY_COMMENTS',
    });
  }
  const recipients = await participants(workspace, pkg);
  const comment = await DraftComment.create({
    workspace: workspace._id,
    draft: pkg._id,
    author: user._id,
    authorName: user.name,
    body,
  });
  await notify({
    workspace,
    recipients,
    type: NOTIFICATION_TYPES.COMMENT_ADDED,
    actor: user,
    draft: pkg._id,
    preview: captionPreview(pkg.caption),
    message: body,
  });
  return { comment: view(comment.toObject(), user, membership) };
}

export async function deleteComment(workspace, membership, user, draftId, commentId) {
  const pkg = await load(workspace, membership, draftId);
  const comment = await DraftComment.findOne({
    _id: commentId,
    workspace: workspace._id,
    draft: pkg._id,
  });
  if (!comment) throw notFound('Comment not found');
  if (!view(comment, user, membership).canDelete) {
    throw forbidden('Only the person who wrote it, an owner or an admin can delete a comment.');
  }
  await comment.deleteOne();
}
