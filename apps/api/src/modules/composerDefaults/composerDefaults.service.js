import { ComposerDefaults } from '../../models/ComposerDefaults.js';

/**
 * "Remember my settings" for new posts (GET/PUT/DELETE /composer-defaults). Every call reads
 * or writes only the caller's own record in this workspace: there is no way to name another
 * person, so nobody can see or change someone else's defaults.
 */
const view = (doc) => ({
  defaults: doc
    ? {
        hashtags: doc.hashtags ?? [],
        hashtagPlacement: doc.hashtagPlacement,
        keywords: doc.keywords ?? [],
      }
    : null,
  updatedAt: doc?.updatedAt ?? null,
});

const own = (workspace, user) => ({ workspace: workspace._id, user: user._id });

export async function getDefaults(workspace, user) {
  return view(await ComposerDefaults.findOne(own(workspace, user)).lean());
}

/** Saves the defaults (already validated by composerDefaultsSchema). */
export async function saveDefaults(workspace, user, { hashtags, hashtagPlacement, keywords }) {
  const doc = await ComposerDefaults.findOneAndUpdate(
    own(workspace, user),
    { $set: { hashtags, hashtagPlacement, keywords } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean();
  return view(doc);
}

export async function clearDefaults(workspace, user) {
  await ComposerDefaults.deleteOne(own(workspace, user));
}
