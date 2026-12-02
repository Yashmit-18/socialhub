import pino from 'pino';
import { config } from './env.js';

const usePretty = config.env === 'development' && process.stdout.isTTY;

/**
 * What the logger blanks out of every record before it is written.
 *
 * This is the second line of defence, not the first: code must never hand a secret, or a
 * request object that carries one, to the logger. A path names one exact place: `*` stands
 * for any one top-level field, names are case-sensitive (header names must be lower-case to
 * match), and a secret nested deeper or inside a string is not found.
 *
 * Log plain data only. To apply these paths pino copies every logged object, and a copy of a
 * `URL` or of a fetch `Request` or `Response` throws when one of the names above is read
 * from it, so a log call that is given one fails instead of writing a line.
 */
export const LOG_REDACTION = Object.freeze({
  paths: Object.freeze([
    'req.headers.authorization',
    'req.headers.cookie',
    'res.headers["set-cookie"]',
    '*.password',
    '*.currentPassword',
    '*.newPassword',
    '*.token',
    '*.accessToken',
    // AI provider keys (integrations/ai): the key itself and the request headers that carry it
    // (Authorization for OpenAI, x-api-key for Anthropic, x-goog-api-key for Google Gemini).
    'apiKey',
    '*.apiKey',
    '*.authorization',
    'headers.authorization',
    'headers["x-api-key"]',
    'headers["x-goog-api-key"]',
    '*.headers.authorization',
    '*.headers["x-api-key"]',
    '*.headers["x-goog-api-key"]',
  ]),
  censor: '[redacted]',
});

export const logger = pino({
  level: config.logLevel,
  redact: LOG_REDACTION,
  ...(usePretty
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
        },
      }
    : {}),
});
