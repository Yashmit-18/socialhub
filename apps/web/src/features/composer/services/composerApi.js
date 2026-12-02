import { api, ApiError, resolveApiLink } from '../../../lib/api.js';
import { requireCapability } from './capabilities.js';

/**
 * HTTP client for the composer's backend contract (docs/COMPOSER_API_CONTRACT.md).
 *
 * NONE of these endpoints exist in the API yet. Every function first checks its capability
 * flag (services/capabilities.js) and rejects with `CapabilityUnavailableError` without
 * making a request while the flag is off (all functions are async, so it is always a
 * rejected promise, never a synchronous throw). The composer never fabricates a response: every value a
 * function resolves with came from the server.
 *
 * All SocialHub calls go through `lib/api.js` (bearer token in memory, transparent refresh,
 * uniform ApiError). Only the storage PUT in `uploadFileToStorage` bypasses it, because it
 * goes to a pre-signed object-storage URL and must not carry SocialHub credentials.
 */

const ws = (workspaceId) => `/workspaces/${encodeURIComponent(workspaceId)}`;
const id = (value) => encodeURIComponent(value);

/* ---------------------------------------------------------------- §3 media */

/**
 * Step 1: ask the API for an upload slot.
 * POST /workspaces/:id/media/uploads  { fileName, mimeType, sizeBytes, kind }
 * → 201 { media: { id, status: 'PENDING_UPLOAD' }, upload: { url, method, headers, expiresAt } }
 */
export async function createMediaUpload(
  workspaceId,
  { fileName, mimeType, sizeBytes, kind },
  options,
) {
  requireCapability('mediaUpload');
  return api.post(
    `${ws(workspaceId)}/media/uploads`,
    { fileName, mimeType, sizeBytes, kind },
    options,
  );
}

/**
 * Turns a refused upload into a useful error: the storage's own message and request id when
 * it sent one (SocialHub's local storage does), otherwise a plain description of the status.
 */
function uploadRefused(xhr) {
  let body = null;
  try {
    body =
      typeof xhr.responseText === 'string' && xhr.responseText
        ? JSON.parse(xhr.responseText)
        : null;
  } catch {
    // Not JSON (for example an HTML error page from a proxy): no details.
  }
  const error = body?.error && typeof body.error === 'object' ? body.error : null;
  const requestId =
    (typeof error?.requestId === 'string' && error.requestId) ||
    xhr.getResponseHeader?.('X-Request-Id') ||
    undefined;
  const fallback =
    xhr.status === 413
      ? 'The file is too large for the server or for the connection in between (HTTP 413).'
      : `The file could not be uploaded (storage answered ${xhr.status}).`;
  const message = typeof error?.message === 'string' && error.message ? error.message : fallback;
  return new ApiError(
    xhr.status,
    'UPLOAD_FAILED',
    message,
    error?.code ? { storageCode: error.code } : undefined,
    requestId,
  );
}

/**
 * No answer at all. The browser does not say why (a blocked request looks the same as a
 * dropped connection), but an upload to another address than the page is the usual cause, so
 * say which address it was.
 */
function uploadUnanswered(url) {
  let target = null;
  try {
    target = new URL(url, window.location.href);
  } catch {
    // Not a usable URL: describe it as a lost connection.
  }
  if (target && target.origin !== window.location.origin) {
    return new ApiError(
      0,
      'NETWORK_ERROR',
      `The upload to ${target.host} got no answer. It may be unreachable, or it may not accept uploads from ${window.location.host}.`,
    );
  }
  return new ApiError(
    0,
    'NETWORK_ERROR',
    'The connection to SocialHub was lost during the upload. Check your connection and try again.',
  );
}

/**
 * Step 2: send the bytes straight to object storage with the pre-signed request from step 1.
 * Uses XMLHttpRequest because fetch() cannot report upload progress.
 * Resolves with nothing; rejects with ApiError('UPLOAD_FAILED' | 'NETWORK_ERROR') or an
 * AbortError when `signal` aborts.
 */
export async function uploadFileToStorage(upload, file, { onProgress, signal } = {}) {
  requireCapability('mediaUpload');
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload cancelled', 'AbortError'));
      return;
    }
    const xhr = new XMLHttpRequest();
    // Local storage sends a path; it belongs to the API's origin (see resolveApiLink).
    const target = resolveApiLink(upload.url);
    xhr.open(upload?.method ?? 'PUT', target);
    for (const [name, value] of Object.entries(upload?.headers ?? {})) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => signal?.removeEventListener('abort', onAbort);
    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(uploadRefused(xhr));
    };
    xhr.onerror = () => {
      done();
      reject(uploadUnanswered(target));
    };
    xhr.onabort = () => {
      done();
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };
    xhr.send(file);
  });
}

/**
 * Step 3: tell the API the bytes are in storage.
 * POST /workspaces/:id/media/:mediaId/complete → 200 { media: MediaAsset }
 * MediaAsset.status is PROCESSING (poll getMedia) | READY | FAILED.
 */
export async function completeMediaUpload(workspaceId, mediaId, options) {
  requireCapability('mediaUpload');
  return api.post(`${ws(workspaceId)}/media/${id(mediaId)}/complete`, undefined, options);
}

/** GET /workspaces/:id/media/:mediaId → { media: MediaAsset } */
export async function getMedia(workspaceId, mediaId, options) {
  requireCapability('mediaUpload');
  return api.get(`${ws(workspaceId)}/media/${id(mediaId)}`, options);
}

