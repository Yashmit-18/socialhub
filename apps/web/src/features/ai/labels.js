/**
 * Words the AI providers card shows (Settings). Every sentence a person reads is written here,
 * so the components stay markup only and the copy can be checked in one place. A sentence
 * never speaks of a key's content: only its last four characters reach the browser.
 */
import { AI_ERROR_KINDS, AI_PROVIDERS, AI_PROVIDER_CONFIG_STATUS } from '@socialhub/shared';
import { formatDate, timeAgo } from '../../lib/utils.js';

const S = AI_PROVIDER_CONFIG_STATUS;
const K = AI_ERROR_KINDS;

export const AI_TEXT = Object.freeze({
  title: 'AI providers',
  description:
    'API keys this workspace uses for AI features. Each provider bills the owner of its key.',
  badgeOff: 'Off',
  badgeSimulated: 'Simulated',
  badgeOn: 'On',
  loading: 'Loading the AI settings',
  loadFailed: 'The AI settings could not be loaded.',
  retry: 'Try again',

  disabledTitle: 'AI features are not switched on for this site.',
  disabledBody:
    'A server administrator must set AI_MODE on the API server. Until then no AI provider is contacted and nothing is generated.',
  simulationTitle: 'SIMULATION.',
  simulationBody:
    'This server runs AI in simulation. No AI provider is contacted, saved keys are not used, and every result and figure below is made up.',
  /** What this version does with a key, shown whenever AI is switched on. */
  scope:
    'The key is used for AI writing help: “Improve with AI” in the composer and a version of a post for each Facebook Group. They send only the text you ask them to work on, and only when someone presses the button.',
  managersOnly: 'Only owners and admins can manage AI providers.',

  noKey: 'No key saved',
  addKey: 'Add key',
  testConnection: 'Test connection',
  replaceKey: 'Replace key',
  remove: 'Remove',
  available: 'Available for AI features in this workspace',

  modelLabel: 'Default model',
  chooseModel: 'Choose model',
  modelsLoading: 'Loading models…',
  modelsEmpty: 'This key has no models available.',
  noDefaultModel: 'No default model',
  modelHint: 'Cost can be estimated only for models with a price on record.',

  testNeedsModel: 'Choose a default model to test.',
  testRunning: 'Testing the connection…',
  simulatedTestPassed: 'Simulated test passed. No AI provider was contacted.',
  testModelsNotListed: 'This key may not read the model list.',
  /** Only for a failed test that arrived without a message, which the API never sends. */
  testFailed: 'The connection test failed.',

  keyDialogDescription:
    'The key is encrypted before it is stored. Afterwards only its last 4 characters are shown.',
  keyDialogAnthropicScope:
    'Use a key that is scoped to one workspace at Anthropic. Other keys are refused.',
  keyDialogReplace: 'The saved key is replaced and has to be tested again.',
  apiKeyLabel: 'API key',
  passwordLabel: 'Confirm with your password',
  keyIsPassword: 'That is your password, not an API key',
  cancel: 'Cancel',
  saveKey: 'Save key',
  removeKey: 'Remove key',

  usageLoading: "Loading this month's usage",
  usageFailed: "This month's usage could not be loaded.",
  usageCalls: 'Calls',
  usageTokensIn: 'Tokens in',
  usageTokensOut: 'Tokens out',
  usageCost: 'Estimated cost',
  usageEstimateNote:
    "An estimate from list prices recorded in SocialHub. The provider's invoice is the real figure.",
  usageNone: 'No AI calls this month.',
  simulatedUsageTitle: 'SIMULATED USAGE.',
  simulatedUsageBody:
    'Made-up figures from simulation. No AI provider was contacted and nothing was billed.',
});

/* ------------------------------------------------------------ key status */

// Maps, not object lookups: a value the server sent must never resolve to an inherited property.
const STATUS_LABELS = new Map([
  [S.UNTESTED, 'Not tested'],
  [S.VALID, 'Last test passed'],
  [S.INVALID, 'Key rejected'],
  [S.ERROR, 'Last test failed'],
]);

const STATUS_TONES = new Map([
  [S.UNTESTED, 'neutral'],
  [S.VALID, 'success'],
  [S.INVALID, 'danger'],
  [S.ERROR, 'warning'],
]);

/** The outcome of a test that contacted nobody. "Not tested" needs no other word. */
const SIMULATED_STATUS_LABELS = new Map([
  [S.VALID, 'Simulated test passed'],
  [S.INVALID, 'Simulated test: key rejected'],
  [S.ERROR, 'Simulated test failed'],
]);

/**
 * What the last connection test says about a saved key. `simulated` is the server's AI mode
 * (GET /ai/status): while it simulates, every test outcome it reports comes from a simulated
 * test and is named as one, so it is never read as a provider having accepted the key.
 */
