import {
  ACTIVITY_ACTIONS,
  AI_CONFLICT_REASONS,
  AI_PICTURE_DESIGN_LIMITS,
  AI_PICTURE_DESIGN_TYPES,
  AI_PICTURE_MAKERS,
  AI_PICTURE_QUALITIES,
  AI_PROVIDERS,
  MEDIA_KINDS,
  MEDIA_STATUS,
} from '@socialhub/shared';
import mongoose from 'mongoose';
import { runInTransaction } from '../../db/mongoose.js';
import { AppError, validationError } from '../../lib/errors.js';
import { AIProviderConfig, MediaAsset } from '../../models/index.js';
import { getStorage } from '../../storage/index.js';
import { recordActivity } from '../activity/activity.service.js';
import { mediaView } from '../media/media.service.js';

/**
 * Brand kit › Picture designs (docs/AI_PROVIDERS.md, "ChatGPT pictures and picture designs"):
 * who makes the workspace's AI pictures, how carefully, and up to four pictures from the media
 * library whose design new pictures follow.
 *
 * Only OpenAI takes reference pictures in SocialHub: with ChatGPT pictures chosen, the design
 * pictures are sent to OpenAI with every picture someone creates (the person can switch that off
 * for one picture). The server's own image service (free Cloudflare FLUX, or Gemini) still uses
 * only the signature style written in the brand kit. Design pictures are kept in the library, so
 * the clean-up never removes them, and they cannot be deleted while they are designs.
 */

const L = AI_PICTURE_DESIGN_LIMITS;
const DEFAULT_QUALITY = 'medium';

/** The workspace's saved choice as plain values: the server's own service when none was saved. */
export function pictureDesignsOf(workspace) {
  const saved = workspace?.pictureDesigns ?? {};
  return {
    maker: Object.values(AI_PICTURE_MAKERS).includes(saved.maker)
      ? saved.maker
      : AI_PICTURE_MAKERS.SERVER,
    quality: AI_PICTURE_QUALITIES.includes(saved.quality) ? saved.quality : DEFAULT_QUALITY,
    designs: (Array.isArray(saved.designs) ? saved.designs : [])
      .map(String)
      .slice(0, L.DESIGNS_MAX),
    note: String(saved.note ?? '').trim(),
  };
}

/** Whether the workspace has an OpenAI key that is switched on (ChatGPT pictures can be made). */
export async function openaiPicturesReady(workspace) {
  return Boolean(
    await AIProviderConfig.exists({
      workspace: workspace._id,
      provider: AI_PROVIDERS.OPENAI,
      enabled: { $ne: false },
    }),
  );
}

/** The design pictures that are still ready pictures in the library, in the saved order. */
async function designAssets(workspace, ids) {
  if (ids.length === 0) return [];
  const assets = await MediaAsset.find({
    workspace: workspace._id,
    _id: { $in: ids },
    kind: MEDIA_KINDS.IMAGE,
    status: MEDIA_STATUS.READY,
  });
  const byId = new Map(assets.map((asset) => [String(asset._id), asset]));
  return ids.map((id) => byId.get(String(id))).filter(Boolean);
}

/**
 * GET /ai/picture-designs: the saved choice, the design pictures (with links to show them), and
 * whether ChatGPT pictures can be chosen (an OpenAI key that is switched on).
 */
export async function getPictureDesigns(workspace) {
  const saved = pictureDesignsOf(workspace);
  const [assets, openaiReady] = await Promise.all([
    designAssets(workspace, saved.designs),
    openaiPicturesReady(workspace),
  ]);
  return {
    pictureDesigns: {
      maker: saved.maker,
      quality: saved.quality,
      note: saved.note,
      designs: assets.map((asset) => mediaView(asset)),
      openaiReady,
    },
  };
}

/** Why a library file cannot be a design picture, or null. */
function designProblem(asset) {
  if (!asset) return 'One of these pictures is no longer in your media library.';
  if (asset.kind !== MEDIA_KINDS.IMAGE || !AI_PICTURE_DESIGN_TYPES.includes(asset.mimeType)) {
    return 'Use JPEG or PNG pictures as designs.';
  }
  if (asset.status !== MEDIA_STATUS.READY) {
    return 'One of these pictures is still being checked. Try again in a moment.';
  }
  if (asset.sizeBytes > L.DESIGN_MAX_BYTES) {
    return `Use pictures under ${Math.round(L.DESIGN_MAX_BYTES / (1024 * 1024))} MB as designs.`;
  }
  return null;
}

/**
 * PUT /ai/picture-designs (owners and admins): saves who makes the AI pictures, the quality, the
 * note and the design pictures. Choosing ChatGPT pictures needs an OpenAI key that is switched
 * on. New design pictures are kept in the library. Recorded as a workspace change.
 */
export async function updatePictureDesigns(workspace, actor, input, context) {
  if (input.maker === AI_PICTURE_MAKERS.OPENAI && !(await openaiPicturesReady(workspace))) {
    throw new AppError(
      409,
      'CONFLICT',
      'ChatGPT pictures need your OpenAI key. An owner or admin adds it, and switches it on, in Settings › AI providers.',
      { reason: AI_CONFLICT_REASONS.NO_IMAGE_PROVIDER },
    );
  }
  const ids = input.designs.map((id) => new mongoose.Types.ObjectId(id));
  const assets = await MediaAsset.find({ workspace: workspace._id, _id: { $in: ids } });
  const byId = new Map(assets.map((asset) => [String(asset._id), asset]));
  for (const id of input.designs) {
    const problem = designProblem(byId.get(id));
    if (problem) throw validationError({ fields: { designs: problem } });
  }

  const before = pictureDesignsOf(workspace);
  const after = {
    maker: input.maker,
    quality: input.quality,
    designs: [...input.designs],
    note: input.note,
  };
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    workspace.pictureDesigns = { ...after, designs: ids };
    await runInTransaction(async (session) => {
      // Kept in the media library, so the clean-up never removes a design picture.
      await MediaAsset.updateMany(
        { workspace: workspace._id, _id: { $in: ids }, savedAt: null },
        { $set: { savedAt: new Date(), savedBy: actor._id } },
        { session },
      );
      await workspace.save({ session });
      await recordActivity({
        workspace,
        actor,
        action: ACTIVITY_ACTIONS.WORKSPACE_UPDATED,
        target: { type: 'workspace', id: workspace._id, label: workspace.name },
        metadata: { before: { pictureDesigns: before }, after: { pictureDesigns: after } },
        context,
        session,
      });
    });
  }
  return getPictureDesigns(workspace);
}

/**
 * The design pictures' bytes, for a ChatGPT picture: `[{ bytes, mimeType }]`. A picture that is
 * gone, too large or cannot be read from storage is left out (the picture is still made).
 */
export async function designReferences(workspace) {
  const storage = getStorage();
  if (!storage) return [];
  const assets = await designAssets(workspace, pictureDesignsOf(workspace).designs);
  const references = [];
  for (const asset of assets) {
    if (designProblem(asset) || asset.storageDriver !== storage.name) continue;
    const bytes = await storage.read(asset.storageKey, 0, asset.sizeBytes);
    if (bytes.length > 0) references.push({ bytes, mimeType: asset.mimeType });
  }
  return references;
}

/** True when the workspace chose ChatGPT pictures (OpenAI) on the Brand kit page. */
export const choosesOpenAiPictures = (workspace) =>
  pictureDesignsOf(workspace).maker === AI_PICTURE_MAKERS.OPENAI;
