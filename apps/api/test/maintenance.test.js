// Database backups and encryption-key rotation (src/maintenance). Runs only against the
// throwaway in-memory test database; no real data, keys or tokens are involved.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config/env.js';
import {
  SECRET_PURPOSES,
  decryptBoundSecret,
  decryptSecret,
  encryptBoundSecret,
  encryptSecret,
  secretAad,
} from '../src/lib/crypto.js';
import {
  backupDatabase,
  restoreDatabase,
  verifyBackup,
} from '../src/maintenance/databaseBackup.js';
import {
  ENCRYPTED_SECRET_FIELDS,
  ENCRYPTED_TOKEN_MODELS,
  parseEncryptionKey,
  rotateTokenKey,
} from '../src/maintenance/tokenKeyRotation.js';
import { encryptedSecretSchema } from '../src/models/encryptedSecret.js';
import * as models from '../src/models/index.js';
import { AIProviderConfig, SocialAccount, SocialConnection } from '../src/models/index.js';

let dir;
let other;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'socialhub-backup-test-'));
});
afterEach(async () => {
  rmSync(dir, { recursive: true, force: true });
  if (other) await other.dropDatabase();
  other = null;
});

const db = () => mongoose.connection.db;
const emptyDatabase = () => {
  other = mongoose.connection.client.db(`socialhub_restore_${randomUUID().slice(0, 8)}`);
  return other;
};

describe('database backup and restore', () => {
  async function seed() {
    const id = new mongoose.Types.ObjectId();
    const when = new Date('2026-11-24T10:37:36.000Z');
    await db().collection('workspaces').insertOne({ _id: id, name: 'Acme', createdAt: when });
    await db()
      .collection('activitylogs')
      .insertMany([
        { workspace: id, action: 'a', at: when },
        { workspace: id, action: 'b', count: 2 },
      ]);
    return { id, when };
  }

  it('backs up every collection and restores it exactly into an empty database', async () => {
    const { id, when } = await seed();
    const manifest = await backupDatabase(db(), dir);
    const byName = Object.fromEntries(manifest.collections.map((c) => [c.name, c]));
    expect(byName.workspaces.count).toBe(1);
    expect(byName.activitylogs.count).toBe(2);
    expect(await verifyBackup(dir)).toEqual([]);

    const target = emptyDatabase();
    const { restored } = await restoreDatabase(target, dir);
    expect(restored).toMatchObject({ workspaces: 1, activitylogs: 2 });
    // ObjectIds and dates survive as their own types, not as strings.
    const workspace = await target.collection('workspaces').findOne({ _id: id });
    expect(workspace.createdAt).toBeInstanceOf(Date);
    expect(workspace.createdAt.getTime()).toBe(when.getTime());
    expect(await target.collection('activitylogs').countDocuments({ workspace: id })).toBe(2);
  });

  it('refuses to restore into a database that already has data, writing nothing', async () => {
    await seed();
    await backupDatabase(db(), dir);
    const target = emptyDatabase();
    await target.collection('activitylogs').insertOne({ existing: true });
    await expect(restoreDatabase(target, dir)).rejects.toThrow(/already has data \(activitylogs\)/);
    expect(await target.collection('workspaces').countDocuments()).toBe(0);
    expect(await target.collection('activitylogs').countDocuments()).toBe(1);
  });

  it('detects a damaged backup and restores nothing from it', async () => {
    await seed();
    await backupDatabase(db(), dir);
    const file = path.join(dir, 'activitylogs.jsonl');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"a"', '"x"'));
    expect(await verifyBackup(dir)).toEqual(['activitylogs.jsonl: checksum does not match']);
    const target = emptyDatabase();
    await expect(restoreDatabase(target, dir)).rejects.toThrow(/damaged/);
    expect(await target.collection('workspaces').countDocuments()).toBe(0);
  });

  it('rejects a manifest that points outside the backup folder', async () => {
    await seed();
    await backupDatabase(db(), dir);
    const manifestFile = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    manifest.collections[0].file = '../../outside.jsonl';
    writeFileSync(manifestFile, JSON.stringify(manifest));
    await expect(verifyBackup(dir)).rejects.toThrow(/Unexpected file name/);
  });
});

