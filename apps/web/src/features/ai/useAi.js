/**
 * Data hooks for the AI providers card (Settings). Everything shown comes from these API
 * calls; nothing is assumed or changed locally before the server has answered.
 *
 * A provider API key travels one way only: useSaveAiKey sends it once, and no answer ever
 * contains it (the server returns its last four characters).
 */
import { AI_API_ERRORS } from '@socialhub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

/** A model list is read from the provider, through the API: one read is good for a while. */
const MODELS_STALE_MS = 5 * 60_000;

// Every key starts with aiKeys.all(id). useAiRefresh says what is read again after a change.
export const aiKeys = {
  all: (id) => ['workspace', id, 'ai'],
  status: (id) => ['workspace', id, 'ai', 'status'],
  providers: (id) => ['workspace', id, 'ai', 'providers'],
  /** `keyId` (when the key was saved) ties a list to the key it was read with. */
  models: (id, slug, keyId) =>
    keyId === undefined
      ? ['workspace', id, 'ai', 'models', slug]
      : ['workspace', id, 'ai', 'models', slug, keyId],
  usage: (id) => ['workspace', id, 'ai', 'usage', 'current'],
  pictureDesigns: (id) => ['workspace', id, 'ai', 'picture-designs'],
};

const base = (workspaceId) => `/workspaces/${workspaceId}/ai`;
const providerPath = (workspaceId, slug) => `${base(workspaceId)}/providers/${slug}`;

/**
 * The server's AI mode and, for a member who may use AI, which providers have a key (never a
 * key detail). Every member may read it, and it answers in every mode.
 */
export function useAiStatus(workspaceId) {
  return useQuery({
    queryKey: aiKeys.status(workspaceId),
    queryFn: () => api.get(`${base(workspaceId)}/status`),
  });
}

/** The three providers as an owner or admin sees them. Answers 503 while AI is switched off. */
export function useAiProviders(workspaceId, { enabled = true } = {}) {
  return useQuery({
    queryKey: aiKeys.providers(workspaceId),
    queryFn: () => api.get(`${base(workspaceId)}/providers`).then((data) => data.items),
    enabled,
  });
}

/**
 * `{ provider, simulated, items }`: the models the saved key can use. To answer, the API calls
 * the provider with that key, so this is read only on request: `enabled` is true only once a
 * person pressed "Choose model" in that provider's row. Opening the card, saving a key or
 * running a test never starts it, and nothing repeats it unprompted: no retry, no re-read when
 * the window gets the focus again. A list that was read is used for five minutes.
 */
export function useAiModels(workspaceId, slug, { enabled = true, keyId = null } = {}) {
  return useQuery({
    // One list per key: a list read with a replaced key is never shown for the new one.
    queryKey: aiKeys.models(workspaceId, slug, keyId),
    queryFn: () => api.get(`${providerPath(workspaceId, slug)}/models`),
    retry: false,
    staleTime: MODELS_STALE_MS,
    refetchOnWindowFocus: false,
    enabled,
  });
}

/**
 * Brand kit › Picture designs: `{ maker, quality, note, designs, openaiReady, serverService }`,
 * who makes the workspace's AI pictures and the pictures (library files) ChatGPT pictures follow.
 */
export function usePictureDesigns(workspaceId, { enabled = true } = {}) {
  return useQuery({
    queryKey: aiKeys.pictureDesigns(workspaceId),
    queryFn: () =>
      api.get(`${base(workspaceId)}/picture-designs`).then((data) => data.pictureDesigns),
    enabled,
  });
}

/**
 * `mutateAsync({ maker, quality, designs: [mediaId], note })` saves them (owners and admins).
 * The AI status is read again afterwards, so "Create image with AI" offers the new choice.
 */
export function useSavePictureDesigns(workspaceId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) =>
      api.put(`${base(workspaceId)}/picture-designs`, body).then((data) => data.pictureDesigns),
    onSuccess: (saved) => {
      queryClient.setQueryData(aiKeys.pictureDesigns(workspaceId), (current) => ({
        ...current,
        ...saved,
      }));
      return queryClient.invalidateQueries({ queryKey: aiKeys.status(workspaceId) });
    },
  });
}

/** This month's usage: `live` and `simulated` are separate blocks and are never added up. */
export function useAiUsage(workspaceId, { enabled = true } = {}) {
  return useQuery({
    queryKey: aiKeys.usage(workspaceId),
    queryFn: () => api.get(`${base(workspaceId)}/usage`),
    enabled,
  });
}

