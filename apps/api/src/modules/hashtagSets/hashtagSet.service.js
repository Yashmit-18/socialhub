import mongoose from 'mongoose';
import { HASHTAG_SET_LIMITS, PERMISSIONS, hasPermission } from '@socialhub/shared';
import { conflict, forbidden, isDuplicateKeyError, notFound } from '../../lib/errors.js';
import { HashtagSet } from '../../models/index.js';

/**
 * Hashtag sets: named groups of hashtags shared by everyone who composes posts in a workspace.
 * Anyone who can create posts can save one and use any of them; only the person who saved one,
 * or an admin, can change or delete it.
 */

function view(doc, actor, membership) {
  const mine = String(doc.createdBy?._id ?? doc.createdBy) === String(actor._id);
  return {
    id: String(doc._id),
    name: doc.name,
    hashtags: [...(doc.hashtags ?? [])],
    createdBy: doc.createdBy?.name
      ? { id: String(doc.createdBy._id), name: doc.createdBy.name }
      : null,
    useCount: doc.useCount ?? 0,
    lastUsedAt: doc.lastUsedAt ?? null,
    createdAt: doc.createdAt,
    canEdit: mine || hasPermission(membership.role, PERMISSIONS.MEMBERS_MANAGE),
  };
}

const duplicateName = (name) =>
  conflict(`A hashtag set called “${name}” already exists. Choose a different name.`, {
    fields: { name: 'A hashtag set with this name already exists' },
  });

async function load(workspace, setId) {
  const doc = mongoose.isValidObjectId(setId)
    ? await HashtagSet.findOne({ _id: setId, workspace: workspace._id })
    : null;
  if (!doc) throw notFound('Hashtag set not found');
  return doc;
}

function assertCanEdit(doc, actor, membership) {
  const mine = String(doc.createdBy) === String(actor._id);
  if (!mine && !hasPermission(membership.role, PERMISSIONS.MEMBERS_MANAGE)) {
    throw forbidden('Only the person who saved this set, or an admin, can change it.');
  }
}

/** Most used first, then newest. */
export async function listSets(workspace, membership, actor) {
  const docs = await HashtagSet.find({ workspace: workspace._id })
    .sort({ useCount: -1, updatedAt: -1, _id: -1 })
    .limit(HASHTAG_SET_LIMITS.MAX)
    .populate('createdBy', 'name')
    .lean();
  return { items: docs.map((doc) => view(doc, actor, membership)) };
}

export async function createSet(workspace, membership, actor, input) {
  const count = await HashtagSet.countDocuments({ workspace: workspace._id });
  if (count >= HASHTAG_SET_LIMITS.MAX) {
    throw conflict(
      `This workspace already has ${HASHTAG_SET_LIMITS.MAX} hashtag sets. Delete one you no longer use first.`,
      { reason: 'LIMIT_REACHED' },
    );
  }
  let doc;
  try {
    doc = await HashtagSet.create({
      workspace: workspace._id,
      name: input.name,
      nameKey: input.name.toLowerCase(),
      hashtags: input.hashtags,
      createdBy: actor._id,
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw duplicateName(input.name);
    throw err;
  }
  await doc.populate('createdBy', 'name');
  return { set: view(doc, actor, membership) };
}

export async function updateSet(workspace, membership, actor, setId, input) {
  const doc = await load(workspace, setId);
  assertCanEdit(doc, actor, membership);
  if (input.name !== undefined) {
    doc.name = input.name;
    doc.nameKey = input.name.toLowerCase();
  }
  if (input.hashtags !== undefined) doc.hashtags = input.hashtags;
  try {
    await doc.save();
  } catch (err) {
    if (isDuplicateKeyError(err)) throw duplicateName(input.name);
    throw err;
  }
  await doc.populate('createdBy', 'name');
  return { set: view(doc, actor, membership) };
}

/** Counts a use (it was added to a post), for the order of the list. */
export async function markUsed(workspace, setId, { now = new Date() } = {}) {
  const doc = mongoose.isValidObjectId(setId)
    ? await HashtagSet.findOneAndUpdate(
        { _id: setId, workspace: workspace._id },
        { $inc: { useCount: 1 }, $set: { lastUsedAt: now } },
        { returnDocument: 'after', timestamps: false },
      ).lean()
    : null;
  if (!doc) throw notFound('Hashtag set not found');
  return { useCount: doc.useCount };
}

export async function deleteSet(workspace, membership, actor, setId) {
  const doc = await load(workspace, setId);
  assertCanEdit(doc, actor, membership);
  await HashtagSet.deleteOne({ _id: doc._id });
}
