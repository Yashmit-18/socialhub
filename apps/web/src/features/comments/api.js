import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

const base = (workspaceId, draftId) =>
  `/workspaces/${workspaceId}/content-packages/${draftId}/comments`;

export const commentKeys = {
  list: (workspaceId, draftId) => ['draft-comments', workspaceId, draftId],
};

/** A draft's comments, oldest first; checked every 30 seconds while the draft is open. */
export function useDraftComments(workspaceId, draftId) {
  return useQuery({
    queryKey: commentKeys.list(workspaceId, draftId),
    queryFn: () => api.get(base(workspaceId, draftId)),
    enabled: Boolean(workspaceId && draftId),
    refetchInterval: 30_000,
  });
}

export function useCommentActions(workspaceId, draftId) {
  const queryClient = useQueryClient();
  const key = commentKeys.list(workspaceId, draftId);
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: (body) => api.post(base(workspaceId, draftId), { body }),
    onSuccess: ({ comment }) => {
      queryClient.setQueryData(key, (old) =>
        old ? { ...old, items: [...old.items, comment] } : { items: [comment] },
      );
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (commentId) => api.delete(`${base(workspaceId, draftId)}/${commentId}`),
    onSuccess: (_res, commentId) => {
      queryClient.setQueryData(key, (old) =>
        old ? { ...old, items: old.items.filter((c) => c.id !== commentId) } : old,
      );
      refresh();
    },
  });
  return { add, remove };
}
