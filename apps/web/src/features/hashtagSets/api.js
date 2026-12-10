import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

const key = (workspaceId) => ['workspace', workspaceId, 'hashtag-sets'];
const base = (workspaceId) => `/workspaces/${workspaceId}/hashtag-sets`;

/** The workspace's hashtag sets, most used first. */
export function useHashtagSets(workspaceId, { enabled = true } = {}) {
  return useQuery({
    queryKey: key(workspaceId),
    queryFn: () => api.get(base(workspaceId)),
    enabled: Boolean(workspaceId) && enabled,
    staleTime: 60_000,
  });
}

export function useHashtagSetActions(workspaceId) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: key(workspaceId) });
  return {
    create: useMutation({
      mutationFn: (body) => api.post(base(workspaceId), body),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id) => api.delete(`${base(workspaceId)}/${id}`),
      onSuccess: refresh,
    }),
    /** Counts a use; the list order follows it. Failures do not matter to the person. */
    markUsed: (id) =>
      api
        .post(`${base(workspaceId)}/${id}/use`)
        .then(refresh)
        .catch(() => {}),
  };
}
