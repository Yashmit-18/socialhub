import { MEDIA_KINDS, MEDIA_MIME_TYPES, mediaMaxBytes } from '@socialhub/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';
import {
  completeMediaUpload,
  createMediaUpload,
  getMedia,
  uploadFileToStorage,
} from '../composer/services/composerApi.js';

/**
 * The media library: every picture and video of the workspace the member may see. A file no
 * draft uses is removed by the server 24 hours after it was made, unless someone keeps it.
 */
export const mediaKeys = {
  all: (workspaceId) => ['workspace', workspaceId, 'media-library'],
  list: (workspaceId, filters) => ['workspace', workspaceId, 'media-library', filters],
};

const base = (workspaceId) => `/workspaces/${workspaceId}/media`;

/** `filters`: { kind?, source?, saved?, q? }. Pages of 30, newest first. */
export function useMediaLibrary(workspaceId, filters = {}, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: mediaKeys.list(workspaceId, filters),
    queryFn: ({ pageParam }) =>
      api.get(base(workspaceId), {
        query: {
          ...(filters.kind ? { kind: filters.kind } : {}),
          ...(filters.source ? { source: filters.source } : {}),
          ...(filters.saved !== undefined ? { saved: String(filters.saved) } : {}),
          ...(filters.q?.trim() ? { q: filters.q.trim() } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
      }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: Boolean(workspaceId) && enabled,
  });
}

function useRefreshLibrary(workspaceId) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: mediaKeys.all(workspaceId) });
}

/** `mutate({ id, saved })`: keep a file in the library, or let the clean-up remove it. */
export function useKeepMedia(workspaceId) {
  const refresh = useRefreshLibrary(workspaceId);
  return useMutation({
    mutationFn: ({ id, saved }) => api.put(`${base(workspaceId)}/${id}/saved`, { saved }),
    onSuccess: refresh,
  });
}

/** `mutate(id)`: deletes a file no draft or post uses. */
export function useDeleteMedia(workspaceId) {
  const refresh = useRefreshLibrary(workspaceId);
  return useMutation({
    mutationFn: (id) => api.delete(`${base(workspaceId)}/${id}`),
    onSuccess: refresh,
  });
}

/** The reason a file cannot go into the library, or null. */
export function fileProblem(file) {
  const kind = file.type.startsWith('video/') ? MEDIA_KINDS.VIDEO : MEDIA_KINDS.IMAGE;
  if (!MEDIA_MIME_TYPES[kind].includes(file.type)) {
    return `${file.name}: only JPEG, PNG or GIF pictures and MP4 or MOV videos can be added.`;
  }
  if (file.size > mediaMaxBytes(kind)) {
    return `${file.name}: ${kind === MEDIA_KINDS.VIDEO ? 'videos' : 'pictures'} can be at most ${Math.round(
      mediaMaxBytes(kind) / 1e6,
    )} MB.`;
  }
  return null;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Uploads one file like the composer does, waits until the server has checked it, and keeps
 * it in the library. Resolves with the file as the API describes it.
 */
export async function uploadToLibrary(workspaceId, file, { onProgress } = {}) {
  const kind = file.type.startsWith('video/') ? MEDIA_KINDS.VIDEO : MEDIA_KINDS.IMAGE;
  const { media, upload } = await createMediaUpload(workspaceId, {
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    kind,
  });
  await uploadFileToStorage(upload, file, { onProgress });
  let { media: current } = await completeMediaUpload(workspaceId, media.id);
  for (let i = 0; current.status === 'PROCESSING' && i < 60; i += 1) {
    await pause(1000);
    ({ media: current } = await getMedia(workspaceId, media.id));
  }
  if (current.status !== 'READY') {
    throw new Error(current.failureReason || `${file.name} could not be checked.`);
  }
  const { media: kept } = await api.put(`${base(workspaceId)}/${current.id}/saved`, {
    saved: true,
  });
  return kept;
}

/** "1.2 MB" */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/** "in 5 hours" / "in 40 minutes" until `date`. */
export function timeUntil(date, now = Date.now()) {
  const ms = new Date(date).getTime() - now;
  if (ms <= 0) return 'soon';
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}
