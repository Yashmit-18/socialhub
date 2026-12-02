import { createDecipheriv, createHmac } from 'node:crypto';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import {
  BOUND_SECRET_KEY_VERSION,
  ENCRYPTION_KEY_VERSION,
  SECRET_PURPOSES,
  decryptBoundSecret,
  decryptSecret,
  deriveSecretKey,
  encryptBoundSecret,
  encryptSecret,
  secretAad,
} from '../src/lib/crypto.js';
import { encryptedBoundSecretPlugin } from '../src/models/encryptedSecret.js';

/**
 * Encryption of the secrets SocialHub keeps (lib/crypto.js). There are two kinds of envelope:
 *  - version 1 protects Meta access tokens. Nothing about it may change, or the tokens that
 *    are already stored would stop opening.
 *  - version 2 ("bound") protects AI provider keys: a key derived for the purpose, and
 *    additional data naming the one place the secret was written for.
 * Functions and schema definitions only. No database row and no real key is involved.
 */

/** The bytes the tests use as TOKEN_ENCRYPTION_KEY (vitest.config.js). Not a real key. */
const MASTER = Buffer.alloc(32, 7);
/** Shaped like a provider key, and not one: no real key belongs in a test. */
const API_KEY = 'sk-ant-test-SECRET-0123456789abcdefABCDEF';
const PURPOSE = SECRET_PURPOSES.AI_PROVIDER_KEY;

const place = (overrides = {}) => ({
  purpose: PURPOSE,
  workspaceId: '65a1b2c3d4e5f60718293a4b',
  modelName: 'AIProviderConfig',
  path: 'apiKey',
  scope: 'ANTHROPIC',
  ...overrides,
});
const aadOf = (overrides) => secretAad(place(overrides));
const seal = (plain = API_KEY) =>
  encryptBoundSecret(plain, MASTER, { purpose: PURPOSE, aad: aadOf() });
const open = (payload, overrides) =>
  decryptBoundSecret(payload, MASTER, { purpose: PURPOSE, aad: aadOf(overrides) });

/**
 * Envelopes made outside lib/crypto.js, with node:crypto alone and a fixed IV. They stand for
 * what is already in a database: if one of them stops opening, a change to the code has
 * orphaned every stored secret of that kind.
 */
const STORED_V1 = Object.freeze({
  ciphertext: 'XcCoNzBityYA3Mj9jCsbn5MRwuFzBxk=',
  iv: 'AAECAwQFBgcICQoL',
  authTag: 'XQUyhihJspAhJE3iBH63vg==',
  keyVersion: 1,
});
const STORED_V2 = Object.freeze({
  ciphertext: 'MyImBol2D9ml3BD/Ss9At44ae5PS1skREvPHWPCUSacZ/a1ErttyEvs=',
  iv: 'AAECAwQFBgcICQoL',
  authTag: 'R79Sh3EyH+k5DP3jFryh5Q==',
  keyVersion: 2,
});

/** HKDF-SHA256 by hand (RFC 5869, empty salt, one block), to check the derivation from outside. */
function hkdfByHand(masterKey, info) {
  const prk = createHmac('sha256', Buffer.alloc(32)).update(masterKey).digest();
  return createHmac('sha256', prk)
    .update(Buffer.concat([Buffer.from(info, 'utf8'), Buffer.from([1])]))
    .digest();
}

/** AES-256-GCM opened with node:crypto alone: exactly this key, exactly this additional data. */
function openByHand(payload, key, aad) {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'), {
    authTagLength: 16,
  });
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  if (aad) decipher.setAAD(aad);
  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

/** How AES-GCM refuses a wrong key, a wrong place or changed bytes: nothing is returned. */
const NOT_AUTHENTIC = /unable to authenticate data/;

const bytesOf = (base64) => Buffer.from(base64, 'base64');
const flipFirstBit = (base64) => {
  const bytes = bytesOf(base64);
  bytes[0] ^= 1;
  return bytes.toString('base64');
};

