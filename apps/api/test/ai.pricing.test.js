import { describe, expect, it } from 'vitest';
import { AI_PROVIDER_LIST, aiModelIdSchema } from '@socialhub/shared';
import * as registry from '../src/integrations/ai/index.js';
import {
  AI_PRICES,
  costMicrosAt,
  estimateCostMicros,
  priceFor,
} from '../src/integrations/ai/pricing.js';

/**
 * The price table and the cost estimate (integrations/ai/pricing.js). These tests prove how
 * a cost is worked out from a price entry and that an unknown cost stays unknown. They do NOT
 * prove that a figure in the table is what a provider charges: each figure was copied from
 * the provider's pricing page on the day its entry names, and nothing here can check it.
 */

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const at = (day) => new Date(`${day}T12:00:00.000Z`);
const usage = (inputTokens, outputTokens, cachedInputTokens = null) => ({
  inputTokens,
  outputTokens,
  cachedInputTokens,
  reasoningTokens: null,
});
const estimate = (provider, model, tokens, extra = {}) =>
  estimateCostMicros({ provider, model, usage: tokens, simulated: false, ...extra });
const UNKNOWN_COST = { costMicros: null, priceAsOf: null };

const PRICING_PAGES = {
  ANTHROPIC: 'https://platform.claude.com/docs/en/about-claude/pricing',
  OPENAI: 'https://developers.openai.com/api/docs/pricing',
  GEMINI: 'https://aistudio.google.com/docs/pricing',
};

describe('AI price table', () => {
  it('every price has a provider, an as-of date and an https source URL', () => {
    expect(AI_PRICES.length).toBeGreaterThan(0);
    expect(Object.isFrozen(AI_PRICES)).toBe(true);
    const allowed = [
      'provider',
      'model',
      'inputUsdPerMTok',
      'outputUsdPerMTok',
      'cachedInputUsdPerMTok',
      'longPrompt',
      'effectiveFrom',
      'effectiveUntil',
      'asOf',
      'sourceUrl',
    ];
    const isPrice = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

    for (const price of AI_PRICES) {
      const name = `${price.provider} ${price.model}`;
      expect(Object.isFrozen(price), name).toBe(true);
      expect(
        Object.keys(price).filter((key) => !allowed.includes(key)),
        name,
      ).toEqual([]);
      expect(AI_PROVIDER_LIST, name).toContain(price.provider);
      // An id as the provider writes it, so that it can equal a listed or an answered model.
      expect(aiModelIdSchema.safeParse(price.model), name).toMatchObject({
        success: true,
        data: price.model,
      });

      // The day the page was read, which cannot be in the future.
      expect(price.asOf, name).toMatch(DAY);
      expect(Date.parse(`${price.asOf}T00:00:00Z`), name).toBeLessThanOrEqual(Date.now());
      // The provider's own pricing page, over https.
      expect(price.sourceUrl, name).toBe(PRICING_PAGES[price.provider]);
      expect(new URL(price.sourceUrl).protocol, name).toBe('https:');

      expect(isPrice(price.inputUsdPerMTok), name).toBe(true);
      expect(isPrice(price.outputUsdPerMTok), name).toBe(true);
      expect(price.outputUsdPerMTok, name).toBeGreaterThan(price.inputUsdPerMTok);
      if (price.cachedInputUsdPerMTok !== undefined) {
        expect(isPrice(price.cachedInputUsdPerMTok), name).toBe(true);
        expect(price.cachedInputUsdPerMTok, name).toBeLessThan(price.inputUsdPerMTok);
      }
      if (price.longPrompt) {
        const long = price.longPrompt;
        expect(Object.isFrozen(long), name).toBe(true);
        expect(Number.isSafeInteger(long.aboveInputTokens) && long.aboveInputTokens > 0, name).toBe(
          true,
        );
        // A long prompt is never cheaper than a short one.
        expect(long.inputUsdPerMTok, name).toBeGreaterThan(price.inputUsdPerMTok);
        expect(long.outputUsdPerMTok, name).toBeGreaterThan(price.outputUsdPerMTok);
        if (long.cachedInputUsdPerMTok !== undefined) {
          expect(long.cachedInputUsdPerMTok, name).toBeGreaterThan(price.cachedInputUsdPerMTok);
        }
      }
      for (const date of [price.effectiveFrom, price.effectiveUntil]) {
        if (date !== undefined) expect(date, name).toMatch(DAY);
      }
    }

    // The first entry of every provider has no dates, so it is a price on any day.
    for (const provider of AI_PROVIDER_LIST) {
      const first = AI_PRICES.find((price) => price.provider === provider);
      expect(first, provider).toBeDefined();
      expect(first.effectiveFrom ?? first.effectiveUntil, provider).toBeUndefined();
      expect(priceFor(provider, first.model)).toBe(first);
    }

    // The module's callers get this table and these functions, not copies of them.
    expect(registry.AI_PRICES).toBe(AI_PRICES);
    expect(registry.priceFor).toBe(priceFor);
    expect(registry.estimateCostMicros).toBe(estimateCostMicros);
  });

  it('has at most one price per provider and model on any date', () => {
    const groups = new Map();
    for (const price of AI_PRICES) {
      const key = `${price.provider} ${price.model}`;
      groups.set(key, [...(groups.get(key) ?? []), price]);
    }
    for (const [key, prices] of groups) {
      if (prices.length === 1) continue;
      // More than one entry is allowed only for dated prices that follow one another: each
      // ends before the next begins, so no day has two.
      const ordered = [...prices].sort((a, b) =>
        (a.effectiveFrom ?? '').localeCompare(b.effectiveFrom ?? ''),
      );
      for (let i = 1; i < ordered.length; i += 1) {
        expect(ordered[i - 1].effectiveUntil, key).toMatch(DAY);
        expect(ordered[i].effectiveFrom, key).toMatch(DAY);
        expect(ordered[i - 1].effectiveUntil < ordered[i].effectiveFrom, key).toBe(true);
      }
    }
    // Day by day through every date the table names, and the days around them: what applies
    // is one entry of that model, or none.
    const dates = AI_PRICES.flatMap((price) => [price.effectiveFrom, price.effectiveUntil]).filter(
      Boolean,
    );
    const days = new Set(['2026-11-30', '2030-06-15']);
    for (const date of dates) {
      for (const offset of [-2, -1, 0, 1, 2]) {
        const day = new Date(Date.parse(`${date}T12:00:00Z`) + offset * 86_400_000);
        days.add(day.toISOString().slice(0, 10));
      }
    }
    expect(days.size).toBeGreaterThan(10);
    for (const day of days) {
      for (const [key, prices] of groups) {
        const applying = prices.filter(
          (price) =>
            (!price.effectiveFrom || day > price.effectiveFrom) &&
            (!price.effectiveUntil || day < price.effectiveUntil),
        );
        expect(applying.length, `${key} on ${day}`).toBeLessThanOrEqual(1);
        expect(priceFor(prices[0].provider, prices[0].model, at(day)), `${key} on ${day}`).toBe(
          applying[0] ?? null,
        );
      }
    }
  });
});