describe('encryption-key rotation', () => {
  const newKey = randomBytes(32);
  const tokenOf = (doc, key) => decryptSecret(doc.accessToken, key);

  async function storeToken(Model, plain, key = config.tokenEncryptionKey) {
    // A distinct externalId keeps raw test documents clear of the unique destination index.
    const { insertedId } = await Model.collection.insertOne({
      externalId: randomUUID(),
      accessToken: encryptSecret(plain, key),
    });
    return insertedId;
  }

  it('reports in a dry run and changes nothing', async () => {
    await storeToken(SocialConnection, 'user-token-1');
    await storeToken(SocialAccount, 'page-token-1');
    const before = await SocialAccount.collection.findOne({});
    const report = await rotateTokenKey({ currentKey: config.tokenEncryptionKey, newKey });
    expect(report.models.SocialConnection).toMatchObject({ tokens: 1, toRotate: 1, rotated: 0 });
    expect(report.models.SocialAccount).toMatchObject({ tokens: 1, toRotate: 1 });
    expect(await SocialAccount.collection.findOne({})).toEqual(before);
  });

  it('re-encrypts every token with the new key, verifies it, and can run again safely', async () => {
    const connId = await storeToken(SocialConnection, 'user-token-1');
    const pageId = await storeToken(SocialAccount, 'page-token-1');
    await SocialAccount.collection.insertOne({ externalId: randomUUID(), name: 'no token' });

    const report = await rotateTokenKey({
      currentKey: config.tokenEncryptionKey,
      newKey,
      apply: true,
    });
    expect(report.models.SocialConnection).toMatchObject({ rotated: 1, verifiedWithNewKey: 1 });
    expect(report.models.SocialAccount).toMatchObject({ rotated: 1, verifiedWithNewKey: 1 });
    expect(tokenOf(await SocialConnection.collection.findOne({ _id: connId }), newKey)).toBe(
      'user-token-1',
    );
    const page = await SocialAccount.collection.findOne({ _id: pageId });
    expect(tokenOf(page, newKey)).toBe('page-token-1');
    expect(() => tokenOf(page, config.tokenEncryptionKey)).toThrow();

    const again = await rotateTokenKey({
      currentKey: config.tokenEncryptionKey,
      newKey,
      apply: true,
    });
    expect(again.models.SocialAccount).toMatchObject({ alreadyNewKey: 1, rotated: 0 });
  });

  it('writes nothing when any token cannot be read with either key', async () => {
    const good = await storeToken(SocialConnection, 'user-token-1');
    const bad = await storeToken(SocialAccount, 'page-token-x', randomBytes(32));
    const before = await SocialConnection.collection.findOne({ _id: good });
    await expect(
      rotateTokenKey({ currentKey: config.tokenEncryptionKey, newKey, apply: true }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/1 token\(s\) cannot be read/),
      report: { models: { SocialAccount: { unreadableIds: [String(bad)] } } },
    });
    expect(await SocialConnection.collection.findOne({ _id: good })).toEqual(before);
  });

  it('refuses the same key and malformed keys', async () => {
    await expect(
      rotateTokenKey({ currentKey: config.tokenEncryptionKey, newKey: config.tokenEncryptionKey }),
    ).rejects.toThrow(/same as the current key/);
    expect(() => parseEncryptionKey('too-short', 'NEW_TOKEN_ENCRYPTION_KEY')).toThrow(
      /NEW_TOKEN_ENCRYPTION_KEY must be 32 bytes/,
    );
    expect(parseEncryptionKey(randomBytes(32).toString('base64')).length).toBe(32);
  });

  // AI provider keys (AIProviderConfig.apiKey) are encrypted with a key derived from the master
  // key and bound to their workspace and provider (lib/crypto.js, encryptBoundSecret).

  /** Shaped like provider keys, and not keys: no real key belongs in a test. */
  const AI_KEY = 'sk-ant-test-SECRET-0123456789abcdefABCDEF';
  const OTHER_AI_KEY = 'sk-test-SECRET-0123456789abcdefABCDEF';
  const purpose = SECRET_PURPOSES.AI_PROVIDER_KEY;
  const oid = () => new mongoose.Types.ObjectId();
  const aiAad = (workspace, provider) =>
    secretAad({
      purpose,
      workspaceId: String(workspace),
      modelName: 'AIProviderConfig',
      path: 'apiKey',
      scope: provider,
    });
  /** Opens a stored provider key as the app does once TOKEN_ENCRYPTION_KEY is `key`. */
  const aiKeyOf = (doc, key) =>
    decryptBoundSecret(doc.apiKey, key, { purpose, aad: aiAad(doc.workspace, doc.provider) });
  const aiConfig = (id) => AIProviderConfig.collection.findOne({ _id: id });
  const allAiConfigs = () => AIProviderConfig.collection.find({}).sort({ _id: 1 }).toArray();
  /** How AES-GCM refuses a wrong key or a secret that was written for another place. */
  const NOT_AUTHENTIC = /unable to authenticate data/;

  /** Saves a provider key the way the API does: through the model, which encrypts it. */
  async function storeAiKey(plain, { workspace = oid(), provider = 'ANTHROPIC' } = {}) {
    const person = oid();
    const doc = new AIProviderConfig({
      workspace,
      provider,
      keyLast4: plain.slice(-4),
      consent: { acceptedBy: person, acceptedAt: new Date() },
      keySetBy: person,
      keySetAt: new Date(),
    });
    doc.setSecret('apiKey', plain);
    await doc.save();
    return doc._id;
  }

  it('rotates an AI provider key to the new master key and keeps it bound to its workspace', async () => {
    const workspace = oid();
    const id = await storeAiKey(AI_KEY, { workspace });
    const openAiId = await storeAiKey(OTHER_AI_KEY, { workspace, provider: 'OPENAI' });
    const connId = await storeToken(SocialConnection, 'user-token-1');
    const before = await aiConfig(id);
    expect(aiKeyOf(before, config.tokenEncryptionKey)).toBe(AI_KEY);

    const report = await rotateTokenKey({
      currentKey: config.tokenEncryptionKey,
      newKey,
      apply: true,
    });
    expect(report.models.AIProviderConfig).toEqual({
      tokens: 2,
      toRotate: 2,
      alreadyNewKey: 0,
      unreadable: 0,
      unreadableIds: [],
      rotated: 2,
      changedMeanwhile: 0,
      verifiedWithNewKey: 2,
    });
    expect(report.models.SocialConnection).toMatchObject({ rotated: 1, verifiedWithNewKey: 1 });

    // Only the envelope changed, and it is still a bound one.
    const after = await aiConfig(id);
    expect({ ...after, apiKey: null }).toEqual({ ...before, apiKey: null });
    expect(after.apiKey.ciphertext).not.toBe(before.apiKey.ciphertext);
    expect(Object.keys(after.apiKey).sort()).toEqual(['authTag', 'ciphertext', 'iv', 'keyVersion']);
    expect(after.apiKey.keyVersion).toBe(2);

    // It opens with the new master key and no longer with the old one ...
    expect(aiKeyOf(after, newKey)).toBe(AI_KEY);
    expect(() => aiKeyOf(after, config.tokenEncryptionKey)).toThrow(NOT_AUTHENTIC);
    // ... still for its own workspace and provider only ...
    expect(() => aiKeyOf({ ...after, workspace: oid() }, newKey)).toThrow(NOT_AUTHENTIC);
    expect(() => aiKeyOf({ ...after, provider: 'OPENAI' }, newKey)).toThrow(NOT_AUTHENTIC);
    // ... and not the way a Meta token does: the new master key itself does not open it.
    expect(() => decryptSecret(after.apiKey, newKey)).toThrow(NOT_AUTHENTIC);
    expect(aiKeyOf(await aiConfig(openAiId), newKey)).toBe(OTHER_AI_KEY);
    expect(tokenOf(await SocialConnection.collection.findOne({ _id: connId }), newKey)).toBe(
      'user-token-1',
    );

    // The report holds counts and ids, never a key or an envelope.
    const printed = JSON.stringify(report);
    for (const secret of [
      AI_KEY,
      OTHER_AI_KEY,
      before.apiKey.ciphertext,
      after.apiKey.ciphertext,
      after.apiKey.authTag,
      newKey.toString('base64'),
      config.tokenEncryptionKey.toString('base64'),
    ]) {
      expect(printed).not.toContain(secret);
    }

    // A second run finds everything on the new key and writes nothing.
    const again = await rotateTokenKey({
      currentKey: config.tokenEncryptionKey,
      newKey,
      apply: true,
    });
    expect(again.models.AIProviderConfig).toMatchObject({
      toRotate: 0,
      alreadyNewKey: 2,
      rotated: 0,
      verifiedWithNewKey: 2,
    });
    expect(await aiConfig(id)).toEqual(after);
  });

  it('reports AI provider keys in a dry run and changes nothing', async () => {
    const id = await storeAiKey(AI_KEY);
    await storeAiKey(OTHER_AI_KEY, { provider: 'GEMINI' });
    await storeToken(SocialAccount, 'page-token-1');
    const before = await allAiConfigs();

    const report = await rotateTokenKey({ currentKey: config.tokenEncryptionKey, newKey });
    expect(report.apply).toBe(false);
    // The script prints one line per entry: the AI keys come after the two kinds of token.
    expect(Object.keys(report.models)).toEqual([
      'SocialConnection',
      'SocialAccount',
      'AIProviderConfig',
    ]);
    expect(report.models.AIProviderConfig).toEqual({
      tokens: 2,
      toRotate: 2,
      alreadyNewKey: 0,
      unreadable: 0,
      unreadableIds: [],
      rotated: 0,
      changedMeanwhile: 0,
      verifiedWithNewKey: 0,
    });
    expect(report.models.SocialAccount).toMatchObject({ tokens: 1, toRotate: 1 });

    expect(await allAiConfigs()).toEqual(before);
    expect(aiKeyOf(await aiConfig(id), config.tokenEncryptionKey)).toBe(AI_KEY);
    const printed = JSON.stringify(report);
    for (const secret of [AI_KEY, OTHER_AI_KEY, ...before.map((doc) => doc.apiKey.ciphertext)]) {
      expect(printed).not.toContain(secret);
    }
  });

  it('writes nothing when an AI provider key cannot be read with either key', async () => {
    const goodToken = await storeToken(SocialConnection, 'user-token-1');
    const goodKey = await storeAiKey(AI_KEY);
    const readableEnvelope = (await aiConfig(goodKey)).apiKey;

    const unreadable = [];
    const insertUnreadable = async (fields) => {
      const { insertedId } = await AIProviderConfig.collection.insertOne(fields);
      unreadable.push(String(insertedId));
    };
    // Encrypted under a master key that is neither the current nor the new one.
    const lost = oid();
    await insertUnreadable({
      workspace: lost,
      provider: 'OPENAI',
      apiKey: encryptBoundSecret(OTHER_AI_KEY, randomBytes(32), {
        purpose,
        aad: aiAad(lost, 'OPENAI'),
      }),
    });
    // A readable envelope copied into another workspace's document: it is bound elsewhere.
    await insertUnreadable({ workspace: oid(), provider: 'ANTHROPIC', apiKey: readableEnvelope });
    // An envelope of the kind that protects Meta tokens, where a bound one belongs.
    await insertUnreadable({
      workspace: oid(),
      provider: 'GEMINI',
      apiKey: encryptSecret(AI_KEY, config.tokenEncryptionKey),
    });
    // A document that no longer says which provider its key is for.
    const orphan = oid();
    await insertUnreadable({
      workspace: orphan,
      apiKey: encryptBoundSecret(AI_KEY, config.tokenEncryptionKey, {
        purpose,
        aad: aiAad(orphan, 'ANTHROPIC'),
      }),
    });
    const tokenBefore = await SocialConnection.collection.findOne({ _id: goodToken });
    const configsBefore = await allAiConfigs();

    const error = await rotateTokenKey({
      currentKey: config.tokenEncryptionKey,
      newKey,
      apply: true,
    }).catch((err) => err);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(
      '4 token(s) cannot be read with the current or the new key. Nothing was changed.',
    );
    expect(error.report.models.AIProviderConfig).toMatchObject({
      tokens: 5,
      toRotate: 1,
      alreadyNewKey: 0,
      unreadable: 4,
      rotated: 0,
      verifiedWithNewKey: 0,
    });
    expect([...error.report.models.AIProviderConfig.unreadableIds].sort()).toEqual(
      [...unreadable].sort(),
    );
    expect(error.report.models.SocialConnection).toMatchObject({ toRotate: 1, rotated: 0 });

    // Not even the secrets that could be read were touched.
    expect(await SocialConnection.collection.findOne({ _id: goodToken })).toEqual(tokenBefore);
    expect(await allAiConfigs()).toEqual(configsBefore);
    expect(aiKeyOf(await aiConfig(goodKey), config.tokenEncryptionKey)).toBe(AI_KEY);

    // The error says which documents, never what they hold.
    expect(error.cause).toBeUndefined();
    const printed = JSON.stringify({ message: error.message, report: error.report });
    for (const secret of [
      AI_KEY,
      OTHER_AI_KEY,
      ...configsBefore.map((doc) => doc.apiKey.ciphertext),
    ]) {
      expect(printed).not.toContain(secret);
    }

    // A dry run reports the same documents instead of failing.
    const dryRun = await rotateTokenKey({ currentKey: config.tokenEncryptionKey, newKey });
    expect(dryRun.unreadable).toBe(4);
    expect(await allAiConfigs()).toEqual(configsBefore);
  });

  it('every encrypted field of every model is registered for rotation', async () => {
    /** Every path of a schema, however deep it sits in sub-documents. */
    const pathsOf = (schema, prefix = '') => {
      const paths = [];
      schema.eachPath((name, type) => {
        if (type.schema) paths.push(...pathsOf(type.schema, `${prefix}${name}.`));
        else paths.push(prefix + name);
      });
      return paths;
    };
    // An envelope is recognised by its ciphertext, wherever it sits and however it was declared.
    const inSchemas = Object.values(models).flatMap((Model) =>
      pathsOf(Model.schema)
        .filter((path) => path.endsWith('.ciphertext'))
        .map((path) => `${Model.modelName}.${path.slice(0, -'.ciphertext'.length)}`),
    );
    const registered = ENCRYPTED_SECRET_FIELDS.map(
      (field) => `${field.model.modelName}.${field.path}`,
    );
    expect([...inSchemas].sort()).toEqual([...registered].sort());
    expect(registered).toEqual(
      expect.arrayContaining([
        'SocialConnection.accessToken',
        'SocialAccount.accessToken',
        'AIProviderConfig.apiKey',
      ]),
    );
    expect(ENCRYPTED_TOKEN_MODELS).toHaveLength(2);
    expect(ENCRYPTED_TOKEN_MODELS[0] === SocialConnection).toBe(true);
    expect(ENCRYPTED_TOKEN_MODELS[1] === SocialAccount).toBe(true);

    for (const field of ENCRYPTED_SECRET_FIELDS) {
      const name = `${field.model.modelName}.${field.path}`;
      const schemaType = field.model.schema.path(field.path);
      // The shared envelope, never loaded unless a query asks for it.
      expect(schemaType.schema === encryptedSecretSchema, name).toBe(true);
      expect(schemaType.options.select, name).toBe(false);
      expect(['RAW', 'BOUND'], name).toContain(field.kind);
      if (field.kind !== 'BOUND') continue;
      // A bound field names its own model and path in what the secret is bound to.
      const doc = Object.fromEntries(
        field.aadFields.map((key) => [key, key === 'workspace' ? oid() : 'SCOPE']),
      );
      const scope = field.aadFields.slice(1).fill('SCOPE').join('.');
      expect(field.aadFor(doc).toString('utf8'), name).toBe(
        `socialhub:v2|${field.purpose}|${doc.workspace}|${field.model.modelName}|${field.path}|${scope}`,
      );
      expect(() => field.aadFor({ ...doc, workspace: undefined }), name).toThrow(TypeError);
    }

    const dryRun = (options) =>
      rotateTokenKey({ currentKey: config.tokenEncryptionKey, newKey, ...options });
    const pageId = await storeToken(SocialAccount, 'page-token-1');
    await storeAiKey(AI_KEY);

    // The earlier way to choose, a list of models, still means their access tokens only.
    const tokensOnly = await dryRun({ models: [SocialAccount] });
    expect(Object.keys(tokensOnly.models)).toEqual(['SocialAccount']);
    expect(tokensOnly.models.SocialAccount).toMatchObject({ tokens: 1, toRotate: 1 });

    // A second encrypted field on one model is reported under a name of its own.
    await SocialAccount.collection.updateOne(
      { _id: pageId },
      { $set: { backupToken: encryptSecret('page-token-2', config.tokenEncryptionKey) } },
    );
    const accessToken = { model: SocialAccount, path: 'accessToken', kind: 'RAW' };
    const backupToken = { model: SocialAccount, path: 'backupToken', kind: 'RAW' };
    const twoFields = await dryRun({ fields: [accessToken, backupToken] });
    expect(Object.keys(twoFields.models)).toEqual(['SocialAccount', 'SocialAccount.backupToken']);
    expect(twoFields.models['SocialAccount.backupToken']).toMatchObject({ tokens: 1, toRotate: 1 });

    // A list that names a field twice, or in a way that cannot be re-encrypted, is refused
    // before anything is read or written.
    const before = await SocialAccount.collection.findOne({ _id: pageId });
    await expect(dryRun({ apply: true, fields: [accessToken, accessToken] })).rejects.toThrow(
      /listed twice/,
    );
    await expect(
      dryRun({ apply: true, fields: [{ ...accessToken, kind: 'PLAIN' }] }),
    ).rejects.toThrow(/can re-encrypt/);
    await expect(
      dryRun({ apply: true, fields: [{ model: AIProviderConfig, path: 'apiKey', kind: 'BOUND' }] }),
    ).rejects.toThrow(/can re-encrypt/);
    expect(await SocialAccount.collection.findOne({ _id: pageId })).toEqual(before);
  });
});
