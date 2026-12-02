import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { getComposerCapabilities } from '../services/capabilities.js';
import {
  clearComposerDefaults,
  getComposerDefaults,
  saveComposerDefaults,
} from '../services/composerApi.js';
import {
  clearLocalDefaults,
  isLocalStorageAvailable,
  readLocalDefaults,
  writeLocalDefaults,
} from '../services/localStore.js';

/**
 * "Remember my settings": the hashtags, hashtag placement and SEO keywords a new post starts
 * with. Private to the person, per workspace.
 *
 * Where they are kept is decided once per mount:
 *  - 'server'      team drafts are on: saved in the person's SocialHub account, so they follow
 *                  them to any browser (GET/PUT/DELETE /composer-defaults).
 *  - 'device'      otherwise: saved in this browser only, and the screen says so.
 *  - 'unavailable' device mode in a browser that blocks storage.
 *
 * `defaults` is null while loading, when none are saved, or when they could not be read; a
 * failed read never shows as "no defaults saved" (`status` is 'error' then).
 */
export const DEFAULTS_STORAGE = Object.freeze({
  SERVER: 'server',
  DEVICE: 'device',
  UNAVAILABLE: 'unavailable',
});

export const composerDefaultsQueryKey = (workspaceId) => [
  'workspace',
  workspaceId,
  'composer',
  'defaults',
];

const WRITE_FAILURES = Object.freeze({
  unavailable:
    "This browser doesn't let SocialHub store data, so your defaults can't be saved here.",
  quota: "This browser's storage is full, so your defaults couldn't be saved.",
  error: "Your defaults couldn't be saved in this browser.",
});

const hasAny = (d) => Boolean(d && (d.hashtags?.length || d.keywords?.length));

export function useComposerDefaults({ workspaceId, userId }) {
  const [mode] = useState(() => {
    if (getComposerCapabilities().serverDrafts) return DEFAULTS_STORAGE.SERVER;
    return isLocalStorageAvailable() ? DEFAULTS_STORAGE.DEVICE : DEFAULTS_STORAGE.UNAVAILABLE;
  });
  const server = mode === DEFAULTS_STORAGE.SERVER;
  const queryClient = useQueryClient();
  const key = composerDefaultsQueryKey(workspaceId);
  const scoped = Boolean(workspaceId && userId);
  const [deviceDefaults, setDeviceDefaults] = useState(() =>
    !server && scoped ? readLocalDefaults(userId, workspaceId) : null,
  );

  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getComposerDefaults(workspaceId, { signal }),
    enabled: server && scoped,
    staleTime: 5 * 60_000,
  });

  const saveMutation = useMutation({
    mutationFn: (values) => saveComposerDefaults(workspaceId, values),
    onSuccess: (data) => queryClient.setQueryData(key, data),
  });
  const clearMutation = useMutation({
    mutationFn: () => clearComposerDefaults(workspaceId),
    onSuccess: () => queryClient.setQueryData(key, { defaults: null, updatedAt: null }),
  });

  /** Saves `{ hashtags, hashtagPlacement, keywords }`. Resolves when it really is saved. */
  async function save(values) {
    const clean = {
      hashtags: [...(values.hashtags ?? [])],
      hashtagPlacement: values.hashtagPlacement,
      keywords: [...(values.keywords ?? [])],
    };
    if (server) {
      await saveMutation.mutateAsync(clean);
      return;
    }
    if (mode === DEFAULTS_STORAGE.UNAVAILABLE) throw new Error(WRITE_FAILURES.unavailable);
    const result = writeLocalDefaults(userId, workspaceId, clean);
    if (!result.ok) throw new Error(WRITE_FAILURES[result.reason] ?? WRITE_FAILURES.error);
    setDeviceDefaults(clean);
  }

  async function clear() {
    if (server) {
      await clearMutation.mutateAsync();
      return;
    }
    clearLocalDefaults(userId, workspaceId);
    setDeviceDefaults(null);
  }

  const raw = server ? (query.data?.defaults ?? null) : deviceDefaults;
  return {
    mode,
    status: server ? (query.isPending ? 'loading' : query.error ? 'error' : 'ready') : 'ready',
    /** The saved defaults, or null when there are none (or nothing worth putting in a post). */
    defaults: hasAny(raw) ? raw : null,
    saving: saveMutation.isPending || clearMutation.isPending,
    save,
    clear,
  };
}
