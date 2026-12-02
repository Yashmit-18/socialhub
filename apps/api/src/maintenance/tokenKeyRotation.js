/**
 * Re-encrypts every stored secret from the current TOKEN_ENCRYPTION_KEY to a new one
 * (`npm run secrets:rotate-key -w @socialhub/api`): the Meta access tokens on SocialConnection
 * and SocialAccount, and the AI provider keys that workspaces saved (AIProviderConfig). All are
 * AES-256-GCM envelopes (lib/crypto.js); nothing else is encrypted with the key.
 *
 * Safe by construction:
 *  - a dry run (the default) only reports what would change;
 *  - before writing anything, every secret must be readable with the current key (or already
 *    with the new one); if any is not, nothing is written;
 *  - each write only replaces the exact envelope that was read, so a secret changed meanwhile
 *    is never overwritten;
 *  - afterwards every secret is decrypted again with the new key;
 *  - running it twice is harmless: secrets already on the new key are skipped.
 * No token, key or plaintext is ever returned or logged; only counts and document ids.
 *
 * An AI provider key is encrypted with a key derived from TOKEN_ENCRYPTION_KEY and is bound to
 * its workspace and provider. Rotation derives the new key from the new TOKEN_ENCRYPTION_KEY
 * and builds the binding again from the stored document, so a rotated key still opens only
 * where it was saved. The report counts every secret under `tokens`, whatever it protects.
 */
import {
  decryptBoundSecret,
  decryptSecret,
  encryptBoundSecret,
  encryptSecret,
} from '../lib/crypto.js';
import { AIProviderConfig, SocialAccount, SocialConnection } from '../models/index.js';

/** Models that carry the encrypted `accessToken` envelope (encryptedAccessTokenPlugin). */
export const ENCRYPTED_TOKEN_MODELS = Object.freeze([SocialConnection, SocialAccount]);

/** An `accessToken`: encrypted with the master key itself and bound to nothing. */
const rawAccessToken = (model) => Object.freeze({ model, path: 'accessToken', kind: 'RAW' });

/**
 * Every encrypted field in the database: all that a new key has to re-encrypt.
 *  - RAW: encrypted with the master key itself (encryptSecret).
 *  - BOUND: encrypted with a key derived from it and bound to its document
 *    (encryptedBoundSecretPlugin, which describes the field through `Model.secretFields()`).
 * A model that gains an encrypted field has to be listed here, or its secrets would be left
 * behind on the old key; a test fails until it is.
 */
export const ENCRYPTED_SECRET_FIELDS = Object.freeze([
  ...ENCRYPTED_TOKEN_MODELS.map(rawAccessToken),
  ...AIProviderConfig.secretFields().map((field) =>
    Object.freeze({ model: AIProviderConfig, ...field }),
  ),
]);

/** A key as written in .env: 32 bytes, base64 (`npm run secrets` prints one). */
export function parseEncryptionKey(value, name = 'key') {
  const key = Buffer.from(String(value ?? '').trim(), 'base64');
  if (key.length !== 32) {
    throw new Error(
      `${name} must be 32 bytes encoded as base64 (generate one with npm run secrets).`,
    );
  }
  return key;
}

/**
 * Gives each field the name it is reported under: its model's name, as before AI keys were
 * added. A further field on the same model is reported as `Model.path`, so the first one
 * keeps its name. Refuses a list that would rotate a field twice or in an unknown way.
 */
function withReportKeys(fields) {
  const models = new Set();
  const listed = new Set();
  return fields.map((field) => {
    const { modelName } = field.model;
    const id = `${modelName}.${field.path}`;
    if (listed.has(id)) throw new Error(`${id} is listed twice for key rotation.`);
    const known =
      field.kind === 'RAW' || (field.kind === 'BOUND' && typeof field.aadFor === 'function');
    if (!known) throw new Error(`${id} is not listed in a way key rotation can re-encrypt.`);
    listed.add(id);
    const reportKey = models.has(modelName) ? id : modelName;
    models.add(modelName);
    return { ...field, reportKey };
  });
}

/** Every document that holds an envelope in the field, with what its binding is built from. */
const stored = ({ model, path, aadFields = [] }) =>
  model.collection.find(
    { [`${path}.ciphertext`]: { $exists: true } },
    { projection: Object.fromEntries([path, ...aadFields].map((name) => [name, 1])) },
  );

