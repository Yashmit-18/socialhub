import { AI_PROVIDERS } from '@socialhub/shared';

/**
 * List prices of AI models, for the cost ESTIMATE shown next to usage.
 *
 * Every figure below was read on the provider's own pricing page on the day given as `asOf`
 * (`sourceUrl`). Nothing here is estimated, rounded or remembered: a model that is not in
 * this table has no price on record, and its cost is reported as unknown (null), never
 * guessed. A model is found by its exact id only; there is no matching by prefix or family.
 *
 * What the estimate is: tokens times the standard list price in US dollars, with cached input
 * at the cached price where the page gives one. What it is not: an invoice. It knows nothing
 * of free tiers, discounts, batch or priority processing, regional surcharges, the extra
 * charge some providers make for writing to a prompt cache, or answers a provider declined
 * and did not bill. The provider's invoice is the real figure.
 *
 * An entry:
 *   provider, model            AI_PROVIDERS value and the provider's exact model id
 *   inputUsdPerMTok            US dollars per million input tokens
 *   outputUsdPerMTok           US dollars per million output tokens (reasoning included)
 *   cachedInputUsdPerMTok      per million input tokens read from a cache, when listed
 *   longPrompt                 { aboveInputTokens, inputUsdPerMTok, outputUsdPerMTok,
 *                              cachedInputUsdPerMTok }: the prices of the whole request when
 *                              its input is larger than `aboveInputTokens`
 *   effectiveFrom              'YYYY-MM-DD': the first day of this price, when the page dates it
 *   effectiveUntil             'YYYY-MM-DD': the last day of this price, when the page dates it
 *   asOf                       'YYYY-MM-DD': the day the page was read
 *   sourceUrl                  the page
 *
 * A dated price applies strictly between its two dates. On the first and on the last day
 * nobody here knows which price the provider charged, because its day need not be the UTC
 * day, so those two days have no price on record. A model may have two entries only when
 * their dates do not overlap.
 */
const READ_ON = '2026-11-30';
/** OpenAI's picture models were added later, from the same pricing page. */
const IMAGES_READ_ON = '2026-12-12';
const ANTHROPIC_PRICING = 'https://platform.claude.com/docs/en/about-claude/pricing';
const OPENAI_PRICING = 'https://developers.openai.com/api/docs/pricing';
const GEMINI_PRICING = 'https://aistudio.google.com/docs/pricing';

/** The three prices of one row of a pricing page: input, output and, when listed, cached input. */
const rates = ([input, output, cached]) => ({
  inputUsdPerMTok: input,
  outputUsdPerMTok: output,
  ...(cached === undefined ? {} : { cachedInputUsdPerMTok: cached }),
});

function entry(provider, sourceUrl, model, prices, { above, long, asOf = READ_ON, ...dates } = {}) {
  return Object.freeze({
    provider,
    model,
    ...rates(prices),
    ...(long ? { longPrompt: Object.freeze({ aboveInputTokens: above, ...rates(long) }) } : {}),
    ...dates,
    asOf,
    sourceUrl,
  });
}

const anthropic = (...row) => entry(AI_PROVIDERS.ANTHROPIC, ANTHROPIC_PRICING, ...row);
const openai = (...row) => entry(AI_PROVIDERS.OPENAI, OPENAI_PRICING, ...row);
const gemini = (...row) => entry(AI_PROVIDERS.GEMINI, GEMINI_PRICING, ...row);

/** OpenAI prices the whole request higher once its input passes this many tokens. */
const OPENAI_LONG = 272_000;

