/**
 * Approval (review) of drafts: the review queue and the actions on one draft. The API decides
 * who may do what; these hooks only call it and refresh what depends on the answer.
 */
import { REVIEW_STATES } from '@socialhub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api.js';

const drafts = (workspaceId) => `/workspaces/${workspaceId}/content-packages`;

export const reviewKeys = {
  all: (workspaceId) => ['workspace', workspaceId, 'review'],
  queue: (workspaceId, state) => ['workspace', workspaceId, 'review', 'queue', state],
};

/** Drafts in one review state (newest first): `{ items, nextCursor }`. */
export function useReviewQueue(
  workspaceId,
  state = REVIEW_STATES.PENDING,
  { enabled = true } = {},
) {
  return useQuery({
    queryKey: reviewKeys.queue(workspaceId, state),
    queryFn: () => api.get(drafts(workspaceId), { query: { review: state, limit: 20 } }),
    refetchInterval: 60_000,
    enabled,
  });
}

/**
 * The three review actions. Each resolves to the draft as the server now has it
 * (`contentPackage`), and refreshes the review queues.
 */
export function useReviewActions(workspaceId) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: reviewKeys.all(workspaceId) });
  const options = { onSuccess: refresh };
  return {
    /** `mutateAsync({ draftId, note })` */
    request: useMutation({
      mutationFn: ({ draftId, note }) =>
        api.post(`${drafts(workspaceId)}/${draftId}/review`, { note: note ?? '' }),
      ...options,
    }),
    /** `mutateAsync({ draftId, decision: 'APPROVE' | 'REQUEST_CHANGES', comment, version })` */
    decide: useMutation({
      mutationFn: ({ draftId, decision, comment, version }) =>
        api.post(`${drafts(workspaceId)}/${draftId}/review/decision`, {
          decision,
          comment: comment ?? '',
          version,
        }),
      ...options,
    }),
    /** `mutateAsync({ draftId })` */
    withdraw: useMutation({
      mutationFn: ({ draftId }) => api.delete(`${drafts(workspaceId)}/${draftId}/review`),
      ...options,
    }),
  };
}

/** Words for a review state, for badges and banners. */
export const REVIEW_LABELS = Object.freeze({
  [REVIEW_STATES.PENDING]: 'Waiting for review',
  [REVIEW_STATES.CHANGES_REQUESTED]: 'Changes asked for',
  [REVIEW_STATES.APPROVED]: 'Approved',
});

export const REVIEW_TONES = Object.freeze({
  [REVIEW_STATES.PENDING]: 'warning',
  [REVIEW_STATES.CHANGES_REQUESTED]: 'danger',
  [REVIEW_STATES.APPROVED]: 'success',
});

/**
 * The open draft's review as the composer shows it: the answer of the last review action, as
 * long as the draft was not saved again since (a newer version carries its own review), else
 * the saved draft's. Returns `[review, update(contentPackage)]`.
 */
export function useDraftReview(draft) {
  const [latest, setLatest] = useState(null);
  const current =
    latest && draft && latest.id === draft.id && (latest.version ?? 0) >= (draft.version ?? 0);
  const review = current ? latest.review : (draft?.review ?? null);
  const update = (contentPackage) =>
    setLatest({
      id: contentPackage.id,
      version: contentPackage.version,
      review: contentPackage.review ?? null,
    });
  return [review, update];
}