/**
 * The plaintext of one stored envelope; throws when `key` does not open it. `key` is always a
 * master key: for a bound secret the key that is really used is derived from it.
 */
function open(field, doc, key) {
  const payload = doc[field.path];
  if (field.kind === 'BOUND') {
    return decryptBoundSecret(payload, key, { purpose: field.purpose, aad: field.aadFor(doc) });
  }
  return decryptSecret(payload, key);
}

const readable = (field, doc, key) => {
  try {
    open(field, doc, key);
    return true;
  } catch {
    return false;
  }
};

/** The same secret under `key`. A bound secret stays bound to the document it was read from. */
function seal(field, doc, plain, key) {
  if (field.kind === 'BOUND') {
    return encryptBoundSecret(plain, key, { purpose: field.purpose, aad: field.aadFor(doc) });
  }
  return { ...encryptSecret(plain, key), keyVersion: doc[field.path].keyVersion ?? 1 };
}

/**
 * Matches the document only while it still holds the envelope that was read and, for a bound
 * secret, only while the fields it is bound to still have the values the new envelope was
 * made for.
 */
const unchanged = (field, doc) => ({
  _id: doc._id,
  [`${field.path}.ciphertext`]: doc[field.path].ciphertext,
  ...Object.fromEntries((field.aadFields ?? []).map((name) => [name, doc[name]])),
});

/**
 * @param {{ currentKey: Buffer, newKey: Buffer, apply?: boolean, models?: object[],
 *   fields?: object[] }} options `fields` chooses what is rotated and defaults to
 *   ENCRYPTED_SECRET_FIELDS. `models` is the earlier way to choose: the `accessToken` of each
 *   listed model. When both are given, `fields` is used.
 * @returns per-model counts: tokens, toRotate, alreadyNewKey, unreadable (+ ids), rotated,
 *   changedMeanwhile, verifiedWithNewKey. `tokens` counts every secret found in the field,
 *   AI provider keys included; a second field of one model is counted under `Model.path`.
 */
export async function rotateTokenKey({ currentKey, newKey, apply = false, models, fields }) {
  if (currentKey.equals(newKey)) {
    throw new Error('The new key is the same as the current key: nothing to rotate.');
  }
  const entries = withReportKeys(
    fields ?? (models ? models.map(rawAccessToken) : ENCRYPTED_SECRET_FIELDS),
  );

  // 1. Check every secret first.
  const report = { apply, models: {}, unreadable: 0 };
  for (const entry of entries) {
    const counts = {
      tokens: 0,
      toRotate: 0,
      alreadyNewKey: 0,
      unreadable: 0,
      unreadableIds: [],
      rotated: 0,
      changedMeanwhile: 0,
      verifiedWithNewKey: 0,
    };
    for await (const doc of stored(entry)) {
      counts.tokens += 1;
      if (readable(entry, doc, currentKey)) counts.toRotate += 1;
      else if (readable(entry, doc, newKey)) counts.alreadyNewKey += 1;
      else {
        counts.unreadable += 1;
        if (counts.unreadableIds.length < 20) counts.unreadableIds.push(String(doc._id));
      }
    }
    report.models[entry.reportKey] = counts;
    report.unreadable += counts.unreadable;
  }
  if (!apply) return report;
  if (report.unreadable > 0) {
    const error = new Error(
      `${report.unreadable} token(s) cannot be read with the current or the new key. Nothing was changed.`,
    );
    error.report = report;
    throw error;
  }

  // 2. Re-encrypt, replacing only the envelope that was read.
  for (const entry of entries) {
    const counts = report.models[entry.reportKey];
    for await (const doc of stored(entry)) {
      let plain;
      try {
        plain = open(entry, doc, currentKey);
      } catch {
        continue; // already on the new key
      }
      const result = await entry.model.collection.updateOne(unchanged(entry, doc), {
        $set: { [entry.path]: seal(entry, doc, plain, newKey) },
      });
      if (result.modifiedCount === 1) counts.rotated += 1;
      else counts.changedMeanwhile += 1;
    }
  }

  // 3. Every secret must now open with the new key.
  for (const entry of entries) {
    const counts = report.models[entry.reportKey];
    for await (const doc of stored(entry)) {
      if (readable(entry, doc, newKey)) counts.verifiedWithNewKey += 1;
    }
  }
  return report;
}
