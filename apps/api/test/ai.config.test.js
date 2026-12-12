import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { AI_LIMITS, AI_MODES } from '@socialhub/shared';
import { config, loadConfig } from '../src/config/env.js';
import { LOG_REDACTION } from '../src/config/logger.js';
import {
  aiSettings,
  isAiEnabled,
  isAiSimulated,
  setAiSettingsForTests,
} from '../src/integrations/ai/settings.js';

/**
 * The server side of the AI switch: AI_MODE and its two limits (config/env.js), the seam the
 * rest of the code reads them through (integrations/ai/settings.js), and what the logger
 * blanks out (config/logger.js). No AI provider, no saved key and no database row is involved.
 */

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = {
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

/** Shaped like a provider key, and not one: no real key belongs in a test. */
const KEY = 'sk-ant-test-SECRET-0123456789abcdefABCDEF';
const BEARER = `Bearer ${KEY}`;

/** Config is read when a module is imported, so another NODE_ENV needs a fresh process. */
const runInApi = (script, env) =>
  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: apiDir,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 30_000,
  });

afterEach(() => {
  setAiSettingsForTests();
});

describe('AI is never on by default', () => {
  it('AI is off unless AI_MODE says otherwise, and only the three lower-case values are accepted', () => {
    expect(loadConfig(base).ai.mode).toBe(AI_MODES.DISABLED);
    expect(loadConfig({ ...base, AI_MODE: '' }).ai.mode).toBe(AI_MODES.DISABLED);
    expect(loadConfig({ ...base, AI_MODE: 'disabled' }).ai.mode).toBe(AI_MODES.DISABLED);
    expect(loadConfig({ ...base, AI_MODE: 'simulated' }).ai.mode).toBe(AI_MODES.SIMULATED);
    expect(loadConfig({ ...base, AI_MODE: 'live' }).ai.mode).toBe(AI_MODES.LIVE);
    for (const value of [
      'LIVE',
      'Live',
      'SIMULATED',
      'DISABLED',
      'real',
      'production',
      'enabled',
      'true',
      'on',
      '1',
      ' live',
    ]) {
      expect(() => loadConfig({ ...base, AI_MODE: value })).toThrow(/AI_MODE/);
    }

    // A provider key in the environment neither switches AI on nor is read: keys are saved per
    // workspace in the app, and the server holds only the switch and its two limits.
    const withKeys = loadConfig({
      ...base,
      ANTHROPIC_API_KEY: KEY,
      OPENAI_API_KEY: KEY,
      GEMINI_API_KEY: KEY,
      GOOGLE_API_KEY: KEY,
    });
    expect(withKeys.ai).toEqual({
      mode: 'DISABLED',
      requestTimeoutMs: 60_000,
      maxOutputTokens: 2048,
      imageModel: 'gemini-3.1-flash-lite-image',
      imagesPerDay: 60,
      imageProvider: 'auto',
      openaiImageModel: 'gpt-image-2.6-sunburst',
      imageTimeoutMs: 180_000,
    });
    expect(JSON.stringify(withKeys)).not.toContain(KEY);
    expect(Object.isFrozen(withKeys.ai)).toBe(true);
  });

  it('refuses AI_MODE=simulated in production', () => {
    const production = { ...base, NODE_ENV: 'production' };
    expect(() => loadConfig({ ...production, AI_MODE: 'simulated' })).toThrow(
      'Invalid environment configuration: AI_MODE=simulated is for development only and cannot be used in production',
    );
    // Off and live are both fine in production; off stays the default there too.
    expect(loadConfig(production).ai.mode).toBe('DISABLED');
    expect(loadConfig({ ...production, AI_MODE: 'disabled' }).ai.mode).toBe('DISABLED');
    expect(loadConfig({ ...production, AI_MODE: 'live' }).ai.mode).toBe('LIVE');
    // Simulation is for development and tests.
    for (const NODE_ENV of ['development', 'test']) {
      expect(loadConfig({ ...base, NODE_ENV, AI_MODE: 'simulated' }).ai.mode).toBe('SIMULATED');
    }
  });

  it('bounds the request timeout and the output-token cap', () => {
    const ai = (extra) => loadConfig({ ...base, ...extra }).ai;
    expect(ai({})).toMatchObject({ requestTimeoutMs: 60_000, maxOutputTokens: 2048 });

    expect(ai({ AI_REQUEST_TIMEOUT_MS: '5000' }).requestTimeoutMs).toBe(5000);
    expect(ai({ AI_REQUEST_TIMEOUT_MS: '120000' }).requestTimeoutMs).toBe(120_000);
    for (const value of ['4999', '120001', '0', '-1', '30000.5', 'soon']) {
      expect(() => ai({ AI_REQUEST_TIMEOUT_MS: value })).toThrow(/AI_REQUEST_TIMEOUT_MS/);
    }

    expect(ai({ AI_MAX_OUTPUT_TOKENS: '256' }).maxOutputTokens).toBe(256);
    expect(ai({ AI_MAX_OUTPUT_TOKENS: '32000' }).maxOutputTokens).toBe(32_000);
    for (const value of ['255', '32001', '0', '-1', '1024.5', 'many']) {
      expect(() => ai({ AI_MAX_OUTPUT_TOKENS: value })).toThrow(/AI_MAX_OUTPUT_TOKENS/);
    }
    // The lowest cap a server can set still leaves room for the connection test's own cap.
    expect(ai({ AI_MAX_OUTPUT_TOKENS: '256' }).maxOutputTokens).toBeGreaterThanOrEqual(
      AI_LIMITS.CONNECTION_TEST_MAX_OUTPUT_TOKENS,
    );

    // A blank line in .env means "use the default", as for every other setting.
    expect(ai({ AI_REQUEST_TIMEOUT_MS: '', AI_MAX_OUTPUT_TOKENS: '' })).toMatchObject({
      requestTimeoutMs: 60_000,
      maxOutputTokens: 2048,
    });
  });

  it('real publishing or analytics do not switch AI on, and AI does not switch them on', () => {
    expect(loadConfig({ ...base, PUBLISHING_MODE: 'live' }).ai.mode).toBe('DISABLED');
    expect(loadConfig({ ...base, ANALYTICS_MODE: 'live' }).ai.mode).toBe('DISABLED');
    expect(
      loadConfig({ ...base, PUBLISHING_MODE: 'simulated', ANALYTICS_MODE: 'simulated' }).ai.mode,
    ).toBe('DISABLED');

    for (const AI_MODE of ['live', 'simulated']) {
      const withAi = loadConfig({ ...base, AI_MODE });
      expect(withAi.publishing.mode).toBe('DISABLED');
      expect(withAi.analytics.mode).toBe('DISABLED');
    }
  });

  it('the test environment itself starts with AI disabled', () => {
    setAiSettingsForTests();
    // vitest.config.js sets no AI_* variable on purpose, so these are the defaults.
    expect(config.ai).toEqual({
      mode: 'DISABLED',
      requestTimeoutMs: 60_000,
      maxOutputTokens: 2048,
      imageModel: 'gemini-3.1-flash-lite-image',
      imagesPerDay: 60,
      imageProvider: 'auto',
      openaiImageModel: 'gpt-image-2.6-sunburst',
      imageTimeoutMs: 180_000,
    });
    expect(aiSettings()).toBe(config.ai);
    expect(isAiEnabled()).toBe(false);
    expect(isAiSimulated()).toBe(false);
  });

  it('refuses the settings override outside the test environment', () => {
    // In tests the override applies on top of config.ai, a second one replaces the first, and
    // passing nothing puts config.ai back.
    setAiSettingsForTests({ mode: 'LIVE', maxOutputTokens: 512 });
    expect(aiSettings()).toEqual({
      mode: 'LIVE',
      requestTimeoutMs: 60_000,
      maxOutputTokens: 512,
      imageModel: 'gemini-3.1-flash-lite-image',
      imagesPerDay: 60,
      imageProvider: 'auto',
      openaiImageModel: 'gpt-image-2.6-sunburst',
      imageTimeoutMs: 180_000,
    });
    expect(isAiEnabled()).toBe(true);
    expect(isAiSimulated()).toBe(false);
    setAiSettingsForTests({ mode: 'SIMULATED' });
    expect(aiSettings()).toEqual({ ...config.ai, mode: 'SIMULATED' });
    expect(isAiEnabled()).toBe(true);
    expect(isAiSimulated()).toBe(true);
    setAiSettingsForTests();
    expect(aiSettings()).toBe(config.ai);

    const script = `
      const s = await import('./src/integrations/ai/settings.js');
      const answers = [];
      for (const attempt of [() => s.setAiSettingsForTests({ mode: 'LIVE' }), () => s.setAiSettingsForTests()]) {
        try { attempt(); answers.push('accepted'); } catch (err) { answers.push(err.message); }
      }
      console.log(JSON.stringify({ answers, mode: s.aiSettings().mode, enabled: s.isAiEnabled(), simulated: s.isAiSimulated() }));
      process.exit(0);
    `;
    for (const NODE_ENV of ['development', 'production']) {
      const out = runInApi(script, { NODE_ENV, LOG_LEVEL: 'silent', AI_MODE: '' });
      expect(JSON.parse(out), NODE_ENV).toEqual({
        answers: [
          'AI settings can only be overridden in tests',
          'AI settings can only be overridden in tests',
        ],
        mode: 'DISABLED',
        enabled: false,
        simulated: false,
      });
    }
  }, 60_000);
});

