import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

export const setupKeys = { checklist: (id) => ['workspace', id, 'setup'] };

/** GET /setup: the checklist (owners and admins). */
export function useSetupChecklist(workspaceId, { enabled = true } = {}) {
  return useQuery({
    queryKey: setupKeys.checklist(workspaceId),
    queryFn: () => api.get(`/workspaces/${workspaceId}/setup`),
    enabled,
  });
}