/** DELETE /workspaces/:id/media/:mediaId → 204 */
export async function deleteMedia(workspaceId, mediaId, options) {
  requireCapability('mediaUpload');
  return api.delete(`${ws(workspaceId)}/media/${id(mediaId)}`, undefined, options);
}

/* ---------------------------------------------------- §4 drafts (content packages) */

/** GET /workspaces/:id/content-packages?status=DRAFT&cursor&limit → { items, nextCursor } */
export async function listDrafts(workspaceId, { cursor, limit = 20, signal } = {}) {
  requireCapability('serverDrafts');
  return api.get(`${ws(workspaceId)}/content-packages`, {
    query: { status: 'DRAFT', cursor, limit },
    signal,
  });
}

/** GET /workspaces/:id/content-packages/:packageId → { contentPackage } */
export async function getDraft(workspaceId, packageId, options) {
  requireCapability('serverDrafts');
  return api.get(`${ws(workspaceId)}/content-packages/${id(packageId)}`, options);
}

/** POST /workspaces/:id/content-packages  ContentPackageInput → 201 { contentPackage } */
export async function createDraft(workspaceId, input, options) {
  requireCapability('serverDrafts');
  return api.post(`${ws(workspaceId)}/content-packages`, input, options);
}

/**
 * PATCH /workspaces/:id/content-packages/:packageId  { ...ContentPackageInput, version }
 * → 200 { contentPackage }. 409 CONFLICT when `version` is stale (someone else saved).
 */
export async function updateDraft(workspaceId, packageId, input, version, options) {
  requireCapability('serverDrafts');
  return api.patch(
    `${ws(workspaceId)}/content-packages/${id(packageId)}`,
    { ...input, version },
    options,
  );
}

/** DELETE /workspaces/:id/content-packages/:packageId → 204 */
export async function deleteDraft(workspaceId, packageId, options) {
  requireCapability('serverDrafts');
  return api.delete(`${ws(workspaceId)}/content-packages/${id(packageId)}`, undefined, options);
}

/* --------------------------------------------------------------- §5 presets */

/** GET /workspaces/:id/account-presets → { items: AccountPreset[] } */
export async function listAccountPresets(workspaceId, options) {
  requireCapability('serverPresets');
  return api.get(`${ws(workspaceId)}/account-presets`, options);
}

/** POST /workspaces/:id/account-presets  { name, socialAccountIds } → 201 { preset } */
export async function createAccountPreset(workspaceId, { name, socialAccountIds }, options) {
  requireCapability('serverPresets');
  return api.post(`${ws(workspaceId)}/account-presets`, { name, socialAccountIds }, options);
}

/** DELETE /workspaces/:id/account-presets/:presetId → 204 */
export async function deleteAccountPreset(workspaceId, presetId, options) {
  requireCapability('serverPresets');
  return api.delete(`${ws(workspaceId)}/account-presets/${id(presetId)}`, undefined, options);
}

/* ---------------------------------------------------- the person's defaults */

// The caller's own "remember my settings" for new posts. Stored with team drafts, so it uses
// the same flag: without team drafts the defaults stay in this browser (useComposerDefaults).

/** GET /workspaces/:id/composer-defaults → { defaults: {…} | null, updatedAt } */
export async function getComposerDefaults(workspaceId, options) {
  requireCapability('serverDrafts');
  return api.get(`${ws(workspaceId)}/composer-defaults`, options);
}

/** PUT /workspaces/:id/composer-defaults { hashtags, hashtagPlacement, keywords } */
export async function saveComposerDefaults(workspaceId, defaults, options) {
  requireCapability('serverDrafts');
  return api.put(`${ws(workspaceId)}/composer-defaults`, defaults, options);
}

/** DELETE /workspaces/:id/composer-defaults → 204 */
export async function clearComposerDefaults(workspaceId, options) {
  requireCapability('serverDrafts');
  return api.delete(`${ws(workspaceId)}/composer-defaults`, undefined, options);
}

/* ----------------------------------------------------------- saved captions */

// Reusable captions shared by the workspace (/caption-templates). Stored with team drafts, so
// they use the same flag; without team drafts the composer does not offer them.

/** GET /workspaces/:id/caption-templates → { items: CaptionTemplate[] } (most used first) */
export async function listCaptionTemplates(workspaceId, options) {
  requireCapability('serverDrafts');
  return api.get(`${ws(workspaceId)}/caption-templates`, options);
}

/** POST /workspaces/:id/caption-templates { name, caption, hashtags } → 201 { template } */
export async function createCaptionTemplate(workspaceId, { name, caption, hashtags }, options) {
  requireCapability('serverDrafts');
  return api.post(`${ws(workspaceId)}/caption-templates`, { name, caption, hashtags }, options);
}

/** POST /workspaces/:id/caption-templates/:templateId/use → { useCount, lastUsedAt } */
export async function markCaptionTemplateUsed(workspaceId, templateId, options) {
  requireCapability('serverDrafts');
  return api.post(`${ws(workspaceId)}/caption-templates/${id(templateId)}/use`, {}, options);
}

/** DELETE /workspaces/:id/caption-templates/:templateId → 204 */
export async function deleteCaptionTemplate(workspaceId, templateId, options) {
  requireCapability('serverDrafts');
  return api.delete(`${ws(workspaceId)}/caption-templates/${id(templateId)}`, undefined, options);
}

/* ------------------------------------------------------------ §7 publishing */

// Publishing does not go through this module. The proposed `POST /posts` (contract §7) was
// never built; the composer publishes with POST /publish-jobs (docs/PUBLISHING_API.md)
// through features/publishing/usePublishing.js, after saving the post as a team draft.
