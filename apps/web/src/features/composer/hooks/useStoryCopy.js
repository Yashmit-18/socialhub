import { useCallback, useEffect, useMemo, useRef } from 'react';
import { toContentPackageInput } from '../model/serialize.js';
import { createDraft, deleteDraft } from '../services/composerApi.js';

/**
 * "Also share it as a story" (Publish dialog): the server publishes drafts, so the story is a
 * copy of the composer content with `story: true`, a draft of its own with its own job, next to
 * the post (as useVideoPosts does for one post per video).
 *
 * The copy is a working file, not a draft anyone asked for:
 *  - It is made when the story's job is about to be created, and kept until it is: a retry
 *    reuses it, so the dialog sends the same request (same idempotency key) and the server
 *    answers with the job it may already have made instead of making a second one.
 *  - Once the story's job exists the copy is deleted (the job keeps its own copy of the content).
 *  - A copy for content that changed, or that is left behind, is deleted (best effort).
 *
 *  - prepare(): the id of the story's draft copy, made now if needed.
 *  - markSent(): the story's job exists; its copy is deleted.
 */
export function useStoryCopy({ workspaceId, state, availableAccountIds = null }) {
  /** { key, id } of the current copy, until its job exists. */
  const copy = useRef(null);

  const story = useMemo(() => {
    const { input } = toContentPackageInput(state, { availableAccountIds });
    const one = { ...input, story: true, facebookReel: false };
    return { key: JSON.stringify(one), input: one };
  }, [state, availableAccountIds]);

  const discard = useCallback(() => {
    const current = copy.current;
    copy.current = null;
    if (current) deleteDraft(workspaceId, current.id).catch(() => {});
  }, [workspaceId]);

  // Leaving the composer: a copy whose story was never created is not needed.
  useEffect(() => () => discard(), [discard]);

  const prepare = useCallback(async () => {
    // A copy made for earlier content (a caption changed, the file replaced) is not needed.
    if (copy.current && copy.current.key !== story.key) discard();
    if (!copy.current) {
      const response = await createDraft(workspaceId, story.input);
      const id = response?.contentPackage?.id;
      if (!id) {
        throw new Error('SocialHub did not return the draft for the story. Try again.');
      }
      copy.current = { key: story.key, id };
    }
    return copy.current.id;
  }, [discard, story, workspaceId]);

  return { prepare, markSent: discard };
}