describe('log redaction', () => {
  const EXISTING_PATHS = [
    'req.headers.authorization',
    'req.headers.cookie',
    'res.headers["set-cookie"]',
    '*.password',
    '*.currentPassword',
    '*.newPassword',
    '*.token',
    '*.accessToken',
  ];

  /** For every path added for AI: a log record with a secret in the place that path names. */
  const AI_SECRET_PLACES = {
    apiKey: { apiKey: KEY },
    '*.apiKey': { body: { apiKey: KEY } },
    '*.authorization': { request: { authorization: BEARER } },
    'headers.authorization': { headers: { authorization: BEARER } },
    'headers["x-api-key"]': { headers: { 'x-api-key': KEY } },
    'headers["x-goog-api-key"]': { headers: { 'x-goog-api-key': KEY } },
    '*.headers.authorization': { init: { headers: { authorization: BEARER } } },
    '*.headers["x-api-key"]': { init: { headers: { 'x-api-key': KEY } } },
    '*.headers["x-goog-api-key"]': { init: { headers: { 'x-goog-api-key': KEY } } },
  };

  /** A logger with the given redaction that writes its lines to memory instead of stdout. */
  function recordingLogger(redact) {
    const lines = [];
    const log = pino({ level: 'info', base: null, redact }, { write: (line) => lines.push(line) });
    return { log, written: () => lines.join('') };
  }

  it('redacts API keys and provider auth headers in log records', () => {
    // Every path added for AI has a record above that proves it; a new path needs one as well.
    expect(Object.keys(AI_SECRET_PLACES)).toEqual(LOG_REDACTION.paths.slice(EXISTING_PATHS.length));

    // Each path is accepted by pino and finds its secret on its own...
    for (const [redactionPath, record] of Object.entries(AI_SECRET_PLACES)) {
      const alone = recordingLogger({ paths: [redactionPath], censor: LOG_REDACTION.censor });
      alone.log.info(record, 'AI call');
      expect(alone.written(), redactionPath).toContain('[redacted]');
      expect(alone.written(), redactionPath).not.toContain(KEY);
    }

    // ...and all of them together, in the list the real logger is built from.
    const { log, written } = recordingLogger(LOG_REDACTION);
    for (const record of Object.values(AI_SECRET_PLACES)) log.info(record, 'AI call');
    log.info({ err: Object.assign(new Error('Refused'), { apiKey: KEY }) }, 'AI call failed');
    expect(written().split('\n').filter(Boolean)).toHaveLength(10);
    expect(written()).not.toContain(KEY);
    expect(written()).not.toContain('SECRET');

    // What is not a secret stays readable.
    const plain = recordingLogger(LOG_REDACTION);
    plain.log.info(
      {
        provider: 'ANTHROPIC',
        model: 'model-a',
        headers: { accept: 'application/json', 'anthropic-version': '2026-10-21' },
      },
      'AI call',
    );
    expect(JSON.parse(plain.written())).toMatchObject({
      provider: 'ANTHROPIC',
      model: 'model-a',
      headers: { accept: 'application/json', 'anthropic-version': '2026-10-21' },
      msg: 'AI call',
    });

    // The logger the server itself uses is built from that list. The test environment logs
    // nothing, so this runs it in a fresh process and reads what it wrote.
    const out = runInApi(
      `
        const { logger } = await import('./src/config/logger.js');
        for (const record of ${JSON.stringify(Object.values(AI_SECRET_PLACES))}) logger.info(record, 'AI call');
      `,
      { NODE_ENV: 'production', LOG_LEVEL: 'info' },
    );
    const records = out
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(records.map((record) => record.msg)).toEqual(Array(9).fill('AI call'));
    expect(out).toContain('[redacted]');
    expect(out).not.toContain(KEY);
    expect(out).not.toContain('SECRET');
  }, 60_000);

  it('keeps every redaction path that existed before', () => {
    expect(LOG_REDACTION.paths.slice(0, EXISTING_PATHS.length)).toEqual(EXISTING_PATHS);
    expect(LOG_REDACTION.censor).toBe('[redacted]');
    expect(Object.isFrozen(LOG_REDACTION)).toBe(true);
    expect(Object.isFrozen(LOG_REDACTION.paths)).toBe(true);

    // They still do their work next to the new ones, and leave the rest of a record alone.
    const { log, written } = recordingLogger(LOG_REDACTION);
    log.info(
      {
        req: {
          id: 'req-1',
          method: 'POST',
          url: '/api/v1/auth/login',
          headers: { authorization: 'Bearer SESSION-JWT', cookie: 'sh_refresh=REFRESH-COOKIE' },
        },
        res: { statusCode: 200, headers: { 'set-cookie': ['sh_refresh=NEW-REFRESH-COOKIE'] } },
        body: {
          email: 'ada@example.com',
          password: 'PASSWORD-1',
          currentPassword: 'PASSWORD-2',
          newPassword: 'PASSWORD-3',
          token: 'RESET-TOKEN',
          accessToken: 'META-ACCESS-TOKEN',
        },
      },
      'request completed',
    );
    const record = JSON.parse(written());
    expect(record.req).toEqual({
      id: 'req-1',
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { authorization: '[redacted]', cookie: '[redacted]' },
    });
    expect(record.res).toEqual({ statusCode: 200, headers: { 'set-cookie': '[redacted]' } });
    expect(record.body).toEqual({
      email: 'ada@example.com',
      password: '[redacted]',
      currentPassword: '[redacted]',
      newPassword: '[redacted]',
      token: '[redacted]',
      accessToken: '[redacted]',
    });
  });
});