export const AI_PRICES = Object.freeze([
  anthropic('claude-opus-5-5', [4, 20, 0.2]),
  anthropic('claude-opus-5', [5, 25, 0.5]),
  anthropic('claude-opus-4-8', [5, 25, 0.5]),
  anthropic('claude-opus-4-7', [5, 25, 0.5]),
  anthropic('claude-opus-4-6', [5, 25, 0.5]),
  anthropic('claude-opus-4-5', [5, 25, 0.5]),
  anthropic('claude-sonnet-5-5', [2, 10, 0.1]),
  anthropic('claude-sonnet-5', [2, 10, 0.2]),
  anthropic('claude-sonnet-4-6', [3, 15, 0.3]),
  anthropic('claude-haiku-5-5', [0.1, 0.5, 0.01], { above: 100_000, long: [0.5, 2.5, 0.05] }),
  anthropic('claude-haiku-4-5', [1, 5, 0.1]),
  anthropic('claude-fable-5-2', [8, 40, 0.2]),
  anthropic('claude-fable-5-1', [10, 50, 0.25]),
  anthropic('claude-fable-5', [10, 50, 1]),
  anthropic('claude-mythos-5-2', [8, 40, 0.2]),
  anthropic('claude-mythos-5-1', [10, 50, 0.25]),
  anthropic('claude-mythos-5', [10, 50, 1]),

  openai('gpt-6.2-astra', [8, 40, 0.4], { above: OPENAI_LONG, long: [16, 60, 0.8] }),
  openai('gpt-6.2-sol', [2, 10, 0.1], { above: OPENAI_LONG, long: [4, 15, 0.2] }),
  openai('gpt-6.1-sol', [2, 10, 0.1], { above: OPENAI_LONG, long: [4, 15, 0.2] }),
  openai('gpt-6.1-terra', [1, 5, 0.05], { above: OPENAI_LONG, long: [2, 7.5, 0.1] }),
  openai('gpt-6-astra', [10, 50, 1], { above: OPENAI_LONG, long: [20, 75, 2] }),
  openai('gpt-6-sol', [2, 10, 0.2], { above: OPENAI_LONG, long: [4, 15, 0.4] }),
  openai('gpt-6-luna', [0.1, 0.5, 0.01], { above: OPENAI_LONG, long: [0.2, 0.75, 0.02] }),
  openai('gpt-5.6-terra', [2, 12, 0.2], { above: OPENAI_LONG, long: [4, 18, 0.4] }),
  openai('gpt-5.6-luna', [0.2, 1.2, 0.02], { above: OPENAI_LONG, long: [0.4, 1.8, 0.04] }),
  openai('gpt-5.5', [5, 30, 0.5], { above: OPENAI_LONG, long: [10, 45, 1] }),
  openai('gpt-5.4', [2.5, 15, 0.25], { above: OPENAI_LONG, long: [5, 22.5, 0.5] }),
  openai('gpt-5.4-mini', [0.75, 4.5, 0.075]),
  openai('gpt-5.2', [1.75, 14, 0.175]),
  // gpt-5.6-sol is left out on purpose: the page prices it only until 2026-11-30 (a promotion)
  // and does not say what it costs afterwards.
  // Picture models (ChatGPT pictures), read on 2026-12-12: image output $30 / 1M tokens. Their
  // input is text ($5 / 1M) and, with reference pictures, images ($8 / 1M), and the usage does
  // not always say which, so all input is priced at $8: the estimate can be high, never low.
  openai('gpt-image-2.6-sunburst', [8, 30], { asOf: IMAGES_READ_ON }),
  openai('gpt-image-2.6-flare', [8, 30], { asOf: IMAGES_READ_ON }),
  openai('gpt-image-2.5-sunburst', [8, 30], { asOf: IMAGES_READ_ON }),
  openai('gpt-image-2.5-flare', [8, 30], { asOf: IMAGES_READ_ON }),
  openai('gpt-image-2', [8, 30], { asOf: IMAGES_READ_ON }),

  gemini('gemini-4-neon', [3, 15, 0.15]),
  gemini('gemini-4-hydrogen', [1.5, 7.5, 0.075]),
  gemini('gemini-3.5-flash-lite', [0.3, 2.5, 0.03]),
  gemini('gemini-3.1-flash-lite', [0.25, 1.5, 0.025]),
  gemini('gemini-3.1-pro-preview', [2, 12, 0.2], { above: 200_000, long: [4, 18, 0.4] }),
  gemini('gemini-3-flash-preview', [0.5, 3, 0.05]),
  gemini('gemini-2.5-flash-lite', [0.1, 0.4, 0.01]),
  // Image model ("Create image with AI"): output is priced as image tokens ($30 / 1M, about
  // $0.034 per 1K image). Its text and thinking output costs less ($1.50 / 1M), so this
  // estimate can be slightly high, never low.
  gemini('gemini-3.1-flash-lite-image', [0.25, 30, 0.025]),
  // The page gives these four a new price from a stated day on. The price of gemini-4-carbon
  // and gemini-4-argon before 2026-12-01 ended on the day the page was read and is not listed.
  gemini('gemini-4-carbon', [4, 20, 0.2], { effectiveFrom: '2026-12-01' }),
  gemini('gemini-4-argon', [4, 20, 0.2], { effectiveFrom: '2026-12-01' }),
  gemini('gemini-3.8-flash', [0.75, 3.75, 0.075], { effectiveUntil: '2026-12-31' }),
  gemini('gemini-3.8-flash', [1.5, 7.5, 0.15], { effectiveFrom: '2027-01-01' }),
  gemini('gemini-3.6-flash', [0.75, 3.75, 0.075], { effectiveUntil: '2026-12-31' }),
  gemini('gemini-3.6-flash', [1.5, 7.5, 0.15], { effectiveFrom: '2027-01-01' }),
]);