/**
 * True when the server refused a request because the card is out of date: AI was switched off
 * on the server, or the key was removed, replaced or made unreadable since the card loaded.
 */
const viewIsStale = (error) =>
  error?.code === AI_API_ERRORS.AI_DISABLED ||
  error?.code === AI_API_ERRORS.AI_PROVIDER_NOT_CONFIGURED ||
  error?.status === 409;

/**
 * What a change does afterwards.
 *
 * `refresh` reads SocialHub's own records again (status, providers, usage) and resolves when
 * they are in, so a dialog closes onto a card that is already up to date. It never touches a
 * model list: reading one makes the server call the provider, and only a person's request
 * does that.
 *
 * `refreshIfStale` does the same after a refusal that means the card is out of date, so the
 * card and the error message do not contradict each other.
 *
 * `forgetModels` drops the model list that was read with a key that has just been replaced or
 * removed, so it is never shown for another key. Call it after `refresh`: by then the row no
 * longer uses that list, so dropping it cannot start a new request.
 */
function useAiRefresh(workspaceId) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all(
      [aiKeys.status, aiKeys.providers, aiKeys.usage].map((key) =>
        queryClient.invalidateQueries({ queryKey: key(workspaceId) }),
      ),
    );
  const refreshIfStale = (error) => {
    if (viewIsStale(error)) refresh();
  };
  const forgetModels = (slug) =>
    // Only lists no row shows any more: removing one that a row still shows would make that
    // row read it again at once, asking the provider without anyone having asked.
    queryClient.removeQueries({ queryKey: aiKeys.models(workspaceId, slug), type: 'inactive' });
  return { refresh, refreshIfStale, forgetModels };
}

/**
 * `mutate({ slug, apiKey, password, acknowledgeDataSharing })` saves or replaces the key of a
 * provider. The answer is `{ provider }` and holds no key. No provider is contacted.
 */
export function useSaveAiKey(workspaceId) {
  const { refresh, refreshIfStale, forgetModels } = useAiRefresh(workspaceId);
  return useMutation({
    mutationFn: ({ slug, apiKey, password, acknowledgeDataSharing }) =>
      api.put(providerPath(workspaceId, slug), { apiKey, password, acknowledgeDataSharing }),
    onSuccess: async (_data, { slug }) => {
      await refresh();
      forgetModels(slug);
    },
    onError: refreshIfStale,
    // The request holds the key and the password. Nothing keeps it once the dialog is gone.
    gcTime: 0,
  });
}

/**
 * `mutate({ slug, defaultModel?, enabled? })`. Only the fields given are sent; `defaultModel:
 * null` clears the default model. No provider is asked: a model the key cannot use shows at
 * the next connection test.
 */
export function useUpdateAiProvider(workspaceId) {
  const { refresh, refreshIfStale } = useAiRefresh(workspaceId);
  return useMutation({
    mutationFn: ({ slug, defaultModel, enabled }) =>
      api.patch(providerPath(workspaceId, slug), {
        ...(defaultModel !== undefined ? { defaultModel } : {}),
        ...(enabled !== undefined ? { enabled } : {}),
      }),
    onSuccess: refresh,
    onError: refreshIfStale,
  });
}

/** `mutate({ slug, password })` deletes the saved key. Works while AI is switched off too. */
export function useRemoveAiKey(workspaceId) {
  const { refresh, refreshIfStale, forgetModels } = useAiRefresh(workspaceId);
  return useMutation({
    mutationFn: ({ slug, password }) => api.delete(providerPath(workspaceId, slug), { password }),
    onSuccess: async (_data, { slug }) => {
      await refresh();
      forgetModels(slug);
    },
    onError: refreshIfStale,
    // The request holds the password. Nothing keeps it once the dialog is gone.
    gcTime: 0,
  });
}

/**
 * `mutate({ slug, model? })` runs a connection test, on the default model unless `model` is
 * given. A test the provider failed is still a 200 (`{ test: { ok: false, … }, provider }`):
 * it changed the key's status and last test too, so the card is refreshed either way.
 */
export function useTestAiProvider(workspaceId) {
  const { refresh, refreshIfStale } = useAiRefresh(workspaceId);
  return useMutation({
    mutationFn: ({ slug, model }) =>
      api.post(`${providerPath(workspaceId, slug)}/test`, model ? { model } : {}),
    onSuccess: refresh,
    onError: refreshIfStale,
  });
}