export function providerStatusLabel(status, { simulated = false } = {}) {
  return (
    (simulated ? SIMULATED_STATUS_LABELS.get(status) : undefined) ??
    STATUS_LABELS.get(status) ??
    'Unknown'
  );
}

/** The Badge tone that goes with providerStatusLabel. Violet is the colour of simulation. */
export function providerStatusTone(status, { simulated = false } = {}) {
  if (simulated && SIMULATED_STATUS_LABELS.has(status)) return 'violet';
  return STATUS_TONES.get(status) ?? 'neutral';
}

/** The saved key as it is shown: masked, with the four characters the server kept readable. */
export function keyEndingLine(keyLast4) {
  return `Key ending in ••••${keyLast4 ?? ''}`;
}

/** The exact moment behind a relative time (a tooltip); null when the value is not a date. */
export function exactTime(value) {
  if (Number.isNaN(Date.parse(value ?? ''))) return null;
  return formatDate(value, { dateStyle: 'medium', timeStyle: 'short' });
}

/** "Saved 2 days ago by Olivia Owner." */
export function savedLine(provider, now = Date.now()) {
  const by = provider.keySetBy?.name ? ` by ${provider.keySetBy.name}` : '';
  return `Saved ${timeAgo(provider.keySetAt, now)}${by}.`;
}

/**
 * The last recorded connection test of a key. A simulated one begins "Simulated test". A
 * failed one ends with the server's own message, unchanged: it names the provider and says
 * what went wrong.
 */
export function lastTestLine(lastTest, now = Date.now()) {
  const lead = lastTest.simulated ? 'Simulated test' : 'Tested';
  const model = lastTest.model ? ` with ${lastTest.model}` : '';
  const line = `${lead} ${timeAgo(lastTest.at, now)}${model}`;
  return !lastTest.ok && lastTest.message ? `${line}: ${lastTest.message}` : `${line}.`;
}

/** While AI is switched off on the server, a saved key can only be removed. */
export function storedUnusedLine(name) {
  return `${name}: a key is stored but not used.`;
}

/** The one line a member sees who may use AI but not manage it. No key detail. */
export function readOnlyLine(provider, { simulated = false } = {}) {
  if (!provider.configured) return `${provider.name}: no key saved`;
  const status = providerStatusLabel(provider.status, { simulated }).toLowerCase();
  return `${provider.name}: key saved, ${status}`;
}

/* ---------------------------------------------------------- models, test */

/** The stored default model, shown until the person asks for the list to choose from. */
export function defaultModelLine(defaultModel) {
  return defaultModel ? `Default model: ${defaultModel}` : 'Default model: none chosen';
}

/** A stored default the provider no longer lists stays selectable, and says what it is. */
export function unlistedModelLabel(id) {
  return `${id} (not in this key's list)`;
}

export function modelsFailedText(error) {
  return `The model list could not be loaded: ${requestErrorMessage(error)}`;
}

const TEMPORARY = 'This is usually temporary. Test again later.';

const TEST_HINTS = new Map([
  [K.AUTH, 'Check the key and save it again.'],
  [K.PERMISSION, 'The key may not have access to this model.'],
  [K.QUOTA_EXHAUSTED, 'Check billing with the provider.'],
  [K.RATE_LIMITED, 'Wait a little, then test again.'],
  [K.OVERLOADED, TEMPORARY],
  [K.TRANSIENT, TEMPORARY],
  [K.TIMEOUT, TEMPORARY],
  [K.MODEL_NOT_FOUND, 'Choose another default model.'],
]);

/**
 * What a person can do about a failed connection test, or null when the provider's own message
 * is all there is to say (an invalid request, a blocked answer, an unexpected answer).
 */
export function testHint(kind) {
  return TEST_HINTS.get(kind) ?? null;
}

const isCount = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * A passed test: "Anthropic answered. 14 tokens in, 3 out, 812 ms." A simulated one says so
 * and shows no figures: they would be made up. A figure the server did not send is left out;
 * a provider that reported no token counts is not shown as having used none.
 *
 * `modelsListed: false` means the provider refused to list its models and answered the test
 * all the same (some keys may generate but not list). The key works, and the person is told
 * why "Choose model" will not.
 */
export function testPassedText(name, test) {
  if (test.simulated) return AI_TEXT.simulatedTestPassed;
  const { inputTokens, outputTokens } = test.usage ?? {};
  const figures = [
    ...(isCount(inputTokens) && isCount(outputTokens)
      ? [`${inputTokens} tokens in`, `${outputTokens} out`]
      : []),
    ...(isCount(test.latencyMs) ? [`${test.latencyMs} ms`] : []),
  ];
  const answered =
    figures.length > 0 ? `${name} answered. ${figures.join(', ')}.` : `${name} answered.`;
  return test.modelsListed === false ? `${answered} ${AI_TEXT.testModelsNotListed}` : answered;
}

