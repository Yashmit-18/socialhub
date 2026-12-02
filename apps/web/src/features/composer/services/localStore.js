/**
 * Device-local persistence for the composer (localStorage), scoped per user and workspace so
 * another person signing in on the same browser never sees it.
 *
 * This is genuine storage on this device only. The UI always labels it that way. It is not
 * shared with the team and is not a server draft. Media files are never stored here: only
 * their names and types, so the person can be told which files to add again.
 *
 * Drafts are plain text in localStorage: anyone using this browser profile could read them,
 * so they are removed when the person signs out (clearLocalDraftsForUser).
 */

const DRAFT_PREFIX = 'sh-composer-draft:v1';
const PRESETS_PREFIX = 'sh-composer-presets:v1';
const DEFAULTS_PREFIX = 'sh-composer-defaults:v1';

export const LOCAL_DRAFT_VERSION = 1;

export function localDraftKey(userId, workspaceId) {
  return `${DRAFT_PREFIX}:${userId}:${workspaceId}`;
}

export function localPresetsKey(userId, workspaceId) {
  return `${PRESETS_PREFIX}:${userId}:${workspaceId}`;
}

export function localDefaultsKey(userId, workspaceId) {
  return `${DEFAULTS_PREFIX}:${userId}:${workspaceId}`;
}

const PROBE_KEY = '__sh_probe__';

/** The Storage object, or null when the browser denies access to it (e.g. blocked site data). */
function getStorage() {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function isQuotaError(err) {
  return (
    err?.name === 'QuotaExceededError' ||
    err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err?.code === 22 ||
    err?.code === 1014
  );
}

/**
 * Whether this browser lets SocialHub keep data on the device (false when storage is blocked).
 * A FULL storage still counts as available: existing data can be read, and writes report
 * 'quota' so the UI can say "storage is full" rather than "blocked".
 */
export function isLocalStorageAvailable() {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(PROBE_KEY, '1');
    storage.removeItem(PROBE_KEY);
    return true;
  } catch (err) {
    return isQuotaError(err);
  }
}

function readJson(key) {
  const storage = getStorage();
  if (!storage) return null;
  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null || raw === undefined) return null;
  try {
    return JSON.parse(raw);
  } catch {
    remove(key);
    return null;
  }
}

/** Returns `{ ok: true }` or `{ ok: false, reason: 'unavailable' | 'quota' | 'error' }`. */
function writeJson(key, value) {
  const storage = getStorage();
  if (!storage) return { ok: false, reason: 'unavailable' };
  try {
    storage.setItem(key, JSON.stringify(value));
    return { ok: true };
  } catch (err) {
    if (isQuotaError(err)) return { ok: false, reason: 'quota' };
    // A write that fails for another reason while the probe fails too means the browser
    // refuses storage (e.g. blocked site data), not a one-off error.
    return { ok: false, reason: isLocalStorageAvailable() ? 'error' : 'unavailable' };
  }
}

function remove(key) {
  try {
    getStorage()?.removeItem(key);
  } catch {
    /* nothing to clean up */
  }
}

/* ------------------------------------------------------------------ drafts */

/**
 * Reads this person's device draft for the workspace.
 * Returns `{ savedAt, data }` or null (missing, corrupted or from an unknown version).
 */
export function readLocalDraft(userId, workspaceId) {
  const record = readJson(localDraftKey(userId, workspaceId));
  if (
    !record ||
    record.version !== LOCAL_DRAFT_VERSION ||
    typeof record.savedAt !== 'string' ||
    typeof record.data !== 'object' ||
    record.data === null
  ) {
    return null;
  }
  return { savedAt: record.savedAt, data: record.data };
}

/** Saves `data` (see model/serialize.js → toLocalDraft). Returns `{ ok, savedAt?, reason? }`. */
export function writeLocalDraft(userId, workspaceId, data, savedAt = new Date().toISOString()) {
  if (signedOutUsers.has(userId)) return { ok: false, reason: 'unavailable' };
  const result = writeJson(localDraftKey(userId, workspaceId), {
    version: LOCAL_DRAFT_VERSION,
    savedAt,
    data,
  });
  return result.ok ? { ok: true, savedAt } : result;
}

export function clearLocalDraft(userId, workspaceId) {
  remove(localDraftKey(userId, workspaceId));
}

/** People whose drafts were cleared on sign-out; writes resume when a composer mounts again. */
const signedOutUsers = new Set();

/** Lets device drafts be written again for this person (called when a composer mounts). */
export function resumeLocalDrafts(userId) {
  signedOutUsers.delete(userId);
}

/**
 * Removes every device draft of one person (all workspaces). Called on explicit sign-out so
 * unpublished posts don't stay readable in a shared browser. Presets are kept: they hold no
 * post content. Returns the number of drafts removed.
 */
export function clearLocalDraftsForUser(userId) {
  if (!userId) return 0;
  // The composer may still be mounted and flush a pending change while it unmounts during
  // sign-out: refuse those late writes so nothing is written back after the clean-up.
  signedOutUsers.add(userId);
  const storage = getStorage();
  if (!storage) return 0;
  const prefix = `${DRAFT_PREFIX}:${userId}:`;
  try {
    const keys = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
    return keys.length;
  } catch {
    return 0;
  }
}

/* ----------------------------------------------------------------- presets */

const isPreset = (p) =>
  p &&
  typeof p.id === 'string' &&
  typeof p.name === 'string' &&
  Array.isArray(p.socialAccountIds) &&
  p.socialAccountIds.every((id) => typeof id === 'string');

/** Custom account presets saved on this device: `[{ id, name, socialAccountIds, createdAt }]`. */
export function readLocalPresets(userId, workspaceId) {
  const list = readJson(localPresetsKey(userId, workspaceId));
  return Array.isArray(list) ? list.filter(isPreset) : [];
}

export function writeLocalPresets(userId, workspaceId, presets) {
  return writeJson(localPresetsKey(userId, workspaceId), presets);
}

/* ------------------------------------------------------------------ defaults */

const isTextList = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string');

/** This person's composer defaults saved on this device, or null. */
export function readLocalDefaults(userId, workspaceId) {
  const value = readJson(localDefaultsKey(userId, workspaceId));
  if (!value || !isTextList(value.hashtags) || !isTextList(value.keywords)) return null;
  return {
    hashtags: value.hashtags,
    keywords: value.keywords,
    hashtagPlacement: typeof value.hashtagPlacement === 'string' ? value.hashtagPlacement : null,
  };
}

export function writeLocalDefaults(userId, workspaceId, defaults) {
  return writeJson(localDefaultsKey(userId, workspaceId), defaults);
}

export function clearLocalDefaults(userId, workspaceId) {
  remove(localDefaultsKey(userId, workspaceId));
}
