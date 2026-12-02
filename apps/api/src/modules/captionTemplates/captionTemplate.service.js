import mongoose from 'mongoose';
import {
  ACTIVITY_ACTIONS,
  CAPTION_TEMPLATE_LIMITS,
  PERMISSIONS,
  hasPermission,
} from '@socialhub/shared';
import { conflict, forbidden, isDuplicateKeyError, notFound } from '../../lib/errors.js';
import { CaptionTemplate } from '../../models/index.js';
import { recordActivity } from '../activity/activity.service.js';

/**
 * Saved captions: reusable caption text (and hashtags) shared by everyone who composes posts
 * in a workspace. Anyone who can create posts can save one and use any of them; only the
 * person who saved one, or an admin, can change or delete it.
 */

function view(doc, actor, membership) {
  const mine = String(doc.createdBy?._id ?? doc.createdBy) === String(actor._id);
  return {
    id: String(doc._id),
    name: doc.name,
    caption: doc.caption,
    hashtags: [...(doc.hashtags ?? [])],
    createdBy: doc.createdBy?.name
      ? { id: String(doc.createdBy._id), name: doc.createdBy.name }
      : null,
    useCount: doc.useCount ?? 0,
    lastUsedAt: doc.lastUsedAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    canEdit: mine || hasPermission(membership.role, PERMISSIONS.MEMBERS_MANAGE),
  };
}

const duplicateName = (name) =>
  conflict(`A saved caption called “${name}” already exists. Choose a different name.`, {
    fields: { name: 'A saved caption with this name already exists' },
  });

async function load(workspace, templateId) {
  const doc = mongoose.isValidObjectId(templateId)
    ? await CaptionTemplate.findOne({ _id: templateId, workspace: workspace._id })
    : null;
  if (!doc) throw notFound('Saved caption not found');
  return doc;
}

function assertCanEdit(doc, actor, membership) {
  const mine = String(doc.createdBy) === String(actor._id);
  if (!mine && !hasPermission(membership.role, PERMISSIONS.MEMBERS_MANAGE)) {
    throw forbidden('Only the person who saved this caption, or an admin, can change it.');
  }
}

/** Most used first, then newest. */
export async function listTemplates(workspace, membership, actor) {
  const docs = await CaptionTemplate.find({ workspace: workspace._id })
    .sort({ useCount: -1, updatedAt: -1, _id: -1 })
    .limit(CAPTION_TEMPLATE_LIMITS.MAX)
    .populate('createdBy', 'name')
    .lean();
  return { items: docs.map((doc) => view(doc, actor, membership)) };
}

export async function createTemplate(workspace, membership, actor, input, context) {
  const count = await CaptionTemplate.countDocuments({ workspace: workspace._id });
  if (count >= CAPTION_TEMPLATE_LIMITS.MAX) {
    throw conflict(
      `This workspace already has ${CAPTION_TEMPLATE_LIMITS.MAX} saved captions. Delete one you no longer use first.`,
      { reason: 'LIMIT_REACHED' },
    );
  }
  let doc;
  try {
    doc = await CaptionTemplate.create({
      workspace: workspace._id,
      name: input.name,
      nameKey: input.name.toLowerCase(),
      caption: input.caption,
      hashtags: input.hashtags ?? [],
      createdBy: actor._id,
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw duplicateName(input.name);
    throw err;
  }
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CAPTION_TEMPLATE_CREATED,
    target: { type: 'caption_template', id: doc._id, label: doc.name },
    context,
  });
  await doc.populate('createdBy', 'name');
  return { template: view(doc, actor, membership) };
}

export async function updateTemplate(workspace, membership, actor, templateId, input, context) {
  const doc = await load(workspace, templateId);
  assertCanEdit(doc, actor, membership);
  if (input.name !== undefined) {
    doc.name = input.name;
    doc.nameKey = input.name.toLowerCase();
  }
  if (input.caption !== undefined) doc.caption = input.caption;
  if (input.hashtags !== undefined) doc.hashtags = input.hashtags;
  try {
    await doc.save();
  } catch (err) {
    if (isDuplicateKeyError(err)) throw duplicateName(input.name);
    throw err;
  }
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CAPTION_TEMPLATE_UPDATED,
    target: { type: 'caption_template', id: doc._id, label: doc.name },
    context,
  });
  await doc.populate('createdBy', 'name');
  return { template: view(doc, actor, membership) };
}

/** Counts a use (the composer put it into a post). Not logged: it is not a change. */
export async function markUsed(workspace, templateId, { now = new Date() } = {}) {
  const doc = mongoose.isValidObjectId(templateId)
    ? await CaptionTemplate.findOneAndUpdate(
        { _id: templateId, workspace: workspace._id },
        { $inc: { useCount: 1 }, $set: { lastUsedAt: now } },
        { returnDocument: 'after', timestamps: false },
      ).lean()
    : null;
  if (!doc) throw notFound('Saved caption not found');
  return { useCount: doc.useCount, lastUsedAt: doc.lastUsedAt };
}

export async function deleteTemplate(workspace, membership, actor, templateId, context) {
  const doc = await load(workspace, templateId);
  assertCanEdit(doc, actor, membership);
  await CaptionTemplate.deleteOne({ _id: doc._id });
  await recordActivity({
    workspace,
    actor,
    action: ACTIVITY_ACTIONS.CAPTION_TEMPLATE_DELETED,
    target: { type: 'caption_template', id: doc._id, label: doc.name },
    context,
  });
}