describe('AI cost estimate', () => {
  it('estimates cost in micro-dollars from input and output tokens', () => {
    // Dollars per million tokens, times tokens, is millionths of a dollar.
    // claude-haiku-5-5: 0.10 in, 0.50 out → 30 × 0.1 + 256 × 0.5 = 131 micro-dollars.
    expect(estimate('ANTHROPIC', 'claude-haiku-5-5', usage(30, 256))).toEqual({
      costMicros: 131,
      priceAsOf: '2026-11-30',
    });
    // claude-opus-5-5: 4 in, 20 out → a million of each is 24 dollars.
    expect(estimate('ANTHROPIC', 'claude-opus-5-5', usage(1_000_000, 1_000_000))).toEqual({
      costMicros: 24_000_000,
      priceAsOf: '2026-11-30',
    });
    // gpt-6-luna: 0.10 in, 0.50 out.
    expect(estimate('OPENAI', 'gpt-6-luna', usage(30, 64)).costMicros).toBe(35);
    // gemini-3.5-flash-lite: 0.30 in, 2.50 out.
    expect(estimate('GEMINI', 'gemini-3.5-flash-lite', usage(30, 256)).costMicros).toBe(649);

    // Whole micro-dollars: gpt-5.4-mini is 0.75 in and 4.50 out, so 1 + 1 tokens is 5.25.
    expect(estimate('OPENAI', 'gpt-5.4-mini', usage(1, 1)).costMicros).toBe(5);
    expect(estimate('OPENAI', 'gpt-5.4-mini', usage(1, 2)).costMicros).toBe(10);
    // A call that used no tokens costs nothing, which is a figure and not "unknown".
    expect(estimate('OPENAI', 'gpt-5.4-mini', usage(0, 0))).toEqual({
      costMicros: 0,
      priceAsOf: '2026-11-30',
    });
    for (const price of AI_PRICES) {
      const cost = costMicrosAt(price, usage(12_345, 678));
      expect(Number.isSafeInteger(cost) && cost > 0, price.model).toBe(true);
    }
    // Reasoning tokens are inside the output count: they are not charged a second time.
    expect(
      estimate('OPENAI', 'gpt-6-luna', { ...usage(30, 64), reasoningTokens: 60 }).costMicros,
    ).toBe(35);
    // The model is the one the answer names; the price is the one on record for that id.
    expect(estimate('ANTHROPIC', 'claude-sonnet-5-5', usage(1000, 1000)).costMicros).toBe(12_000);
    expect(estimate('ANTHROPIC', 'claude-sonnet-4-6', usage(1000, 1000)).costMicros).toBe(18_000);
  });

  it('prices cached input separately when the entry says so', () => {
    // claude-haiku-4-5: 1 in, 5 out, 0.10 for input read from a cache. The input count
    // includes the cached tokens, so 400 of the 1000 are charged at the cached price.
    expect(estimate('ANTHROPIC', 'claude-haiku-4-5', usage(1000, 100, 400)).costMicros).toBe(1140);
    expect(estimate('ANTHROPIC', 'claude-haiku-4-5', usage(1000, 100, 0)).costMicros).toBe(1500);
    expect(estimate('ANTHROPIC', 'claude-haiku-4-5', usage(1000, 100, null)).costMicros).toBe(1500);
    expect(estimate('ANTHROPIC', 'claude-haiku-4-5', usage(1000, 100, 1000)).costMicros).toBe(600);
    // A cached count larger than the input cannot be right: no more than the input is cached.
    expect(estimate('ANTHROPIC', 'claude-haiku-4-5', usage(1000, 100, 5000)).costMicros).toBe(600);
    // A count that is not a count is no cached input at all.
    expect(estimate('ANTHROPIC', 'claude-haiku-4-5', usage(1000, 100, -5)).costMicros).toBe(1500);
    expect(estimate('ANTHROPIC', 'claude-haiku-4-5', usage(1000, 100, 2.5)).costMicros).toBe(1500);
    // gpt-6-luna: 0.10 in, 0.01 cached; gemini-4-hydrogen: 1.50 in, 0.075 cached, 7.50 out.
    expect(estimate('OPENAI', 'gpt-6-luna', usage(10_000, 0, 9000)).costMicros).toBe(190);
    expect(estimate('GEMINI', 'gemini-4-hydrogen', usage(10_000, 100, 4000)).costMicros).toBe(
      10_050,
    );

    // An entry without a cached price charges cached tokens as ordinary input, never less.
    const plain = { inputUsdPerMTok: 2, outputUsdPerMTok: 10 };
    expect(costMicrosAt(plain, usage(1000, 0, 400))).toBe(2000);
    expect(costMicrosAt({ ...plain, cachedInputUsdPerMTok: 0.5 }, usage(1000, 0, 400))).toBe(1400);
  });

  it('prices the whole request at the long-prompt rates above the threshold', () => {
    // claude-haiku-5-5: 0.10 in and 0.50 out up to 100,000 input tokens; 0.50 and 2.50 above,
    // for the whole request and not only for the part over the threshold.
    expect(estimate('ANTHROPIC', 'claude-haiku-5-5', usage(100_000, 1000)).costMicros).toBe(10_500);
    expect(estimate('ANTHROPIC', 'claude-haiku-5-5', usage(100_002, 1000)).costMicros).toBe(52_501);
    // gpt-6.2-sol: 2 in and 10 out, 4 and 15 above 272,000; gemini-3.1-pro-preview: 2 and 12,
    // 4 and 18 above 200,000.
    expect(estimate('OPENAI', 'gpt-6.2-sol', usage(272_000, 100)).costMicros).toBe(545_000);
    expect(estimate('OPENAI', 'gpt-6.2-sol', usage(272_001, 100)).costMicros).toBe(1_089_504);
    expect(estimate('GEMINI', 'gemini-3.1-pro-preview', usage(200_000, 100)).costMicros).toBe(
      401_200,
    );
    expect(estimate('GEMINI', 'gemini-3.1-pro-preview', usage(200_001, 100)).costMicros).toBe(
      801_804,
    );
    // The threshold counts every input token, cached ones included, and a long prompt has its
    // own cached price: claude-haiku-5-5 above the threshold is 0.50 in, 0.05 cached, 2.50 out.
    expect(
      estimate('ANTHROPIC', 'claude-haiku-5-5', usage(200_000, 1000, 150_000)).costMicros,
    ).toBe(35_000);
    expect(estimate('ANTHROPIC', 'claude-haiku-5-5', usage(100_000, 0, 100_000)).costMicros).toBe(
      1000,
    );
    // A model without a threshold has one price, however long the prompt.
    expect(estimate('ANTHROPIC', 'claude-opus-5-5', usage(900_000, 0)).costMicros).toBe(3_600_000);

    // A long-prompt tier that lists no cached price of its own charges cached tokens as
    // ordinary long-prompt input.
    const tiered = {
      inputUsdPerMTok: 2,
      outputUsdPerMTok: 10,
      cachedInputUsdPerMTok: 0.5,
      longPrompt: { aboveInputTokens: 500, inputUsdPerMTok: 4, outputUsdPerMTok: 20 },
    };
    expect(costMicrosAt(tiered, usage(500, 10, 400))).toBe(500);
    expect(costMicrosAt(tiered, usage(1000, 10, 400))).toBe(4200);
  });

  it('a dated price does not apply before its first day, after its last day, or on either of those days', () => {
    // gemini-4-carbon has a price from 2026-12-01 on. The price it had before ended on the
    // day the page was read and is not on record.
    const carbon = (day) => priceFor('GEMINI', 'gemini-4-carbon', new Date(day));
    expect(carbon('2026-11-29T12:00:00Z')).toBeNull();
    expect(carbon('2026-11-30T12:00:00Z')).toBeNull();
    // On the first day itself nobody here knows which price the provider charged: its day
    // need not be the UTC day.
    expect(carbon('2026-12-01T00:00:00Z')).toBeNull();
    expect(carbon('2026-12-01T23:59:59Z')).toBeNull();
    expect(carbon('2026-12-02T00:00:00Z')).toMatchObject({
      inputUsdPerMTok: 4,
      outputUsdPerMTok: 20,
      cachedInputUsdPerMTok: 0.2,
      effectiveFrom: '2026-12-01',
    });
    expect(carbon('2031-01-01T00:00:00Z')).toMatchObject({ inputUsdPerMTok: 4 });
    expect(priceFor('GEMINI', 'gemini-4-argon', at('2026-12-02'))).toMatchObject({
      inputUsdPerMTok: 4,
      outputUsdPerMTok: 20,
    });

    // gemini-3.8-flash and gemini-3.6-flash have one price until 2026-12-31 and another from
    // 2027-01-01: the two boundary days have neither.
    for (const model of ['gemini-3.8-flash', 'gemini-3.6-flash']) {
      const flash = (day) => priceFor('GEMINI', model, new Date(day));
      expect(flash('2026-11-30T12:00:00Z')).toMatchObject({ inputUsdPerMTok: 0.75 });
      expect(flash('2026-12-30T23:59:59Z')).toMatchObject({
        inputUsdPerMTok: 0.75,
        outputUsdPerMTok: 3.75,
        effectiveUntil: '2026-12-31',
      });
      expect(flash('2026-12-31T00:00:00Z')).toBeNull();
      expect(flash('2027-01-01T23:59:59Z')).toBeNull();
      expect(flash('2027-01-02T00:00:00Z')).toMatchObject({
        inputUsdPerMTok: 1.5,
        outputUsdPerMTok: 7.5,
        effectiveFrom: '2027-01-01',
      });
    }

    // The estimate follows: the price of the day of the call, or no estimate.
    const tokens = usage(1000, 1000);
    const on = (model, day) => estimate('GEMINI', model, tokens, { at: at(day) });
    expect(on('gemini-3.8-flash', '2026-12-15')).toEqual({
      costMicros: 4500,
      priceAsOf: '2026-11-30',
    });
    expect(on('gemini-3.8-flash', '2027-02-01')).toEqual({
      costMicros: 9000,
      priceAsOf: '2026-11-30',
    });
    expect(on('gemini-3.8-flash', '2026-12-31')).toEqual(UNKNOWN_COST);
    expect(on('gemini-3.6-flash', '2027-01-01')).toEqual(UNKNOWN_COST);
    expect(on('gemini-4-carbon', '2026-11-30')).toEqual(UNKNOWN_COST);
    expect(on('gemini-4-carbon', '2026-12-01')).toEqual(UNKNOWN_COST);
    expect(on('gemini-4-carbon', '2026-12-15')).toEqual({
      costMicros: 24_000,
      priceAsOf: '2026-11-30',
    });
    // An undated price applies on any day, and a day that is not a date means today.
    expect(on('gemini-4-neon', '2020-01-01').costMicros).toBe(18_000);
    expect(on('gemini-4-neon', '2040-01-01').costMicros).toBe(18_000);
    const neon = priceFor('GEMINI', 'gemini-4-neon');
    expect(priceFor('GEMINI', 'gemini-4-neon', new Date('not a date'))).toBe(neon);
    expect(priceFor('GEMINI', 'gemini-4-neon', '2026-12-01')).toBe(neon);
  });

  it('a model without a price gives null, also a dated variant of a priced id', () => {
    // A model is found by its exact id and its own provider. Nothing "close" is a match: a
    // dated snapshot can cost something else than the name it stands behind.
    const haiku = priceFor('ANTHROPIC', 'claude-haiku-5-5');
    expect(haiku).toMatchObject({ provider: 'ANTHROPIC', model: 'claude-haiku-5-5' });
    expect(AI_PRICES).toContain(haiku);
    for (const [provider, model] of [
      ['ANTHROPIC', 'claude-haiku-5-5-20261001'],
      ['ANTHROPIC', 'claude-haiku-4-5-20251001'],
      ['OPENAI', 'gpt-5.4-mini-2026-03-17'],
      ['OPENAI', 'gpt-6-luna-2026-09-01'],
      ['ANTHROPIC', 'claude-haiku-5'],
      ['ANTHROPIC', 'claude-haiku'],
      ['ANTHROPIC', 'CLAUDE-HAIKU-5-5'],
      ['ANTHROPIC', ' claude-haiku-5-5'],
      ['ANTHROPIC', 'claude-haiku-5-5 '],
      ['ANTHROPIC', 'models/claude-haiku-5-5'],
      ['OPENAI', 'claude-haiku-5-5'],
      ['anthropic', 'claude-haiku-5-5'],
      ['OPENAI', 'gpt-6'],
      ['OPENAI', 'text-embedding-3-small'],
      ['GEMINI', 'gemini-4'],
      ['GEMINI', 'gemini-flash-latest'],
      ['ANTHROPIC', 'test-model-a'],
      ['MISTRAL', 'claude-haiku-5-5'],
      ['ANTHROPIC', ''],
      ['ANTHROPIC', undefined],
      [undefined, 'claude-haiku-5-5'],
      ['constructor', 'claude-haiku-5-5'],
    ]) {
      expect(priceFor(provider, model), `${provider} ${model}`).toBeNull();
      expect(estimate(provider, model, usage(1000, 1000)), `${provider} ${model}`).toEqual(
        UNKNOWN_COST,
      );
    }
    // A promotion price that ended on the day the page was read has no entry at all.
    expect(priceFor('OPENAI', 'gpt-5.6-sol', at('2026-11-30'))).toBeNull();
    expect(priceFor('OPENAI', 'gpt-5.6-sol', at('2027-06-01'))).toBeNull();
    expect(estimateCostMicros()).toEqual(UNKNOWN_COST);
    expect(estimateCostMicros({})).toEqual(UNKNOWN_COST);
  });

  it('unknown token counts give null', () => {
    const priced = (tokens) => estimate('ANTHROPIC', 'claude-haiku-5-5', tokens);
    expect(priced(usage(1000, 1000)).costMicros).toBe(600);
    for (const tokens of [
      usage(null, 1000),
      usage(1000, null),
      usage(null, null),
      usage(undefined, 1000),
      usage(1000, undefined),
      usage(Number.NaN, 1000),
      usage(1000, Infinity),
      usage(-1, 1000),
      usage(1000, -1),
      usage(1.5, 1000),
      usage('1000', 1000),
      {},
      null,
      undefined,
    ]) {
      expect(priced(tokens), JSON.stringify(tokens)).toEqual(UNKNOWN_COST);
    }
    expect(costMicrosAt(priceFor('ANTHROPIC', 'claude-haiku-5-5'), usage(null, 5))).toBeNull();
  });

  it('a simulated call is never priced', () => {
    const tokens = usage(1000, 1000);
    for (const price of AI_PRICES) {
      expect(
        estimateCostMicros({
          provider: price.provider,
          model: price.model,
          usage: tokens,
          simulated: true,
          at: at('2026-12-15'),
        }),
        price.model,
      ).toEqual(UNKNOWN_COST);
    }
    // The same call, not simulated, has a price.
    const real = { provider: 'ANTHROPIC', model: 'claude-haiku-5-5', usage: tokens };
    expect(estimateCostMicros({ ...real, simulated: false })).toEqual({
      costMicros: 600,
      priceAsOf: '2026-11-30',
    });
    expect(estimateCostMicros({ ...real, simulated: true })).toEqual(UNKNOWN_COST);
    // The simulated adapter's own model names have no price either.
    for (const model of ['sim-standard', 'sim-structured']) {
      for (const provider of AI_PROVIDER_LIST) {
        expect(priceFor(provider, model)).toBeNull();
        expect(estimate(provider, model, tokens)).toEqual(UNKNOWN_COST);
      }
    }
  });
});
