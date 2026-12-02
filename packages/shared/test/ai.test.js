import { describe, expect, it } from 'vitest';
import {
  AI_EXECUTION_STATUS,
  AI_LIMITS,
  AI_PROVIDERS,
  AI_PROVIDER_LABELS,
  AI_PROVIDER_LIST,
  AI_PROVIDER_SLUGS,
  aiApiKeySchema,
  aiCurrentPeriod,
  aiExecutionQuerySchema,
  aiModelIdSchema,
  aiPeriodSchema,
  aiProviderFromSlug,
  aiProviderParamsSchema,
  aiProviderSlugSchema,
  aiUsageQuerySchema,
  fieldErrorsFromIssues,
  removeAiProviderKeySchema,
  saveAiProviderKeySchema,
  testAiProviderSchema,
  updateAiProviderSchema,
} from '../src/index.js';

/** Shaped like a provider key, and not one: no real key belongs in a test. */
const KEY = 'sk-test-SECRET-0123456789abcdefABCDEF';
const ID = '507f1f77bcf86cd799439011';
const valid = { apiKey: KEY, password: 'correct horse 1', acknowledgeDataSharing: true };

/** `{ field: message }` as a form or the API would show it; `{}` when the value is accepted. */
const fieldErrors = (schema, value) => fieldErrorsFromIssues(schema.safeParse(value).error?.issues);

