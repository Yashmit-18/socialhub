import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/** URL-safe random token suitable for links (invitations, password resets, refresh tokens). */
export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

/** Tokens are stored only as SHA-256 digests so a database leak does not expose usable secrets. */
export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
export const ENCRYPTION_KEY_VERSION = 1;

/**
 * Authenticated encryption for third-party credentials at rest (e.g. Meta access tokens).
 * Returns a plain object suitable for embedding in a Mongoose sub-document.
 */
export function encryptSecret(plaintext, key) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new TypeError('encryptSecret expects a non-empty string');
  }
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError('encryptSecret expects a 32-byte key');
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    keyVersion: ENCRYPTION_KEY_VERSION,
  };
}

export function decryptSecret(payload, key) {
  if (!payload?.ciphertext || !payload?.iv || !payload?.authTag) {
    throw new TypeError('decryptSecret received an incomplete payload');
  }
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * Envelope version of a bound secret. Version 1 (encryptSecret above) is encrypted with the
 * master key itself and opens wherever it is copied to. Version 2 is encrypted with a key
 * derived for its purpose and opens only in the place it was written for.
 */
export const BOUND_SECRET_KEY_VERSION = 2;

/** What a bound secret is for. Each purpose has its own key, derived from the master key. */
export const SECRET_PURPOSES = Object.freeze({ AI_PROVIDER_KEY: 'ai-provider-key' });

const AUTH_TAG_BYTES = 16;
const AAD_PREFIX = 'socialhub:v2';
/** No `|` and no `:`, so a part can never run into its neighbour or imitate the prefix. */
const AAD_PART = /^[A-Za-z0-9._-]+$/;
const WORKSPACE_ID = /^[0-9a-f]{24}$/;

const isMasterKey = (key) => Buffer.isBuffer(key) && key.length === 32;

/**
 * The key that encrypts the secrets of one purpose: HKDF-SHA256 of the master key
 * (TOKEN_ENCRYPTION_KEY) with an empty salt and the info `socialhub/secret/v1/<purpose>`.
 * The master key itself never encrypts a bound secret, so what was written for one purpose
 * cannot be opened with the key of another, or with the key that protects Meta access tokens.
 */
export function deriveSecretKey(masterKey, purpose) {
  if (!isMasterKey(masterKey)) {
    throw new TypeError('deriveSecretKey expects a 32-byte key');
  }
  if (typeof purpose !== 'string' || !AAD_PART.test(purpose)) {
    throw new TypeError('deriveSecretKey expects a purpose of letters, digits, ".", "_" or "-"');
  }
  const info = Buffer.from(`socialhub/secret/v1/${purpose}`, 'utf8');
  return Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), info, 32));
}

/**
 * The bytes a bound secret is authenticated with (AES-GCM additional data): its purpose, the
 * workspace, the model and path it is stored at, and a scope inside the workspace (for an AI
 * provider key, the provider). They are not stored with the secret; they are built again from
 * the document every time, so an envelope copied to any other place no longer opens.
 *
 * `workspaceId` is the 24 lower-case hex characters of the id. Every part may hold only
 * letters, digits, ".", "_" and "-", and none may be empty.
 */
export function secretAad({ purpose, workspaceId, modelName, path, scope } = {}) {
  for (const [name, part] of Object.entries({ purpose, workspaceId, modelName, path, scope })) {
    // The part itself is left out of the message: this text can end up in a log.
    if (typeof part !== 'string' || !AAD_PART.test(part)) {
      throw new TypeError(`secretAad: ${name} may hold only letters, digits, ".", "_" and "-"`);
    }
  }
  if (!WORKSPACE_ID.test(workspaceId)) {
    throw new TypeError('secretAad: workspaceId must be 24 lower-case hex characters');
  }
  return Buffer.from(
    `${AAD_PREFIX}|${purpose}|${workspaceId}|${modelName}|${path}|${scope}`,
    'utf8',
  );
}

/**
 * True for exactly the bytes secretAad builds for `purpose`. AES-GCM accepts any additional
 * data, even none, so without this check an empty or home-made value would quietly bind a
 * secret to nothing.
 */
function isAadFor(aad, purpose) {
  if (!Buffer.isBuffer(aad)) return false;
  const [prefix, aadPurpose, workspaceId, modelName, path, scope, ...rest] = aad
    .toString('utf8')
    .split('|');
  if (prefix !== AAD_PREFIX || aadPurpose !== purpose || rest.length > 0) return false;
  try {
    return secretAad({ purpose, workspaceId, modelName, path, scope }).equals(aad);
  } catch {
    return false;
  }
}

/**
 * Authenticated encryption for a secret that must open only where it was written. `aad` comes
 * from secretAad. The key is derived from `masterKey` for `purpose`, so the caller always
 * passes the master key. Returns the same envelope fields as encryptSecret, with keyVersion 2.
 */
export function encryptBoundSecret(plaintext, masterKey, { purpose, aad } = {}) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new TypeError('encryptBoundSecret expects a non-empty string');
  }
  if (!isMasterKey(masterKey)) {
    throw new TypeError('encryptBoundSecret expects a 32-byte key');
  }
  if (!isAadFor(aad, purpose)) {
    throw new TypeError('encryptBoundSecret expects the bytes secretAad builds for the purpose');
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, deriveSecretKey(masterKey, purpose), iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    keyVersion: BOUND_SECRET_KEY_VERSION,
  };
}

/**
 * Opens an envelope made by encryptBoundSecret. Throws a TypeError when the envelope is
 * incomplete or is not version 2, and fails authentication when the master key, the purpose
 * or any part of the place named in `aad` differs from the one it was written with.
 */
export function decryptBoundSecret(payload, masterKey, { purpose, aad } = {}) {
  const complete = ['ciphertext', 'iv', 'authTag'].every(
    (part) => typeof payload?.[part] === 'string' && payload[part].length > 0,
  );
  if (!complete) {
    throw new TypeError('decryptBoundSecret received an incomplete payload');
  }
  if (payload.keyVersion !== BOUND_SECRET_KEY_VERSION) {
    throw new TypeError('decryptBoundSecret expects a version 2 envelope');
  }
  if (!isMasterKey(masterKey)) {
    throw new TypeError('decryptBoundSecret expects a 32-byte key');
  }
  if (!isAadFor(aad, purpose)) {
    throw new TypeError('decryptBoundSecret expects the bytes secretAad builds for the purpose');
  }
  // The tag length is fixed: left open, Node would also accept a tag cut down to four bytes,
  // which is far easier to forge.
  const decipher = createDecipheriv(
    ALGORITHM,
    deriveSecretKey(masterKey, purpose),
    Buffer.from(payload.iv, 'base64'),
    { authTagLength: AUTH_TAG_BYTES },
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  decipher.setAAD(aad);
  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