describe('Meta access tokens (version 1) are untouched', () => {
  it('existing encryptSecret output is unchanged: version 1, opens with the raw key', () => {
    expect(ENCRYPTION_KEY_VERSION).toBe(1);
    const payload = encryptSecret('EAAG-secret', MASTER);
    expect(Object.keys(payload)).toEqual(['ciphertext', 'iv', 'authTag', 'keyVersion']);
    expect(payload.keyVersion).toBe(1);
    expect(bytesOf(payload.iv)).toHaveLength(12);
    expect(bytesOf(payload.authTag)).toHaveLength(16);
    // Opened without lib/crypto.js: the master key itself, and no additional data.
    expect(openByHand(payload, MASTER)).toBe('EAAG-secret');
    expect(decryptSecret(payload, MASTER)).toBe('EAAG-secret');

    // A token stored before AI keys existed still opens.
    expect(decryptSecret(STORED_V1, MASTER)).toBe('EAAG-known-answer-token');

    expect(() => encryptSecret('', MASTER)).toThrow('encryptSecret expects a non-empty string');
    expect(() => encryptSecret('EAAG-secret', Buffer.alloc(16))).toThrow(
      'encryptSecret expects a 32-byte key',
    );
    expect(() => decryptSecret({ ciphertext: payload.ciphertext }, MASTER)).toThrow(
      'decryptSecret received an incomplete payload',
    );
  });
});