describe('AI providers', () => {
  it('maps every provider to a URL slug and back, and rejects unknown slugs', () => {
    expect(AI_PROVIDER_LIST).toEqual(['ANTHROPIC', 'OPENAI', 'GEMINI']);
    expect(Object.values(AI_PROVIDERS)).toEqual(AI_PROVIDER_LIST);
    expect(AI_PROVIDER_SLUGS).toEqual({
      ANTHROPIC: 'anthropic',
      OPENAI: 'openai',
      GEMINI: 'gemini',
    });
    expect(AI_PROVIDER_LABELS).toEqual({
      ANTHROPIC: 'Anthropic',
      OPENAI: 'OpenAI',
      GEMINI: 'Google Gemini',
    });
    for (const provider of AI_PROVIDER_LIST) {
      const slug = AI_PROVIDER_SLUGS[provider];
      expect(aiProviderFromSlug(slug)).toBe(provider);
      expect(aiProviderSlugSchema.parse(slug)).toBe(slug);
      // The params of a route also carry the workspace id; only the provider is taken from them.
      expect(aiProviderParamsSchema.parse({ workspaceId: ID, provider: slug })).toEqual({
        provider: slug,
      });
    }

    // A slug is exact: not the stored value, not another spelling, not an inherited object key.
    for (const unknown of [
      'mistral',
      'ANTHROPIC',
      'Anthropic',
      ' openai',
      'google',
      '',
      'constructor',
      '__proto__',
      'toString',
      undefined,
      null,
      1,
    ]) {
      expect(aiProviderFromSlug(unknown)).toBeNull();
      expect(aiProviderSlugSchema.safeParse(unknown).success).toBe(false);
    }
    expect(fieldErrors(aiProviderParamsSchema, { workspaceId: ID, provider: 'mistral' })).toEqual({
      provider: 'Unknown AI provider',
    });
    expect(fieldErrors(aiProviderParamsSchema, { workspaceId: ID })).toEqual({
      provider: 'Unknown AI provider',
    });
  });

  it('accepts a key only with the acknowledgement set to true and a password', () => {
    expect(saveAiProviderKeySchema.parse(valid)).toEqual(valid);

    for (const acknowledgeDataSharing of [false, undefined, null, 'true', 1]) {
      expect(fieldErrors(saveAiProviderKeySchema, { ...valid, acknowledgeDataSharing })).toEqual({
        acknowledgeDataSharing: 'Confirm that you understand what is sent to the provider',
      });
    }

    expect(fieldErrors(saveAiProviderKeySchema, { ...valid, password: '' })).toEqual({
      password: 'Password is required',
    });
    for (const password of [undefined, null, 42, 'p'.repeat(1025)]) {
      expect(Object.keys(fieldErrors(saveAiProviderKeySchema, { ...valid, password }))).toEqual([
        'password',
      ]);
    }

    expect(
      fieldErrors(saveAiProviderKeySchema, { password: 'pw', acknowledgeDataSharing: true }),
    ).toEqual({ apiKey: 'API key is required' });

    // Nothing else travels with a key: the provider is in the URL, and there are no operators.
    for (const extra of [{ provider: 'OPENAI' }, { defaultModel: 'model-a' }, { $set: {} }]) {
      expect(saveAiProviderKeySchema.safeParse({ ...valid, ...extra }).success).toBe(false);
    }

    // Removing a key asks for the password as well, and for nothing else.
    expect(removeAiProviderKeySchema.parse({ password: 'pw' })).toEqual({ password: 'pw' });
    expect(fieldErrors(removeAiProviderKeySchema, { password: '' })).toEqual({
      password: 'Password is required',
    });
    for (const bad of [{}, { password: 'pw', apiKey: KEY }, { password: 'pw', force: true }]) {
      expect(removeAiProviderKeySchema.safeParse(bad).success).toBe(false);
    }
  });

  it('rejects keys that are too short, too long or contain spaces or line breaks', () => {
    const message = (apiKey) => fieldErrors(saveAiProviderKeySchema, { ...valid, apiKey }).apiKey;

    expect(AI_LIMITS).toMatchObject({ API_KEY_MIN: 20, API_KEY_MAX: 512 });
    expect(message('k'.repeat(AI_LIMITS.API_KEY_MIN - 1))).toBe(
      'This does not look like an API key',
    );
    expect(message('k'.repeat(AI_LIMITS.API_KEY_MAX + 1))).toBe('This key is too long');
    // The bounds themselves are accepted.
    expect(message('k'.repeat(AI_LIMITS.API_KEY_MIN))).toBeUndefined();
    expect(message('k'.repeat(AI_LIMITS.API_KEY_MAX))).toBeUndefined();

    for (const apiKey of [
      'sk-test SECRET-0123456789abcdef',
      'sk-test\nSECRET-0123456789abcdef',
      'sk-test\r\nSECRET-0123456789abcdef',
      'sk-test\tSECRET-0123456789abcdef',
      // Not printable ASCII either: a non-breaking space, a control character, an accent.
      'sk-test SECRET-0123456789abcdef',
      'sk-test\u0000SECRET-0123456789abcdef',
      'sk-tést-SECRET-0123456789abcdef',
    ]) {
      expect(message(apiKey)).toBe('The key must not contain spaces or line breaks');
    }

    // Not a string at all (a number, a list, a query operator).
    for (const apiKey of [undefined, null, 1234567890, ['k'.repeat(30)], { $gt: '' }]) {
      expect(message(apiKey)).toBe('API key is required');
    }
  });

  it('trims a pasted key', () => {
    for (const pasted of [`  ${KEY}`, `${KEY}\n`, `\t${KEY} \r\n`]) {
      expect(aiApiKeySchema.parse(pasted)).toBe(KEY);
      expect(saveAiProviderKeySchema.parse({ ...valid, apiKey: pasted }).apiKey).toBe(KEY);
    }

    // The length is judged after trimming, in both directions.
    const longest = 'k'.repeat(AI_LIMITS.API_KEY_MAX);
    expect(aiApiKeySchema.parse(`  ${longest}\n`)).toBe(longest);
    expect(aiApiKeySchema.safeParse(`${' '.repeat(30)}short`).success).toBe(false);
    expect(aiApiKeySchema.safeParse(' '.repeat(30)).success).toBe(false);

    // Only the key is trimmed. The password is compared exactly as it was typed.
    expect(saveAiProviderKeySchema.parse({ ...valid, password: ' pw ' }).password).toBe(' pw ');
  });

  it('refuses an update that carries a key or no field at all', () => {
    for (const body of [
      { apiKey: KEY },
      { defaultModel: 'model-a', apiKey: KEY },
      { enabled: true, key: KEY },
      { keyLast4: 'CDEF' },
      { status: 'VALID' },
    ]) {
      expect(updateAiProviderSchema.safeParse(body).success).toBe(false);
    }
    expect(fieldErrors(updateAiProviderSchema, {})).toEqual({
      _root: 'Provide at least one field to update',
    });

    // The two fields that can be changed, alone or together.
    expect(updateAiProviderSchema.parse({ enabled: false })).toEqual({ enabled: false });
    expect(updateAiProviderSchema.parse({ defaultModel: 'model-a', enabled: true })).toEqual({
      defaultModel: 'model-a',
      enabled: true,
    });
    expect(updateAiProviderSchema.safeParse({ enabled: 'false' }).success).toBe(false);
  });

  it('accepts null to clear the default model and rejects malformed model ids', () => {
    expect(updateAiProviderSchema.parse({ defaultModel: null })).toEqual({ defaultModel: null });

    // The shapes providers use: dashes, dots, dates, and colons in fine-tuned model ids.
    for (const id of [
      'claude-sonnet-4-5-20250929',
      'gpt-4o-mini-2024-07-18',
      'gemini-2.5-flash',
      'ft:gpt-4o-mini-2024-07-18:acme::AbC123',
      'A.b_c-1',
      'm'.repeat(AI_LIMITS.MODEL_ID_MAX),
    ]) {
      expect(aiModelIdSchema.parse(id)).toBe(id);
      expect(updateAiProviderSchema.parse({ defaultModel: id })).toEqual({ defaultModel: id });
      expect(testAiProviderSchema.parse({ model: id })).toEqual({ model: id });
    }
    expect(aiModelIdSchema.parse('  model-a\n')).toBe('model-a');

    expect(fieldErrors(updateAiProviderSchema, { defaultModel: '   ' })).toEqual({
      defaultModel: 'Choose a model',
    });
    for (const id of [
      'has space',
      'models/gemini-2.5-flash',
      '../secrets',
      'https://example.com/model',
      '-leading',
      '.leading',
      ':leading',
      'modèle',
      'a\nb',
      'a;b',
      'a$b',
    ]) {
      expect(fieldErrors(updateAiProviderSchema, { defaultModel: id })).toEqual({
        defaultModel: 'This model id is not valid',
      });
      expect(fieldErrors(testAiProviderSchema, { model: id })).toEqual({
        model: 'This model id is not valid',
      });
    }
    for (const id of ['m'.repeat(AI_LIMITS.MODEL_ID_MAX + 1), 5, {}, ['model-a']]) {
      expect(updateAiProviderSchema.safeParse({ defaultModel: id }).success).toBe(false);
      expect(testAiProviderSchema.safeParse({ model: id }).success).toBe(false);
    }

    // A connection test may leave the model out (the default model is tested then), but it
    // cannot clear anything and takes no other field, least of all a prompt.
    expect(testAiProviderSchema.parse({})).toEqual({});
    expect(testAiProviderSchema.safeParse({ model: null }).success).toBe(false);
    expect(testAiProviderSchema.safeParse({ model: 'model-a', prompt: 'Hello' }).success).toBe(
      false,
    );
  });

  it('parses usage and execution queries with defaults and refuses unknown keys', () => {
    expect(aiUsageQuerySchema.parse({})).toEqual({});
    expect(aiUsageQuerySchema.parse({ period: '2026-11' })).toEqual({ period: '2026-11' });
    for (const period of [
      '2026-13',
      '2026-00',
      '2026-1',
      '26-11',
      '2026-11-30',
      ' 2026-11',
      '2026/11',
      'november',
      '',
    ]) {
      expect(fieldErrors(aiUsageQuerySchema, { period })).toEqual({
        period: 'Use a month like 2026-11',
      });
    }
    expect(aiUsageQuerySchema.safeParse({ period: '2026-11', provider: 'OPENAI' }).success).toBe(
      false,
    );

    expect(AI_LIMITS.EXECUTIONS_PAGE_MAX).toBe(100);
    expect(Object.values(AI_EXECUTION_STATUS)).toEqual(['SUCCEEDED', 'FAILED']);
    expect(aiExecutionQuerySchema.parse({})).toEqual({ limit: 20 });
    // A query string only holds text: the page size and the flag arrive as strings.
    expect(
      aiExecutionQuerySchema.parse({
        cursor: ID,
        limit: '100',
        provider: 'OPENAI',
        status: 'FAILED',
        simulated: 'true',
      }),
    ).toEqual({ cursor: ID, limit: 100, provider: 'OPENAI', status: 'FAILED', simulated: true });
    expect(aiExecutionQuerySchema.parse({ simulated: 'false' })).toEqual({
      limit: 20,
      simulated: false,
    });
    for (const bad of [
      { limit: '0' },
      { limit: '101' },
      { limit: '1.5' },
      { limit: 'many' },
      { cursor: 'nope' },
      // The filter takes the stored value, not the URL slug.
      { provider: 'openai' },
      { provider: 'MISTRAL' },
      { status: 'RUNNING' },
      { simulated: 'yes' },
      { simulated: '1' },
      { workspace: ID },
      { page: '2' },
      { source: 'CONNECTION_TEST' },
    ]) {
      expect(aiExecutionQuerySchema.safeParse(bad).success).toBe(false);
    }
  });

  it('gives the current period as a UTC month', () => {
    expect(aiCurrentPeriod(new Date('2026-11-30T23:59:59.999Z'))).toBe('2026-11');
    expect(aiCurrentPeriod(new Date('2026-12-01T00:00:00.000Z'))).toBe('2026-12');
    expect(aiCurrentPeriod(new Date('2027-01-01T00:00:00.000Z'))).toBe('2027-01');
    // UTC decides, not the clock on the wall: half past midnight on 1 December in India is
    // still November, and the evening of 31 October in New York is already November.
    expect(aiCurrentPeriod(new Date('2026-12-01T00:30:00+05:30'))).toBe('2026-11');
    expect(aiCurrentPeriod(new Date('2026-10-31T20:00:00-04:00'))).toBe('2026-11');

    // Without an argument it is the month of now, in the form the usage query accepts.
    const before = new Date().toISOString().slice(0, 7);
    const current = aiCurrentPeriod();
    const after = new Date().toISOString().slice(0, 7);
    expect([before, after]).toContain(current);
    expect(aiPeriodSchema.parse(current)).toBe(current);
    expect(aiUsageQuerySchema.parse({ period: current })).toEqual({ period: current });
  });
});
