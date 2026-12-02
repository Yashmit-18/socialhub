import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getComposerCapabilities } from '../services/capabilities.js';
import {
  createCaptionTemplate,
  deleteCaptionTemplate,
  listCaptionTemplates,
  markCaptionTemplateUsed,
} from '../services/composerApi.js';

/**
 * Saved captions shared by the workspace (GET/POST/DELETE /caption-templates). Kept with team
 * drafts: while team drafts are off (`available` false) nothing is requested and the composer
 * does not offer them.
 */
export const captionTemplatesKey = (workspaceId) => [
  'workspace',
  workspaceId,
  'composer',
  'caption-templates',
];

export function useCaptionTemplates(workspaceId, { enabled = true } = {}) {
  const available = getComposerCapabilities().serverDrafts;
  const queryClient = useQueryClient();
  const key = captionTemplatesKey(workspaceId);
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => listCaptionTemplates(workspaceId, { signal }),
    enabled: available && enabled && Boolean(workspaceId),
    staleTime: 60_000,
  });
  const create = useMutation({
    mutationFn: (input) => createCaptionTemplate(workspaceId, input),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (templateId) => deleteCaptionTemplate(workspaceId, templateId),
    onSuccess: refresh,
  });
  // Counting a use is a nicety for the order of the list: a failure is not shown.
  const markUsed = useMutation({
    mutationFn: (templateId) => markCaptionTemplateUsed(workspaceId, templateId),
    onSettled: refresh,
  });

  return {
    available,
    templates: list.data?.items ?? [],
    status: list.isPending ? 'loading' : list.error ? 'error' : 'ready',
    error: list.error,
    refetch: list.refetch,
    create: create.mutateAsync,
    creating: create.isPending,
    remove: remove.mutateAsync,
    removingId: remove.isPending ? remove.variables : null,
    markUsed: (templateId) => markUsed.mutate(templateId),
  };
}