describe('bound secrets (version 2)', () => {
  it('derives a different key per purpose and never the master key itself', () => {
    const key = deriveSecretKey(MASTER, PURPOSE);
    expect(Buffer.isBuffer(key)).toBe(true);
    expect(key).toHaveLength(32);
    expect(key.equals(MASTER)).toBe(false);
    // The same every time, and exactly HKDF-SHA256 with the documented info string.
    expect(deriveSecretKey(MASTER, PURPOSE).equals(key)).toBe(true);
    expect(key.equals(hkdfByHand(MASTER, 'socialhub/secret/v1/ai-provider-key'))).toBe(true);

    const other = deriveSecretKey(MASTER, 'another-purpose');
    expect(other.equals(key)).toBe(false);
    expect(other.equals(MASTER)).toBe(false);
    expect(deriveSecretKey(Buffer.alloc(32, 8), PURPOSE).equals(key)).toBe(false);

    // It is the derived key that encrypts: the master key alone opens nothing.
    const payload = seal();
    expect(openByHand(payload, key, aadOf())).toBe(API_KEY);
    expect(() => openByHand(payload, MASTER, aadOf())).toThrow(NOT_AUTHENTIC);
    expect(() => openByHand(payload, other, aadOf())).toThrow(NOT_AUTHENTIC);

    expect(() => deriveSecretKey(Buffer.alloc(16), PURPOSE)).toThrow(TypeError);
    expect(() => deriveSecretKey(MASTER.toString('base64'), PURPOSE)).toThrow(TypeError);
    for (const purpose of [undefined, null, '', 'ai provider key', 'a|b', 'a/b', 7]) {
      expect(() => deriveSecretKey(MASTER, purpose), String(purpose)).toThrow(TypeError);
    }
  });

  it('a bound secret round-trips with the same workspace, model, path and scope', () => {
    expect(BOUND_SECRET_KEY_VERSION).toBe(2);
    expect(aadOf().toString('utf8')).toBe(
      'socialhub:v2|ai-provider-key|65a1b2c3d4e5f60718293a4b|AIProviderConfig|apiKey|ANTHROPIC',
    );

    const payload = seal();
    expect(Object.keys(payload)).toEqual(['ciphertext', 'iv', 'authTag', 'keyVersion']);
    expect(payload.keyVersion).toBe(2);
    expect(bytesOf(payload.iv)).toHaveLength(12);
    expect(bytesOf(payload.authTag)).toHaveLength(16);
    expect(bytesOf(payload.ciphertext).toString('latin1')).not.toContain(API_KEY);
    expect(open(payload)).toBe(API_KEY);

    // A random IV: the same key saved twice never gives the same envelope.
    const again = seal();
    expect(again.iv).not.toBe(payload.iv);
    expect(again.ciphertext).not.toBe(payload.ciphertext);
    expect(open(again)).toBe(API_KEY);

    // A key stored by an earlier version of the code still opens.
    expect(open(STORED_V2)).toBe(API_KEY);

    // The same argument checks as encryptSecret.
    const options = { purpose: PURPOSE, aad: aadOf() };
    expect(() => encryptBoundSecret('', MASTER, options)).toThrow(
      'encryptBoundSecret expects a non-empty string',
    );
    expect(() => encryptBoundSecret(undefined, MASTER, options)).toThrow(TypeError);
    expect(() => encryptBoundSecret(API_KEY, Buffer.alloc(16), options)).toThrow(
      'encryptBoundSecret expects a 32-byte key',
    );
    expect(() => encryptBoundSecret(API_KEY, MASTER.toString('base64'), options)).toThrow(
      TypeError,
    );
    expect(() => decryptBoundSecret(payload, Buffer.alloc(16), options)).toThrow(TypeError);
  });

  it('a bound secret does not open for another workspace', () => {
    const payload = seal();
    const elsewhere = { workspaceId: '65a1b2c3d4e5f60718293a4c' };
    expect(() => open(payload, elsewhere)).toThrow(NOT_AUTHENTIC);
    expect(() => open(STORED_V2, elsewhere)).toThrow(NOT_AUTHENTIC);
    // Nor in its own workspace with another master key.
    expect(() =>
      decryptBoundSecret(payload, Buffer.alloc(32, 8), { purpose: PURPOSE, aad: aadOf() }),
    ).toThrow(NOT_AUTHENTIC);
    // It is the workspace that was refused: at home the same envelope opens.
    expect(open(payload)).toBe(API_KEY);
  });

  it('a bound secret does not open for another provider, path or model', () => {
    const payload = seal();
    for (const change of [
      { scope: 'OPENAI' },
      { scope: 'GEMINI' },
      { scope: 'anthropic' },
      { path: 'accessToken' },
      { modelName: 'SocialAccount' },
      // The parts are separate: a character moved from one into the next is another place.
      { modelName: 'AIProviderConfig.apiKey', path: 'ANTHROPIC', scope: 'x' },
      { path: 'apiKey.ANTHROPIC', scope: 'x' },
    ]) {
      expect(() => open(payload, change), JSON.stringify(change)).toThrow(NOT_AUTHENTIC);
      expect(() => open(STORED_V2, change), JSON.stringify(change)).toThrow(NOT_AUTHENTIC);
    }
    // Another purpose means another key as well as other additional data.
    const purpose = 'another-purpose';
    expect(() => decryptBoundSecret(payload, MASTER, { purpose, aad: aadOf({ purpose }) })).toThrow(
      NOT_AUTHENTIC,
    );
    expect(open(payload)).toBe(API_KEY);
  });

  it('a bound secret does not open with decryptSecret, and a version 1 envelope is refused by decryptBoundSecret', () => {
    const bound = seal();
    expect(() => decryptSecret(bound, MASTER)).toThrow(NOT_AUTHENTIC);
    expect(() => decryptSecret(STORED_V2, MASTER)).toThrow(NOT_AUTHENTIC);
    // Not even with the derived key: without the additional data nothing authenticates.
    expect(() => decryptSecret(bound, deriveSecretKey(MASTER, PURPOSE))).toThrow(NOT_AUTHENTIC);
    expect(() => decryptSecret({ ...bound, keyVersion: 1 }, MASTER)).toThrow(NOT_AUTHENTIC);

    const token = encryptSecret(API_KEY, MASTER);
    expect(() => open(token)).toThrow(TypeError);
    expect(() => open(STORED_V1)).toThrow(TypeError);
    // Relabelling an unbound envelope as version 2 does not make it one.
    expect(() => open({ ...token, keyVersion: 2 })).toThrow(NOT_AUTHENTIC);
    const unbound = encryptSecret(API_KEY, deriveSecretKey(MASTER, PURPOSE));
    expect(() => open({ ...unbound, keyVersion: 2 })).toThrow(NOT_AUTHENTIC);

    for (const payload of [
      undefined,
      null,
      {},
      { ...bound, ciphertext: '' },
      { ...bound, iv: undefined },
      { ...bound, authTag: 7 },
      { ...bound, keyVersion: undefined },
      { ...bound, keyVersion: '2' },
      { ...bound, keyVersion: 3 },
    ]) {
      expect(() => open(payload), JSON.stringify(payload)).toThrow(TypeError);
    }
  });

  it('rejects an AAD part with a separator character', () => {
    for (const part of ['purpose', 'workspaceId', 'modelName', 'path', 'scope']) {
      for (const bad of ['A|B', 'A:B', '|', '', ' ', 'A B', 'A\nB', 'A/B', undefined, null, 7]) {
        expect(() => secretAad(place({ [part]: bad })), `${part}: ${String(bad)}`).toThrow(
          TypeError,
        );
      }
    }
    for (const workspaceId of [
      '65A1B2C3D4E5F60718293A4B',
      '65a1b2c3d4e5f60718293a4',
      '65a1b2c3d4e5f60718293a4b0',
      'zzzzzzzzzzzzzzzzzzzzzzzz',
      'undefined',
    ]) {
      expect(() => secretAad(place({ workspaceId })), workspaceId).toThrow(TypeError);
    }
    expect(() => secretAad()).toThrow(TypeError);
    // What was refused is not repeated in the error, which may be logged.
    const refusal = (() => {
      try {
        return secretAad(place({ scope: `${API_KEY}|x` }));
      } catch (err) {
        return err;
      }
    })();
    expect(refusal).toBeInstanceOf(TypeError);
    expect(refusal.message).not.toContain(API_KEY);

    // Encryption and decryption take only what secretAad builds, for the same purpose: any
    // other bytes, or none, would bind the secret to nothing.
    const payload = seal();
    for (const aad of [
      undefined,
      null,
      '',
      Buffer.alloc(0),
      Buffer.from('ANTHROPIC'),
      aadOf().toString('utf8'),
      new Uint8Array(aadOf()),
      Buffer.concat([aadOf(), Buffer.from('|extra')]),
      Buffer.from(aadOf().toString('utf8').replace('socialhub:v2', 'socialhub:v1')),
      aadOf({ purpose: 'another-purpose' }),
    ]) {
      const options = { purpose: PURPOSE, aad };
      expect(() => encryptBoundSecret(API_KEY, MASTER, options), String(aad)).toThrow(TypeError);
      expect(() => decryptBoundSecret(payload, MASTER, options), String(aad)).toThrow(TypeError);
    }
    expect(() => encryptBoundSecret(API_KEY, MASTER)).toThrow(TypeError);
    expect(() => decryptBoundSecret(payload, MASTER)).toThrow(TypeError);

    // A model builds these parts from its document (encryptedBoundSecretPlugin). A part that
    // is not set, or a scope that could be read in two ways, is refused there as well.
    const vaultSchema = () =>
      new mongoose.Schema({
        workspace: mongoose.Schema.Types.ObjectId,
        provider: String,
        region: String,
      });
    const vaultOptions = {
      path: 'first',
      purpose: PURPOSE,
      modelName: 'Vault',
      scopeFields: ['provider'],
    };
    const vault = vaultSchema();
    encryptedBoundSecretPlugin(vault, vaultOptions);
    encryptedBoundSecretPlugin(vault, {
      ...vaultOptions,
      path: 'second',
      scopeFields: ['provider', 'region'],
    });
    const [first, second] = vault.statics.secretFields();
    const doc = {
      workspace: new mongoose.Types.ObjectId(place().workspaceId),
      provider: 'ANTHROPIC',
      region: 'eu',
    };
    expect(first.aadFor(doc).equals(aadOf({ modelName: 'Vault', path: 'first' }))).toBe(true);
    expect(
      second
        .aadFor(doc)
        .equals(aadOf({ modelName: 'Vault', path: 'second', scope: 'ANTHROPIC.eu' })),
    ).toBe(true);
    for (const unset of [undefined, null]) {
      // Left to String(), a missing value would become the word "undefined" or "null".
      expect(() => first.aadFor({ ...doc, workspace: unset })).toThrow(TypeError);
      expect(() => first.aadFor({ ...doc, provider: unset })).toThrow(TypeError);
      expect(() => second.aadFor({ ...doc, region: unset })).toThrow(TypeError);
    }
    // "a.b" with "c" must not read like "a" with "b.c".
    expect(() => second.aadFor({ ...doc, provider: 'a.b', region: 'c' })).toThrow(TypeError);
    expect(() => second.aadFor({ ...doc, provider: 'a', region: 'b.c' })).toThrow(TypeError);

    // A model that declares its secret badly does not start.
    for (const wrong of [
      { path: 'nested.path' },
      { path: 'region' },
      { scopeFields: [] },
      { scopeFields: undefined },
      { scopeFields: ['missing'] },
      { purpose: 'a|b' },
      { purpose: undefined },
      { modelName: 'Two Words' },
    ]) {
      expect(
        () => encryptedBoundSecretPlugin(vaultSchema(), { ...vaultOptions, ...wrong }),
        JSON.stringify(wrong),
      ).toThrow(TypeError);
    }
    expect(() => encryptedBoundSecretPlugin(vault, vaultOptions)).toThrow(TypeError);
    expect(() =>
      encryptedBoundSecretPlugin(new mongoose.Schema({ provider: String }), vaultOptions),
    ).toThrow(TypeError);
  });

  it('a tampered ciphertext or auth tag is refused', () => {
    const payload = seal();
    expect(open(payload)).toBe(API_KEY);

    const changed = (part, value) => () => open({ ...payload, [part]: value });
    expect(changed('ciphertext', flipFirstBit(payload.ciphertext))).toThrow(NOT_AUTHENTIC);
    expect(changed('authTag', flipFirstBit(payload.authTag))).toThrow(NOT_AUTHENTIC);
    expect(changed('iv', flipFirstBit(payload.iv))).toThrow(NOT_AUTHENTIC);
    expect(() => open({ ...STORED_V2, ciphertext: flipFirstBit(STORED_V2.ciphertext) })).toThrow(
      NOT_AUTHENTIC,
    );

    const cut = bytesOf(payload.ciphertext).subarray(0, -1).toString('base64');
    expect(changed('ciphertext', cut)).toThrow(NOT_AUTHENTIC);

    // The start of the real tag. Node accepts a shortened GCM tag unless the length is fixed,
    // and four bytes can be guessed.
    const shortTag = bytesOf(payload.authTag).subarray(0, 4).toString('base64');
    expect(changed('authTag', shortTag)).toThrow(/authentication tag length/);

    // Parts of two genuine envelopes for the same place do not combine.
    const other = seal('sk-ant-test-OTHER-0123456789abcdefABCDEF');
    expect(changed('ciphertext', other.ciphertext)).toThrow(NOT_AUTHENTIC);
    expect(changed('authTag', other.authTag)).toThrow(NOT_AUTHENTIC);
    expect(changed('iv', other.iv)).toThrow(NOT_AUTHENTIC);
  });
});