/** A failed test: the server's message as it is, then what to do about it, when we know. */
export function testFailedText(test) {
  return [test.message, testHint(test.kind)].filter(Boolean).join(' ') || AI_TEXT.testFailed;
}

/** The colour of a failed test: red when the key itself was refused, amber for anything else. */
export function testFailureTone(kind) {
  return kind === K.AUTH || kind === K.PERMISSION ? 'danger' : 'warning';
}

/**
 * What to show for a request the API refused: the message of the field it names, else its main
 * message.
 */
export function requestErrorMessage(error) {
  const [field] = Object.values(error?.details?.fields ?? {}).filter(
    (value) => typeof value === 'string' && value,
  );
  return field ?? error?.message ?? 'Something went wrong. Please try again.';
}

/**
 * A connection test the API refused to run. One refusal has its own words on the card: the
 * provider listed its models but none is chosen (it can happen when the card's own attempt to
 * read the list failed, the only case in which a test is offered without a model).
 */
export function testRefusedText(error) {
  return error?.details?.fields?.model ? AI_TEXT.testNeedsModel : requestErrorMessage(error);
}

/* ---------------------------------------------------------------- dialogs */

const article = (name) => (/^[aeiou]/i.test(name) ? 'an' : 'a');

export function addKeyTitle(name) {
  return `Add ${article(name)} ${name} key`;
}

export function replaceKeyTitle(name) {
  return `Replace the ${name} key`;
}

/**
 * What saving a key does, what is and is not sent to the provider, and what happens to the key
 * later, said before the person confirms. The points are exact on purpose: the server uses a
 * key only for a model list, a connection test, or writing help someone asked for.
 * `provider` is an entry of GET /ai/providers (`{ provider, name }`).
 */
export function keyDialogPoints(provider, replacing) {
  const { name } = provider;
  return [
    `Saving the key sends nothing to ${name}.`,
    `Choosing a default model reads ${name}'s list of models with this key, and a connection test sends one fixed sentence. Neither sends anything from this workspace.`,
    `AI writing help (“Improve with AI” and group versions) sends the text someone asks it to work on to ${name}, only when they press the button, under that provider's terms. ${name} bills the owner of the key.`,
    `The key stays in this workspace if you leave it. Remove it first, or revoke it at ${name}.`,
    // SocialHub sends no workspace id to Anthropic, so only a key bound to one works there.
    ...(provider.provider === AI_PROVIDERS.ANTHROPIC ? [AI_TEXT.keyDialogAnthropicScope] : []),
    ...(replacing ? [AI_TEXT.keyDialogReplace] : []),
  ];
}

export function acknowledgeLabel(name) {
  return `I understand what is sent to ${name} and who is billed.`;
}

export function keySavedToast(name) {
  return `${name} key saved`;
}

export function removeKeyTitle(name) {
  return `Remove the ${name} key?`;
}

export function removeKeyDescription(name) {
  return `The encrypted key is deleted from SocialHub. The key stays valid at ${name} until you revoke it there.`;
}

export function keyRemovedToast(name) {
  return `${name} key removed`;
}

/* ------------------------------------------------------------------ usage */

/** `period` is the usage month as the server names it (`2026-11`), always a UTC month. */
export function usageHeading(period) {
  return `Usage this month (${period}, UTC)`;
}

export function failedCallsNote(failed) {
  return `${failed} of them failed.`;
}

export function unpricedNote(count) {
  return count === 1
    ? '1 call used a model with no price on record and is not in the estimate.'
    : `${count} calls used a model with no price on record and are not in the estimate.`;
}

const USD = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

/**
 * Micro-dollars (millionths of a US dollar, how the API counts estimated cost) as US dollars
 * with up to four decimals: one call costs a fraction of a cent. Null when there is no figure,
 * so an unknown cost is shown as unknown and never as $0.00.
 */
export function formatUsdMicros(micros) {
  return isCount(micros) ? USD.format(micros / 1e6) : null;
}

/** The provider that will write, as the server picks it: Gemini first, switched on, with a model. */
const ORDER = ['GEMINI', 'ANTHROPIC', 'OPENAI'];
export function readyProvider(status) {
  return (
    (status?.providers ?? [])
      .filter((p) => p.configured && p.enabled && p.defaultModel)
      .sort((a, b) => ORDER.indexOf(a.provider) - ORDER.indexOf(b.provider))[0] ?? null
  );
}