const utcDay = (at) =>
  (at instanceof Date && !Number.isNaN(at.getTime()) ? at : new Date()).toISOString().slice(0, 10);

const appliesOn = (price, day) =>
  (!price.effectiveFrom || day > price.effectiveFrom) &&
  (!price.effectiveUntil || day < price.effectiveUntil);

/**
 * The price on record for exactly this provider and model id on the day of `at` (now when
 * left out), or null. Nothing "close" is ever returned: not a family, not a newer version,
 * not the same id with a date added or removed.
 */
export function priceFor(provider, model, at) {
  const day = utcDay(at);
  return (
    AI_PRICES.find(
      (price) => price.provider === provider && price.model === model && appliesOn(price, day),
    ) ?? null
  );
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

/**
 * What one call costs at one price entry, in micro-dollars (millionths of a US dollar), or
 * null when the provider reported no input or no output count. A price in dollars per
 * million tokens, times tokens, is micro-dollars.
 *
 * `usage.inputTokens` counts every input token, cached ones included. The cached part is
 * charged at the cached price when the entry has one, otherwise as ordinary input. A request
 * whose input is larger than the entry's long-prompt threshold is charged at the long-prompt
 * prices as a whole.
 */
export function costMicrosAt(price, usage) {
  const input = usage?.inputTokens;
  const output = usage?.outputTokens;
  if (!isCount(input) || !isCount(output)) return null;
  const tier =
    price.longPrompt && input > price.longPrompt.aboveInputTokens ? price.longPrompt : price;
  const cachedRate = tier.cachedInputUsdPerMTok;
  const reported = isCount(usage.cachedInputTokens) ? usage.cachedInputTokens : 0;
  const cached = cachedRate === undefined ? 0 : Math.min(reported, input);
  return Math.round(
    (input - cached) * tier.inputUsdPerMTok +
      cached * (cachedRate ?? 0) +
      output * tier.outputUsdPerMTok,
  );
}

/**
 * The estimated cost of one call, with the day its price was read:
 * { costMicros, priceAsOf }. Both are null when the call was simulated, when the model has no
 * price on record for the day of `at` (now when left out), or when the provider reported no
 * input or no output count: an unknown cost is never replaced by a guess.
 */
export function estimateCostMicros({ provider, model, usage, simulated, at } = {}) {
  const unknown = { costMicros: null, priceAsOf: null };
  if (simulated) return unknown;
  const price = priceFor(provider, model, at);
  const costMicros = price ? costMicrosAt(price, usage) : null;
  return costMicros === null ? unknown : { costMicros, priceAsOf: price.asOf };
}
