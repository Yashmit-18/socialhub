import mongoose from 'mongoose';
import { config } from '../config/env.js';
import {
  decryptBoundSecret,
  decryptSecret,
  encryptBoundSecret,
  encryptSecret,
  secretAad,
} from '../lib/crypto.js';

/** AES-256-GCM envelope stored in place of any third-party credential. */
export const encryptedSecretSchema = new mongoose.Schema(
  {
    ciphertext: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    keyVersion: { type: Number, required: true },
  },
  { _id: false },
);

/**
 * Adds `setAccessToken(plain)` / `getAccessToken()` and a hidden `accessToken` path.
 * The path is `select: false`: token material is only loaded when a service explicitly
 * asks for it with `.select('+accessToken')`, and it is always stripped from JSON.
 */
export function encryptedAccessTokenPlugin(schema) {
  schema.add({
    accessToken: { type: encryptedSecretSchema, select: false, default: undefined },
  });

  schema.methods.setAccessToken = function setAccessToken(plain) {
    this.accessToken = encryptSecret(plain, config.tokenEncryptionKey);
  };

  schema.methods.getAccessToken = function getAccessToken() {
    if (!this.accessToken?.ciphertext) return null;
    return decryptSecret(this.accessToken, config.tokenEncryptionKey);
  };

  schema.methods.hasAccessToken = function hasAccessToken() {
    return Boolean(this.accessToken?.ciphertext);
  };
}

const FIELD_NAME = /^[A-Za-z0-9_]+$/;

/**
 * Adds a hidden `path` for a secret that opens only where it was written: in its workspace,
 * on this model and path, and for the values of `scopeFields` (for an AI provider key, the
 * provider). Copied to another document, or read after one of those fields changed, the
 * envelope fails to decrypt (lib/crypto.js, encryptBoundSecret).
 *
 *   doc.setSecret(path, plain)   encrypts; `workspace` and the scope fields must be set first
 *   doc.getSecret(path)          null when nothing is stored; throws when it cannot be read
 *   doc.hasSecret(path)
 *   Model.secretFields()         what key rotation needs to find, open and re-encrypt each one
 *
 * Like `accessToken`, the path is `select: false`: it is loaded only with `.select('+path')`,
 * and the model lists it in jsonPlugin's `hidden`. `modelName` is the name the model is
 * registered under; it is part of what the secret is bound to.
 */
export function encryptedBoundSecretPlugin(schema, { path, purpose, modelName, scopeFields } = {}) {
  // A mistake in these options must stop the server at start-up, not surface at the first save.
  if (typeof path !== 'string' || !FIELD_NAME.test(path)) {
    throw new TypeError('encryptedBoundSecretPlugin expects the name of a top-level path');
  }
  const scoped =
    Array.isArray(scopeFields) &&
    scopeFields.length > 0 &&
    scopeFields.every((field) => typeof field === 'string' && FIELD_NAME.test(field));
  if (!scoped) {
    throw new TypeError('encryptedBoundSecretPlugin expects at least one top-level scope field');
  }
  const aadFields = Object.freeze(['workspace', ...scopeFields]);
  // Throws when the purpose or the model name could not be part of the additional data.
  secretAad({ purpose, workspaceId: '0'.repeat(24), modelName, path, scope: 'scope' });
  for (const field of aadFields) {
    if (!schema.path(field)) {
      throw new TypeError(
        `${modelName}.${path} is bound to "${field}", which is not in the schema`,
      );
    }
  }
  if (schema.path(path)) {
    throw new TypeError(`${modelName}.${path} is already defined`);
  }

  schema.add({ [path]: { type: encryptedSecretSchema, select: false, default: undefined } });

  /** Works on a loaded document and on a raw one from the driver (key rotation). */
  const aadFor = (doc) => {
    const [workspaceId, ...scope] = aadFields.map((field) => {
      const held = doc?.[field];
      // A reference that holds the document itself (`workspace` set to the workspace, or
      // populated) stands for that document's id.
      const value = held instanceof mongoose.Document ? held._id : held;
      // String(undefined) would pass as a part, and bind the secret to the word "undefined".
      if (value === undefined || value === null) {
        throw new TypeError(`${modelName}.${path} needs "${field}" before it can be used`);
      }
      return String(value);
    });
    // Scope values are joined with ".": with several fields, a dot inside one value could make
    // two different scopes read the same.
    if (scope.length > 1 && scope.some((value) => value.includes('.'))) {
      throw new TypeError(`${modelName}.${path}: a scope value must not contain "."`);
    }
    return secretAad({ purpose, workspaceId, modelName, path, scope: scope.join('.') });
  };

  // A model may carry several bound secrets: each call adds its own to the list.
  const fields = Object.freeze([
    ...(schema.statics.secretFields?.() ?? []),
    Object.freeze({ path, purpose, kind: 'BOUND', aadFields, aadFor }),
  ]);
  const fieldOf = (name) => {
    const field = fields.find((candidate) => candidate.path === name);
    // What was passed is not repeated: by mistake it could be the secret itself.
    if (!field) throw new TypeError(`${modelName} has no encrypted secret at that path`);
    return field;
  };

  schema.statics.secretFields = function secretFields() {
    return fields;
  };

  schema.methods.setSecret = function setSecret(name, plain) {
    const field = fieldOf(name);
    this.set(
      name,
      encryptBoundSecret(plain, config.tokenEncryptionKey, {
        purpose: field.purpose,
        aad: field.aadFor(this),
      }),
    );
  };

  schema.methods.getSecret = function getSecret(name) {
    const field = fieldOf(name);
    const payload = this.get(name);
    if (!payload?.ciphertext) return null;
    return decryptBoundSecret(payload, config.tokenEncryptionKey, {
      purpose: field.purpose,
      aad: field.aadFor(this),
    });
  };

  schema.methods.hasSecret = function hasSecret(name) {
    fieldOf(name);
    return Boolean(this.get(name)?.ciphertext);
  };
}
