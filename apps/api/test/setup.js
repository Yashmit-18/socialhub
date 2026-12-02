import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, inject } from 'vitest';
import {
  connectDatabase,
  disconnectDatabase,
  setTransactionSupportForTests,
} from '../src/db/mongoose.js';
import { outbox } from '../src/lib/mailer.js';
import * as models from '../src/models/index.js';

/**
 * No test may reach the real Meta. Tests use a simulated Meta (setMetaTransportForTests); a
 * request that would still go to a Meta host is refused here, before it leaves this computer,
 * and the test that made it fails (afterEach below), even if the code under test treated the
 * refusal as an ordinary outage.
 *
 * The same holds for the AI providers (Anthropic, OpenAI, Google Gemini). Tests use a fake
 * provider (test/fakeAi.js, through setAiTransportForTests) or the simulated adapter, and a
 * request that would still go to a provider's host is refused and fails its test in the same
 * way. The one test that makes such a request on purpose finds the list of refused requests
 * in globalThis.__blockedAiRequests and empties it.
 */
const META_HOST = /(^|\.)(facebook\.com|instagram\.com|fbcdn\.net|fb\.com)$/i;
const AI_HOST = /(^|\.)(anthropic\.com|openai\.com|generativelanguage\.googleapis\.com)$/i;
const blockedMetaRequests = [];
const blockedAiRequests = [];
globalThis.__blockedAiRequests = blockedAiRequests;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
  const url = raw ? new URL(raw) : null;
  if (url && META_HOST.test(url.hostname)) {
    const request = `${init?.method ?? 'GET'} ${url.hostname}${url.pathname}`;
    blockedMetaRequests.push(request);
    return Promise.reject(new Error(`A test tried to reach the real Meta: ${request}`));
  }
  if (url && AI_HOST.test(url.hostname)) {
    // Without the query string: nothing that could be a key is kept or printed.
    const request = `${init?.method ?? 'GET'} ${url.hostname}${url.pathname}`;
    blockedAiRequests.push(request);
    return Promise.reject(new Error(`A test tried to reach a real AI provider: ${request}`));
  }
  return realFetch(input, init);
};

afterEach(() => {
  // Both lists are emptied before anything is thrown, so one test cannot fail the next one.
  const meta = blockedMetaRequests.splice(0);
  const ai = blockedAiRequests.splice(0);
  const problems = [];
  if (meta.length) {
    problems.push(`Real Meta requests were attempted (and blocked): ${meta.join(', ')}`);
  }
  if (ai.length) {
    problems.push(`Real AI provider requests were attempted (and blocked): ${ai.join(', ')}`);
  }
  if (problems.length) throw new Error(problems.join('; '));
});

beforeAll(async () => {
  await connectDatabase(inject('mongoUri'), {
    dbName: `socialhub_test_${randomUUID().slice(0, 8)}`,
  });
  // Unique/partial indexes are part of the behaviour under test; make sure they exist.
  await Promise.all(Object.values(models).map((Model) => Model.init()));
});

afterEach(async () => {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
  outbox.length = 0;
  setTransactionSupportForTests(true);
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDatabase();
});
