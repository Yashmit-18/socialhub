import { AI_ERROR_KINDS, AI_PROVIDER_CONFIG_STATUS } from '@socialhub/shared';
import { describe, expect, it } from 'vitest';
import {
  formatUsdMicros,
  providerStatusLabel,
  providerStatusTone,
  readOnlyLine,
  testFailedText,
  testHint,
} from './labels.js';

describe('AI provider labels', () => {
  it('formats micro-dollars as US dollars with up to four decimals', () => {
    expect(formatUsdMicros(2_500_000)).toBe('$2.50');
    expect(formatUsdMicros(1_234_567)).toBe('$1.2346');
    expect(formatUsdMicros(118)).toBe('$0.0001');
    expect(formatUsdMicros(1_234_500_000)).toBe('$1,234.50');
    // Less than a hundredth of a cent rounds away; a real zero is a real zero.
    expect(formatUsdMicros(4)).toBe('$0.00');
    expect(formatUsdMicros(0)).toBe('$0.00');
    // No figure is not a zero figure: the tile shows a dash for it.
    expect(formatUsdMicros(null)).toBeNull();
    expect(formatUsdMicros(undefined)).toBeNull();
    expect(formatUsdMicros(Number.NaN)).toBeNull();
  });

  it('has a label and a tone for every provider status', () => {
    const statuses = Object.values(AI_PROVIDER_CONFIG_STATUS);
    expect(statuses).toEqual(['UNTESTED', 'VALID', 'INVALID', 'ERROR']);
    expect(statuses.map(providerStatusLabel)).toEqual([
      'Not tested',
      'Last test passed',
      'Key rejected',
      'Last test failed',
    ]);
    expect(statuses.map(providerStatusTone)).toEqual(['neutral', 'success', 'danger', 'warning']);
    // A status this version does not know is not passed off as one it does.
    expect(providerStatusLabel('SOMETHING_NEW')).toBe('Unknown');
    expect(providerStatusTone('SOMETHING_NEW')).toBe('neutral');

    // The one line a member without the manage permission reads uses the same words.
    const line = (status) => readOnlyLine({ name: 'OpenAI', configured: true, status });
    expect(statuses.map(line)).toEqual([
      'OpenAI: key saved, not tested',
      'OpenAI: key saved, last test passed',
      'OpenAI: key saved, key rejected',
      'OpenAI: key saved, last test failed',
    ]);
    expect(readOnlyLine({ name: 'OpenAI', configured: false, status: null })).toBe(
      'OpenAI: no key saved',
    );
  });

  it('has no hint for kinds that need none', () => {
    const none = ['INVALID_REQUEST', 'CONTENT_BLOCKED', 'UNKNOWN'];
    for (const kind of none) expect(testHint(kind)).toBeNull();
    expect(testHint(undefined)).toBeNull();
    expect(testHint('SOMETHING_NEW')).toBeNull();
    // An inherited property name is not a kind.
    expect(testHint('constructor')).toBeNull();

    // Every other kind says what the person can do.
    const hinted = Object.values(AI_ERROR_KINDS).filter((kind) => !none.includes(kind));
    expect(hinted).toHaveLength(8);
    for (const kind of hinted) expect(testHint(kind)).toMatch(/\.$/);
    expect(testHint('AUTH')).toBe('Check the key and save it again.');
    expect(testHint('TIMEOUT')).toBe(testHint('OVERLOADED'));

    // The provider's message always comes first and is never replaced by the hint.
    const message = 'OpenAI declined to answer this request.';
    expect(testFailedText({ kind: 'CONTENT_BLOCKED', message })).toBe(message);
    expect(testFailedText({ kind: 'RATE_LIMITED', message: 'OpenAI is limiting requests.' })).toBe(
      'OpenAI is limiting requests. Wait a little, then test again.',
    );
  });
});
