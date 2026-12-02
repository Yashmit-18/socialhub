/** Test data shaped like the AI API answers (MOCKED: no server and no AI provider). */
export const WS = 'w1';
export const BASE = `/workspaces/${WS}`;

export const workspace = (role = 'OWNER') => ({
  id: WS,
  name: 'Acme Social',
  slug: 'acme',
  timezone: 'UTC',
  membership: {
    id: 'm1',
    role,
    permissions: [],
    accountAccess: { mode: 'ALL', socialAccountIds: [] },
  },
});

/** The three providers in the order the API lists them. */
const IDENTITIES = [
  { provider: 'ANTHROPIC', slug: 'anthropic', name: 'Anthropic' },
  { provider: 'OPENAI', slug: 'openai', name: 'OpenAI' },
  { provider: 'GEMINI', slug: 'gemini', name: 'Google Gemini' },
];

const identity = (provider) => IDENTITIES.find((entry) => entry.provider === provider);

/**
 * One entry of GET /ai/providers, as an owner or admin gets it. Without `configured: true` it
 * is a provider with no key; with it, a key saved by Olivia and not tested yet. A view never
 * holds a key, only `keyLast4`.
 */
export const providerView = ({ provider = 'ANTHROPIC', configured = false, ...overrides } = {}) => {
  const none = {
    ...identity(provider),
    configured: false,
    keyLast4: null,
    enabled: false,
    defaultModel: null,
    status: null,
    lastTest: null,
    keySetAt: null,
    keySetBy: null,
    consent: null,
    updatedAt: null,
  };
  if (!configured) return { ...none, ...overrides };
  return {
    ...none,
    configured: true,
    keyLast4: 'CDEF',
    enabled: true,
    status: 'UNTESTED',
    keySetAt: '2026-11-28T10:00:00.000Z',
    keySetBy: { id: 'u1', name: 'Olivia Owner' },
    consent: {
      acceptedAt: '2026-11-28T10:00:00.000Z',
      acceptedBy: { id: 'u1', name: 'Olivia Owner' },
      version: 1,
      current: true,
    },
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...overrides,
  };
};

/** What GET /ai/status says about a provider: that it has a key and how its test went. */
export const statusProvider = (view) => ({
  provider: view.provider,
  slug: view.slug,
  name: view.name,
  configured: view.configured,
  enabled: view.enabled,
  status: view.status,
  defaultModel: view.defaultModel,
});

/**
 * GET /ai/status. `mode` sets the fields that follow from it. `providers` is null for a member
 * who may not use AI (a viewer).
 */
export const aiStatus = ({ mode = 'LIVE', ...overrides } = {}) => {
  const off = mode === 'DISABLED';
  return {
    mode,
    enabled: !off,
    simulated: mode === 'SIMULATED',
    reason: off ? 'AI_DISABLED' : null,
    message: off ? 'AI features are not switched on for this site.' : null,
    limits: { maxOutputTokens: 2048 },
    providers: IDENTITIES.map(({ provider }) => statusProvider(providerView({ provider }))),
    ...overrides,
  };
};

const usageBlock = (overrides = {}) => ({
  executions: 0,
  succeeded: 0,
  failed: 0,
  inputTokens: 0,
  outputTokens: 0,
  estimatedCostMicros: 0,
  unpricedExecutions: 0,
  byProvider: [],
  ...overrides,
});

/** GET /ai/usage: a month without calls unless `live` or `simulated` counters are given. */
export const aiUsage = ({ live, simulated, ...overrides } = {}) => ({
  period: '2026-11',
  periodTimeZone: 'UTC',
  currency: 'USD',
  costIsEstimate: true,
  live: usageBlock(live),
  // A simulated call is never priced.
  simulated: usageBlock({ estimatedCostMicros: null, ...simulated }),
  ...overrides,
});

/** GET /ai/providers/:provider/models. `items` are model ids or whole entries. */
export const aiModels = (items = ['test-model-a', 'test-model-b'], overrides = {}) => ({
  provider: 'ANTHROPIC',
  simulated: false,
  items: items.map((item) =>
    typeof item === 'string'
      ? {
          id: item,
          displayName: null,
          inputTokenLimit: null,
          outputTokenLimit: null,
          structuredOutput: null,
          priced: false,
        }
      : item,
  ),
  ...overrides,
});

/** The `test` part of POST /ai/providers/:provider/test: a test that passed. */
export const testResult = (overrides = {}) => ({
  ok: true,
  stage: 'GENERATION',
  simulated: false,
  model: 'test-model-a',
  // False only when the provider refused to list its models and the test went on all the same.
  modelsListed: true,
  kind: null,
  message: null,
  latencyMs: 812,
  usage: { inputTokens: 14, outputTokens: 3 },
  executionId: 'e00000000000000000000001',
  at: '2026-11-30T09:00:00.000Z',
  ...overrides,
});
