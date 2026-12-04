// AI providers card (Settings). MOCKED FRONTEND TESTS: the SocialHub API is mocked with fetch;
// nothing here talks to a real server or to an AI provider. The API side is tested in
// apps/api/test/ai.*.test.js.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { AiProvidersSettings } from './AiProvidersSettings.jsx';
import {
  BASE,
  aiModels,
  aiStatus,
  aiUsage,
  providerView,
  statusProvider,
  testResult,
  workspace,
} from './fixtures.js';

// Dialog-heavy tests are slow when the whole suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const STATUS = `GET ${BASE}/ai/status`;
const PROVIDERS = `GET ${BASE}/ai/providers`;
const USAGE = `GET ${BASE}/ai/usage`;
const MODELS = (slug) => `GET ${BASE}/ai/providers/${slug}/models`;
const SAVE = (slug) => `PUT ${BASE}/ai/providers/${slug}`;
const UPDATE = (slug) => `PATCH ${BASE}/ai/providers/${slug}`;
const REMOVE = (slug) => `DELETE ${BASE}/ai/providers/${slug}`;
const TEST = (slug) => `POST ${BASE}/ai/providers/${slug}/test`;

const ORDER = ['ANTHROPIC', 'OPENAI', 'GEMINI'];
/** A made-up key in the shape of a real one. Its last four characters are CDEF. */
const KEY = 'sk-test-SECRET-0123456789abcdefABCDEF';
const PASSWORD = 'Secret-pass-123';

const SCOPE_NOTE =
  'The key is used for AI writing help: “Improve with AI” in the composer and a version of a post for each Facebook Group. They send only the text you ask them to work on, and only when someone presses the button.';
const MANAGERS_ONLY = 'Only owners and admins can manage AI providers.';
const USAGE_HEADING = 'Usage this month (2026-11, UTC)';
const REJECTED = 'Anthropic did not accept this API key.';

/**
 * Renders the card against a small stand-in for the API. It keeps one record per provider, so
 * a save, a change, a test or a removal shows in the next read, as on the real server.
 * `saved` are the providers that start with a key; `routes(server)` replaces single routes and
 * can use `server.find`, `server.store`, `server.runTest` and the default `server.routes`.
 */
function setup({
  role = 'OWNER',
  mode = 'LIVE',
  saved = [],
  usage = aiUsage(),
  models = aiModels(),
  routes = () => ({}),
} = {}) {
  let views = ORDER.map(
    (provider) => saved.find((view) => view.provider === provider) ?? providerView({ provider }),
  );
  let saves = 0;

  const server = {
    find: (slug) => views.find((view) => view.slug === slug),
    store(view) {
      views = views.map((current) => (current.provider === view.provider ? view : current));
      return view;
    },
    /** A connection test: its result, and the key's status and last test changed to match. */
    runTest(slug, overrides = {}) {
      const before = server.find(slug);
      const test = testResult({
        model: before.defaultModel,
        simulated: mode === 'SIMULATED',
        ...overrides,
      });
      const { at, ok, simulated, stage, model, kind, message, latencyMs } = test;
      const status = ok ? 'VALID' : ['AUTH', 'PERMISSION'].includes(kind) ? 'INVALID' : 'ERROR';
      const provider = server.store({
        ...before,
        status,
        lastTest: { at, ok, simulated, stage, model, kind, message, latencyMs },
      });
      return jsonResponse(200, { test, provider });
    },
  };

  const forProvider = (slug) => ({
    [MODELS(slug)]: () => jsonResponse(200, models),
    [SAVE(slug)]: ({ init }) => {
      const { apiKey } = JSON.parse(init.body);
      const before = server.find(slug);
      saves += 1;
      // A replaced key keeps its switch and its default model, and has to be tested again.
      const provider = server.store(
        providerView({
          provider: before.provider,
          configured: true,
          keyLast4: apiKey.slice(-4),
          enabled: before.configured ? before.enabled : true,
          defaultModel: before.defaultModel,
          keySetAt: `2026-11-30T10:00:0${saves}.000Z`,
        }),
      );
      return jsonResponse(200, { provider });
    },
    [UPDATE(slug)]: ({ init }) =>
      jsonResponse(200, {
        provider: server.store({ ...server.find(slug), ...JSON.parse(init.body) }),
      }),
    [REMOVE(slug)]: () => {
      server.store(providerView({ provider: server.find(slug).provider }));
      return jsonResponse(204);
    },
    [TEST(slug)]: () => server.runTest(slug),
  });

  server.routes = {
    [STATUS]: () =>
      jsonResponse(
        200,
        // A viewer may not use AI and is told nothing about the providers.
        aiStatus({ mode, providers: role === 'VIEWER' ? null : views.map(statusProvider) }),
      ),
    [PROVIDERS]: () => jsonResponse(200, { items: views }),
    [USAGE]: () => jsonResponse(200, usage),
    ...forProvider('anthropic'),
    ...forProvider('openai'),
    ...forProvider('gemini'),
  };

  const mock = mockFetch({ ...server.routes, ...routes(server) });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container, unmount } = render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={workspace(role)}>
        <AiProvidersSettings />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, server, queryClient, container, unmount };
}

/** The list item of one provider, found by its heading. */
const findRow = async (name) =>
  (await screen.findByRole('heading', { level: 3, name })).closest('li');
const requested = (mock) => mock.calls.map((call) => call.key);
/** Every request for a model list: each one makes the server call a provider with a key. */
const modelRequests = (mock) => requested(mock).filter((key) => key.endsWith('/models'));
const bodyOf = (mock, key) => JSON.parse(mock.calls.findLast((call) => call.key === key).init.body);
/** The label and figure of a stat tile as one string ("Calls3"); `index` picks among equals. */
const tile = (scope, label, index = 0) =>
  within(scope).getAllByText(label)[index].parentElement.textContent;
const modelSelect = (row) => within(row).getByLabelText('Default model');
const optionsOf = (select) =>
  within(select)
    .getAllByRole('option')
    .map((option) => option.textContent);
const testButton = (row) => within(row).getByRole('button', { name: 'Test connection' });
const alertSays = (row, text) =>
  waitFor(() => expect(within(row).getByRole('alert').textContent).toBe(text));

/** Presses "Choose model" in a provider's row and waits until its list can be used. */
async function askForModels(row) {
  await userEvent.click(within(row).getByRole('button', { name: 'Choose model' }));
  await waitFor(() => expect(modelSelect(row)).toBeEnabled());
  return modelSelect(row);
}

async function openKeyDialog(row, button, title) {
  await userEvent.click(within(row).getByRole('button', { name: button }));
  return screen.findByRole('dialog', { name: title });
}

async function fillKeyDialog(dialog, { key = KEY, password = PASSWORD } = {}) {
  await userEvent.type(within(dialog).getByLabelText('API key'), key);
  await userEvent.click(within(dialog).getByRole('checkbox'));
  await userEvent.type(within(dialog).getByLabelText('Confirm with your password'), password);
}

const saveKey = (dialog) =>
  userEvent.click(within(dialog).getByRole('button', { name: 'Save key' }));
const dialogClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

/** A model list the provider refused to give, as the API reports it. */
const listRefused = () =>
  apiError(502, 'AI_PROVIDER_ERROR', REJECTED, {
    provider: 'ANTHROPIC',
    kind: 'AUTH',
    retryable: false,
    retryAfterMs: null,
  });

/** What GET /ai/providers says about a test: `lastTest` of a provider view. */
const lastTest = (overrides = {}) => ({
  at: '2026-11-30T09:00:00.000Z',
  ok: true,
  simulated: false,
  stage: 'GENERATION',
  model: 'test-model-a',
  kind: null,
  message: null,
  latencyMs: 812,
  ...overrides,
});

/** A promise a route can wait on, so a test can look at the screen while a request is open. */
function gate() {
  let open;
  const closed = new Promise((resolve) => {
    open = resolve;
  });
  return { closed, open };
}

beforeEach(() => {
  setAccessToken('test-token');
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe('AI providers card', () => {
  it('shows that AI is not switched on for this site and offers no key form when the server mode is disabled', async () => {
    const { mock } = setup({ mode: 'DISABLED' });
    const notice = await screen.findByRole('region', {
      name: 'AI features are not switched on for this site.',
    });
    expect(
      within(notice).getByText(
        'A server administrator must set AI_MODE on the API server. Until then no AI provider is contacted and nothing is generated.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Off')).toBeInTheDocument();

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('No key saved')).toBeNull();
    expect(screen.queryByLabelText('API key')).toBeNull();
    expect(screen.queryByText(SCOPE_NOTE)).toBeNull();
    expect(screen.queryByText(/Usage this month/)).toBeNull();
    // Nothing is asked for that the server would answer with 503.
    expect(requested(mock)).toEqual([STATUS]);
  });

  it('lets a manager remove a stored key while AI is disabled', async () => {
    const { mock } = setup({
      mode: 'DISABLED',
      saved: [providerView({ provider: 'OPENAI', configured: true, status: 'VALID' })],
    });
    const line = await screen.findByText('OpenAI: a key is stored but not used.');
    // Only providers that have a key are listed.
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText(/Key ending in/)).toBeNull();

    await userEvent.click(within(line.closest('li')).getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove the OpenAI key?' });
    expect(
      within(dialog).getByText(
        'The encrypted key is deleted from SocialHub. The key stays valid at OpenAI until you revoke it there.',
      ),
    ).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Confirm with your password'), PASSWORD);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove key' }));

    await waitFor(() => expect(mock.count(REMOVE('openai'))).toBe(1));
    expect(bodyOf(mock, REMOVE('openai'))).toEqual({ password: PASSWORD });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('OpenAI key removed'));
    await waitFor(() =>
      expect(screen.queryByText('OpenAI: a key is stored but not used.')).toBeNull(),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mock.count(PROVIDERS)).toBe(0);
  });

  it('says what writing help sends, and when', async () => {
    setup();
    expect(await screen.findByText(SCOPE_NOTE)).toBeInTheDocument();
    expect(screen.getByText('On')).toBeInTheDocument();
    expect(
      screen.getByText(
        'API keys this workspace uses for AI features. Each provider bills the owner of its key.',
      ),
    ).toBeInTheDocument();
  });

  it('labels simulation and says no provider is contacted', async () => {
    setup({ mode: 'SIMULATED' });
    const notice = (await screen.findByText('SIMULATION.')).closest('[role="note"]');
    expect(notice).toHaveTextContent(
      'SIMULATION. This server runs AI in simulation. No AI provider is contacted, saved keys are not used, and every result and figure below is made up.',
    );
    expect(screen.getByText('Simulated')).toBeInTheDocument();
    expect(screen.queryByText('On')).toBeNull();
    // Everything else works as it does live.
    expect(screen.getByText(SCOPE_NOTE)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Add key' })).toHaveLength(3);
  });

  it('lists the three providers with no key saved', async () => {
    const { mock } = setup();
    for (const name of ['Anthropic', 'OpenAI', 'Google Gemini']) {
      const row = await findRow(name);
      expect(within(row).getByText('No key saved')).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: 'Add key' })).toHaveAccessibleDescription(
        name,
      );
    }
    await screen.findByRole('heading', { level: 3, name: USAGE_HEADING });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Anthropic',
      'OpenAI',
      'Google Gemini',
      USAGE_HEADING,
    ]);
    // A provider without a key has no model to choose and nothing to test.
    expect(requested(mock).sort()).toEqual([PROVIDERS, STATUS, USAGE].sort());
    expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Choose model' })).toBeNull();
  });

  it('saves a key only with the acknowledgement and the password, and sends exactly those three fields', async () => {
    const { mock } = setup();
    const row = await findRow('Anthropic');
    const dialog = await openKeyDialog(row, 'Add key', 'Add an Anthropic key');
    expect(
      within(dialog).getByText(
        'The key is encrypted before it is stored. Afterwards only its last 4 characters are shown.',
      ),
    ).toBeInTheDocument();

    // The key alone is not enough. It is pasted with spaces around it.
    await userEvent.type(within(dialog).getByLabelText('API key'), `  ${KEY} `);
    await saveKey(dialog);
    expect(
      await within(dialog).findByText('Confirm that you understand what is sent to the provider'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Password is required')).toBeInTheDocument();
    expect(mock.count(SAVE('anthropic'))).toBe(0);

    await userEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'I understand what is sent to Anthropic and who is billed.',
      }),
    );
    await userEvent.type(within(dialog).getByLabelText('Confirm with your password'), PASSWORD);
    await saveKey(dialog);

    await waitFor(() => expect(mock.count(SAVE('anthropic'))).toBe(1));
    expect(bodyOf(mock, SAVE('anthropic'))).toEqual({
      apiKey: KEY,
      password: PASSWORD,
      acknowledgeDataSharing: true,
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Anthropic key saved'));
    await dialogClosed();
    expect(within(row).getByText('Key ending in ••••CDEF')).toBeInTheDocument();
    expect(within(row).getByText('Not tested')).toBeInTheDocument();
    expect(within(row).getByText(/^Saved .+ by Olivia Owner\.$/)).toBeInTheDocument();
  });

  it('the key field is a text field that password managers are told to ignore', async () => {
    setup();
    const dialog = await openKeyDialog(await findRow('OpenAI'), 'Add key', 'Add an OpenAI key');
    // In a password field a browser would take the provider key for the account password:
    // offer to save it as one, and fill the real password in here.
    const keyField = within(dialog).getByLabelText('API key');
    expect(keyField).toHaveAttribute('type', 'text');
    expect(keyField).toHaveAttribute('autocomplete', 'off');
    expect(keyField).toHaveAttribute('autocapitalize', 'off');
    expect(keyField).toHaveAttribute('autocorrect', 'off');
    expect(keyField).toHaveAttribute('spellcheck', 'false');
    expect(keyField).toHaveAttribute('data-1p-ignore');
    expect(keyField).toHaveAttribute('data-lpignore', 'true');
    // The account password stays a password field, the only one in the form.
    const password = within(dialog).getByLabelText('Confirm with your password');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(dialog.querySelectorAll('input[type="password"]')).toHaveLength(1);
  });

  it('refuses a key that is the same as the password', async () => {
    const { mock } = setup();
    const row = await findRow('Anthropic');
    const dialog = await openKeyDialog(row, 'Add key', 'Add an Anthropic key');
    // Long enough to pass for a key: the mix-up a browser's autofill can cause.
    const password = 'Correct-horse-battery-staple-42';
    await fillKeyDialog(dialog, { key: password, password });
    await saveKey(dialog);

    expect(
      await within(dialog).findByText('That is your password, not an API key'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('API key')).toBeInvalid();
    // Nothing was sent: the password never travels as a key.
    expect(mock.count(SAVE('anthropic'))).toBe(0);
    expect(within(row).getByText('No key saved')).toBeInTheDocument();
  });

  it('tells the person that the key stays in the workspace if they leave, and that an Anthropic key must be scoped to a workspace', async () => {
    setup();
    const points = (dialog) =>
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent);

    const anthropic = await openKeyDialog(
      await findRow('Anthropic'),
      'Add key',
      'Add an Anthropic key',
    );
    expect(points(anthropic)).toEqual([
      'Saving the key sends nothing to Anthropic.',
      "Choosing a default model reads Anthropic's list of models with this key, and a connection test sends one fixed sentence. Neither sends anything from this workspace.",
      "AI writing help (“Improve with AI” and group versions) sends the text someone asks it to work on to Anthropic, only when they press the button, under that provider's terms. Anthropic bills the owner of the key.",
      'The key stays in this workspace if you leave it. Remove it first, or revoke it at Anthropic.',
      'Use a key that is scoped to one workspace at Anthropic. Other keys are refused.',
    ]);
    await userEvent.click(within(anthropic).getByRole('button', { name: 'Cancel' }));
    await dialogClosed();

    // The other providers have no such rule, and are named in their own dialog.
    const gemini = await openKeyDialog(
      await findRow('Google Gemini'),
      'Add key',
      'Add a Google Gemini key',
    );
    expect(points(gemini)).toEqual([
      'Saving the key sends nothing to Google Gemini.',
      "Choosing a default model reads Google Gemini's list of models with this key, and a connection test sends one fixed sentence. Neither sends anything from this workspace.",
      "AI writing help (“Improve with AI” and group versions) sends the text someone asks it to work on to Google Gemini, only when they press the button, under that provider's terms. Google Gemini bills the owner of the key.",
      'The key stays in this workspace if you leave it. Remove it first, or revoke it at Google Gemini.',
    ]);
  });

  it('shows a wrong password next to the field', async () => {
    const { mock } = setup({
      routes: () => ({
        [SAVE('gemini')]: () =>
          apiError(422, 'VALIDATION_ERROR', 'Some fields are invalid', {
            fields: { password: 'Password is incorrect' },
          }),
      }),
    });
    const row = await findRow('Google Gemini');
    const dialog = await openKeyDialog(row, 'Add key', 'Add a Google Gemini key');
    await fillKeyDialog(dialog, { password: 'wrong-one-123' });
    await saveKey(dialog);

    expect(await within(dialog).findByText('Password is incorrect')).toBeInTheDocument();
    const field = within(dialog).getByLabelText('Confirm with your password');
    expect(field).toHaveAccessibleDescription('Password is incorrect');
    expect(field).toBeInvalid();
    expect(mock.count(SAVE('gemini'))).toBe(1);
    expect(toast.success).not.toHaveBeenCalled();
    expect(within(row).getByText('No key saved')).toBeInTheDocument();
  });

  it('never shows a saved key, only its last four characters', async () => {
    const { queryClient } = setup({
      saved: [providerView({ provider: 'ANTHROPIC', configured: true, keyLast4: 'WXYZ' })],
    });
    // A key saved earlier arrives as its last four characters and nothing else.
    expect(
      await within(await findRow('Anthropic')).findByText('Key ending in ••••WXYZ'),
    ).toBeInTheDocument();

    // A key saved now is not shown again once the dialog is gone.
    const row = await findRow('OpenAI');
    const dialog = await openKeyDialog(row, 'Add key', 'Add an OpenAI key');
    await fillKeyDialog(dialog);
    await saveKey(dialog);
    await dialogClosed();
    expect(await within(row).findByText('Key ending in ••••CDEF')).toBeInTheDocument();

    expect(document.body.innerHTML).not.toContain('SECRET');
    for (const control of document.querySelectorAll('input, select, textarea')) {
      expect(control.value).not.toContain('SECRET');
    }
    // Nothing keeps it either: not the answers that were read, not the request that saved it.
    await waitFor(() => {
      const kept = JSON.stringify([
        queryClient
          .getQueryCache()
          .getAll()
          .map((query) => query.state.data),
        queryClient
          .getMutationCache()
          .getAll()
          .map((mutation) => mutation.state.variables),
      ]);
      expect(kept).not.toContain('SECRET');
      expect(kept).not.toContain(PASSWORD);
    });
  });

  it('clears the key field when the dialog closes', async () => {
    setup();
    const row = await findRow('Anthropic');
    const open = () => openKeyDialog(row, 'Add key', 'Add an Anthropic key');

    let dialog = await open();
    await fillKeyDialog(dialog);
    expect(within(dialog).getByLabelText('API key')).toHaveValue(KEY);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await dialogClosed();
    // Nothing of the form is left in the page.
    expect(document.querySelector('input')).toBeNull();
    expect(document.body.innerHTML).not.toContain('SECRET');

    dialog = await open();
    expect(within(dialog).getByLabelText('API key')).toHaveValue('');
    expect(within(dialog).getByLabelText('Confirm with your password')).toHaveValue('');
    expect(within(dialog).getByRole('checkbox')).not.toBeChecked();

    // The same when it is dismissed with the Escape key.
    await userEvent.type(within(dialog).getByLabelText('API key'), KEY);
    await userEvent.keyboard('{Escape}');
    await dialogClosed();
    dialog = await open();
    expect(within(dialog).getByLabelText('API key')).toHaveValue('');
  });

  it('saving a key does not request the model list', async () => {
    const { mock } = setup({
      saved: [providerView({ provider: 'OPENAI', configured: true, defaultModel: 'test-model-a' })],
    });
    // A first key: it is stored, and nobody is asked anything with it.
    const row = await findRow('Anthropic');
    let dialog = await openKeyDialog(row, 'Add key', 'Add an Anthropic key');
    await fillKeyDialog(dialog);
    await saveKey(dialog);
    await dialogClosed();
    expect(within(row).getByText('Default model: none chosen')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Choose model' })).toBeInTheDocument();
    expect(modelRequests(mock)).toEqual([]);

    // A replaced key, in a row whose list had been read: the row is back to "not asked", and
    // replacing asked nobody.
    const other = await findRow('OpenAI');
    await askForModels(other);
    expect(modelRequests(mock)).toEqual([MODELS('openai')]);
    dialog = await openKeyDialog(other, 'Replace key', 'Replace the OpenAI key');
    await fillKeyDialog(dialog);
    await saveKey(dialog);
    await dialogClosed();
    expect(within(other).getByText('Default model: test-model-a')).toBeInTheDocument();
    expect(within(other).queryByLabelText('Default model')).toBeNull();
    expect(modelRequests(mock)).toEqual([MODELS('openai')]);

    // The list that was read with the old key is gone: asking again reads it with the new one.
    await askForModels(other);
    expect(modelRequests(mock)).toEqual([MODELS('openai'), MODELS('openai')]);
  });

  it('opening the settings does not request any model list', async () => {
    const { mock } = setup({
      saved: ORDER.map((provider) =>
        providerView({ provider, configured: true, defaultModel: 'test-model-a' }),
      ),
    });
    for (const name of ['Anthropic', 'OpenAI', 'Google Gemini']) {
      const row = await findRow(name);
      expect(within(row).getByText('Default model: test-model-a')).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: 'Choose model' })).toHaveAccessibleDescription(
        name,
      );
      expect(within(row).queryByLabelText('Default model')).toBeNull();
    }
    await screen.findByRole('region', { name: USAGE_HEADING });
    expect(requested(mock).sort()).toEqual([PROVIDERS, STATUS, USAGE].sort());

    // Nor does a connection test or a change on the card: only "Choose model" does.
    const row = await findRow('Anthropic');
    await userEvent.click(testButton(row));
    expect(await within(row).findByText(/^Anthropic answered\./)).toBeInTheDocument();
    await userEvent.click(within(await findRow('OpenAI')).getByRole('checkbox'));
    await waitFor(() => expect(mock.count(UPDATE('openai'))).toBe(1));
    await waitFor(() => expect(mock.count(PROVIDERS)).toBe(3));
    expect(modelRequests(mock)).toEqual([]);
  });

  it('loads the model list when the manager asks for it and saves the chosen default model', async () => {
    const list = gate();
    const { mock } = setup({
      saved: [
        providerView({ configured: true }),
        providerView({ provider: 'OPENAI', configured: true, defaultModel: 'retired-model' }),
      ],
      routes: () => ({
        [MODELS('anthropic')]: async () => {
          await list.closed;
          return jsonResponse(200, aiModels());
        },
      }),
    });
    const row = await findRow('Anthropic');
    expect(within(row).getByText('Default model: none chosen')).toBeInTheDocument();

    await userEvent.click(within(row).getByRole('button', { name: 'Choose model' }));
    expect(modelSelect(row)).toBeDisabled();
    expect(optionsOf(modelSelect(row))).toEqual(['Loading models…']);
    expect(within(row).queryByRole('button', { name: 'Choose model' })).toBeNull();

    list.open();
    await waitFor(() => expect(modelSelect(row)).toBeEnabled());
    expect(optionsOf(modelSelect(row))).toEqual([
      'No default model',
      'test-model-a',
      'test-model-b',
    ]);
    expect(modelSelect(row)).toHaveValue('');
    // The button that was pressed is gone: the keyboard focus goes to what replaced it.
    expect(modelSelect(row)).toHaveFocus();
    expect(
      within(row).getByText('Cost can be estimated only for models with a price on record.'),
    ).toBeInTheDocument();

    await userEvent.selectOptions(modelSelect(row), 'test-model-b');
    await waitFor(() => expect(mock.count(UPDATE('anthropic'))).toBe(1));
    expect(bodyOf(mock, UPDATE('anthropic'))).toEqual({ defaultModel: 'test-model-b' });
    await waitFor(() => expect(mock.count(PROVIDERS)).toBe(2));
    await waitFor(() => expect(modelSelect(row)).toHaveValue('test-model-b'));

    // "No default model" clears it.
    await userEvent.selectOptions(modelSelect(row), 'No default model');
    await waitFor(() => expect(mock.count(UPDATE('anthropic'))).toBe(2));
    expect(bodyOf(mock, UPDATE('anthropic'))).toEqual({ defaultModel: null });
    await waitFor(() => expect(mock.count(PROVIDERS)).toBe(3));
    await waitFor(() => expect(modelSelect(row)).toHaveValue(''));
    // One request, for the one row that was asked about; saving a choice asks nobody again.
    expect(modelRequests(mock)).toEqual([MODELS('anthropic')]);

    // A stored default that the provider no longer lists stays selectable and says what it is.
    const other = await findRow('OpenAI');
    expect(within(other).getByText('Default model: retired-model')).toBeInTheDocument();
    const select = await askForModels(other);
    expect(optionsOf(select)).toEqual([
      'No default model',
      "retired-model (not in this key's list)",
      'test-model-a',
      'test-model-b',
    ]);
    expect(select).toHaveValue('retired-model');
  });

  it('shows a failed model list with its message and a retry', async () => {
    let down = true;
    const { mock } = setup({
      saved: [
        providerView({ provider: 'ANTHROPIC', configured: true }),
        providerView({ provider: 'OPENAI', configured: true }),
      ],
      routes: () => ({
        [MODELS('anthropic')]: () => (down ? listRefused() : jsonResponse(200, aiModels())),
        // A key that works but may use no model at all.
        [MODELS('openai')]: () => jsonResponse(200, aiModels([], { provider: 'OPENAI' })),
      }),
    });
    const row = await findRow('Anthropic');
    await userEvent.click(within(row).getByRole('button', { name: 'Choose model' }));
    expect(
      await within(row).findByText(`The model list could not be loaded: ${REJECTED}`),
    ).toBeInTheDocument();
    expect(within(row).queryByLabelText('Default model')).toBeNull();
    const retry = within(row).getByRole('button', { name: 'Try again' });
    await waitFor(() => expect(retry).toHaveFocus());
    // Not asked again unprompted.
    expect(modelRequests(mock)).toEqual([MODELS('anthropic')]);

    down = false;
    await userEvent.click(retry);
    await waitFor(() => expect(modelSelect(row)).toBeEnabled());
    expect(mock.count(MODELS('anthropic'))).toBe(2);
    expect(within(row).queryByText(/could not be loaded/)).toBeNull();

    const empty = await findRow('OpenAI');
    await userEvent.click(within(empty).getByRole('button', { name: 'Choose model' }));
    expect(await within(empty).findByText('This key has no models available.')).toBeInTheDocument();
    expect(within(empty).queryByLabelText('Default model')).toBeNull();
  });

  it('cannot test without a default model', async () => {
    const { mock } = setup({ saved: [providerView({ configured: true })] });
    const row = await findRow('Anthropic');
    expect(testButton(row)).toBeDisabled();
    expect(within(row).getByText('Choose a default model to test.')).toBeInTheDocument();
    expect(testButton(row)).toHaveAccessibleDescription(
      'Anthropic Choose a default model to test.',
    );
    await userEvent.click(testButton(row));
    expect(mock.count(TEST('anthropic'))).toBe(0);

    // A list that loaded changes nothing: there is a model to choose, so one must be chosen.
    const select = await askForModels(row);
    expect(testButton(row)).toBeDisabled();
    await userEvent.selectOptions(select, 'test-model-a');
    await waitFor(() => expect(testButton(row)).toBeEnabled());
    expect(within(row).queryByText('Choose a default model to test.')).toBeNull();
  });

  it('can test once the model list failed, and shows the key as rejected', async () => {
    let answer;
    const { mock, server } = setup({
      saved: [providerView({ configured: true })],
      routes: () => ({
        [MODELS('anthropic')]: () => listRefused(),
        [TEST('anthropic')]: () => answer(),
      }),
    });
    const row = await findRow('Anthropic');
    expect(testButton(row)).toBeDisabled();

    await userEvent.click(within(row).getByRole('button', { name: 'Choose model' }));
    await within(row).findByText(`The model list could not be loaded: ${REJECTED}`);
    // With no list there is no model to choose, so the test is offered without one: it is how
    // the reason is found and recorded.
    expect(testButton(row)).toBeEnabled();
    expect(within(row).queryByText('Choose a default model to test.')).toBeNull();
    expect(within(row).getByText('Not tested')).toBeInTheDocument();

    // The test starts by listing the models, and fails there for the same reason.
    answer = () =>
      server.runTest('anthropic', {
        ok: false,
        stage: 'MODELS',
        kind: 'AUTH',
        message: REJECTED,
        usage: null,
        executionId: null,
      });
    await userEvent.click(testButton(row));
    await alertSays(row, `${REJECTED} Check the key and save it again.`);
    expect(bodyOf(mock, TEST('anthropic'))).toEqual({});
    expect(within(row).getByText('Key rejected')).toBeInTheDocument();
    expect(within(row).getByText(/^Tested .+: /)).toHaveTextContent(REJECTED);
    // The test did not read the list for the card either.
    expect(modelRequests(mock)).toEqual([MODELS('anthropic')]);

    // The provider gave the server its list after all: then a model has to be chosen first.
    answer = () =>
      apiError(422, 'VALIDATION_ERROR', 'Some fields are invalid', {
        fields: { model: 'Choose a model first' },
      });
    await userEvent.click(testButton(row));
    await alertSays(row, 'Choose a default model to test.');
  });

  it('shows a running test, then tokens and time when it passed', async () => {
    const provider = gate();
    let reported = { inputTokens: 14, outputTokens: 3 };
    const { mock } = setup({
      saved: [providerView({ configured: true, defaultModel: 'test-model-a' })],
      routes: (server) => ({
        [TEST('anthropic')]: async () => {
          await provider.closed;
          return server.runTest('anthropic', { usage: reported });
        },
      }),
    });
    const row = await findRow('Anthropic');
    expect(within(row).getByText('Not tested')).toBeInTheDocument();

    await userEvent.click(testButton(row));
    expect(await within(row).findByText('Testing the connection…')).toHaveAttribute(
      'role',
      'status',
    );
    expect(testButton(row)).toHaveAttribute('aria-busy', 'true');
    expect(testButton(row)).toBeDisabled();
    // The default model is tested: the request names no model and carries no content.
    expect(bodyOf(mock, TEST('anthropic'))).toEqual({});

    provider.open();
    expect(
      await within(row).findByText('Anthropic answered. 14 tokens in, 3 out, 812 ms.'),
    ).toHaveAttribute('role', 'status');
    expect(within(row).queryByText('Testing the connection…')).toBeNull();
    expect(within(row).queryByRole('alert')).toBeNull();
    expect(within(row).getByText('Last test passed')).toBeInTheDocument();
    expect(within(row).getByText(/^Tested .+ with test-model-a\.$/)).toBeInTheDocument();
    expect(testButton(row)).toBeEnabled();

    // A provider that reported no token counts is not shown as having used none.
    reported = { inputTokens: null, outputTokens: null };
    await userEvent.click(testButton(row));
    expect(await within(row).findByText('Anthropic answered. 812 ms.')).toBeInTheDocument();
    expect(within(row).queryByText(/tokens in/)).toBeNull();
  });

  it('says so when a passed test could not read the model list', async () => {
    setup({
      saved: [providerView({ provider: 'OPENAI', configured: true, defaultModel: 'test-model-a' })],
      // A key that may generate but not list models: the list was refused, the test went on.
      routes: (server) => ({
        [TEST('openai')]: () => server.runTest('openai', { modelsListed: false }),
      }),
    });
    const row = await findRow('OpenAI');
    await userEvent.click(testButton(row));
    expect(
      await within(row).findByText(
        'OpenAI answered. 14 tokens in, 3 out, 812 ms. This key may not read the model list.',
      ),
    ).toHaveAttribute('role', 'status');
    // The key works: it is not shown as failed.
    expect(within(row).getByText('Last test passed')).toBeInTheDocument();
    expect(within(row).queryByRole('alert')).toBeNull();
  });

  it("shows the provider's message and a hint for each failure kind", async () => {
    const TEMPORARY = 'This is usually temporary. Test again later.';
    // The messages are the API's own (apps/api/src/integrations/ai/aiError.js), shown unchanged.
    const failures = [
      ['AUTH', REJECTED, 'Check the key and save it again.'],
      [
        'PERMISSION',
        'Anthropic refused this request. The key is not allowed to use this model or feature.',
        'The key may not have access to this model.',
      ],
      [
        'QUOTA_EXHAUSTED',
        'Anthropic reports that this account has no credit left or has reached its spending limit.',
        'Check billing with the provider.',
      ],
      [
        'RATE_LIMITED',
        'Anthropic is limiting requests for this key right now.',
        'Wait a little, then test again.',
      ],
      ['OVERLOADED', 'Anthropic is overloaded right now.', TEMPORARY],
      ['TRANSIENT', 'Anthropic could not be reached or had a temporary problem.', TEMPORARY],
      ['TIMEOUT', 'Anthropic did not answer in time.', TEMPORARY],
      [
        'MODEL_NOT_FOUND',
        'Anthropic does not offer the model "test-model-a" to this key.',
        'Choose another default model.',
      ],
      ['INVALID_REQUEST', 'Anthropic did not accept the request: max_tokens is too small', null],
      ['CONTENT_BLOCKED', 'Anthropic declined to answer this request.', null],
      ['UNKNOWN', 'Anthropic returned an unexpected answer: not JSON', null],
    ];
    let answer;
    const { mock, server } = setup({
      saved: [providerView({ configured: true, defaultModel: 'test-model-a' })],
      routes: () => ({ [TEST('anthropic')]: () => answer() }),
    });
    const row = await findRow('Anthropic');

    for (const [kind, message, hint] of failures) {
      answer = () =>
        server.runTest('anthropic', {
          ok: false,
          kind,
          message,
          usage: null,
          executionId: null,
        });
      await userEvent.click(testButton(row));
      await alertSays(row, hint ? `${message} ${hint}` : message);
      // The key's status follows: a refused key is "rejected", anything else "failed".
      expect(
        within(row).getByText(
          kind === 'AUTH' || kind === 'PERMISSION' ? 'Key rejected' : 'Last test failed',
        ),
      ).toBeInTheDocument();
      expect(within(row).getByText(/^Tested .+ with test-model-a: /)).toHaveTextContent(message);
      expect(within(row).queryByText(/answered/)).toBeNull();
    }

    // A request the API itself refused shows the API's message.
    answer = () =>
      apiError(
        429,
        'RATE_LIMITED',
        'Too many AI provider requests. Please wait a few minutes and try again.',
      );
    await userEvent.click(testButton(row));
    await alertSays(row, 'Too many AI provider requests. Please wait a few minutes and try again.');

    // The key was removed from somewhere else meanwhile: the card reads its records again.
    const reads = mock.count(PROVIDERS);
    answer = () => {
      server.store(providerView({ provider: 'ANTHROPIC' }));
      return apiError(
        404,
        'AI_PROVIDER_NOT_CONFIGURED',
        'No API key is saved for Anthropic in this workspace.',
        { provider: 'ANTHROPIC' },
      );
    };
    await userEvent.click(testButton(row));
    expect(await within(row).findByText('No key saved')).toBeInTheDocument();
    expect(mock.count(PROVIDERS)).toBe(reads + 1);
  });

  it('shows a simulated test as simulated', async () => {
    setup({
      mode: 'SIMULATED',
      saved: [providerView({ configured: true, defaultModel: 'sim-standard' })],
    });
    const row = await findRow('Anthropic');
    await userEvent.click(testButton(row));
    expect(
      await within(row).findByText('Simulated test passed. No AI provider was contacted.'),
    ).toHaveAttribute('role', 'status');
    // No figures: they would be made up.
    expect(within(row).queryByText(/answered/)).toBeNull();
    expect(within(row).queryByText(/tokens in/)).toBeNull();
  });

  it('labels a simulated last test and a simulated status', async () => {
    setup({
      mode: 'SIMULATED',
      saved: [
        providerView({
          provider: 'ANTHROPIC',
          configured: true,
          status: 'VALID',
          defaultModel: 'sim-standard',
          lastTest: lastTest({ simulated: true, model: 'sim-standard' }),
        }),
        providerView({
          provider: 'OPENAI',
          configured: true,
          status: 'INVALID',
          defaultModel: 'sim-fail-auth',
          lastTest: lastTest({
            ok: false,
            simulated: true,
            model: 'sim-fail-auth',
            kind: 'AUTH',
            message: 'OpenAI did not accept this API key.',
          }),
        }),
        providerView({
          provider: 'GEMINI',
          configured: true,
          status: 'ERROR',
          defaultModel: 'sim-down',
          lastTest: lastTest({
            ok: false,
            simulated: true,
            model: 'sim-down',
            kind: 'OVERLOADED',
            message: 'Google Gemini is overloaded right now.',
          }),
        }),
      ],
    });
    // A test that contacted nobody is never read as a provider accepting or refusing the key.
    const passed = await findRow('Anthropic');
    expect(within(passed).getByText('Simulated test passed')).toBeInTheDocument();
    expect(within(passed).getByText(/^Simulated test .+ with sim-standard\.$/)).toBeInTheDocument();

    const rejected = await findRow('OpenAI');
    expect(within(rejected).getByText('Simulated test: key rejected')).toBeInTheDocument();
    expect(within(rejected).getByText(/^Simulated test .+ with sim-fail-auth: /)).toHaveTextContent(
      'OpenAI did not accept this API key.',
    );

    const failed = await findRow('Google Gemini');
    expect(within(failed).getByText('Simulated test failed')).toBeInTheDocument();
    expect(within(failed).getByText(/^Simulated test .+ with sim-down: /)).toHaveTextContent(
      'Google Gemini is overloaded right now.',
    );

    for (const live of ['Last test passed', 'Key rejected', 'Last test failed']) {
      expect(screen.queryByText(live)).toBeNull();
    }
    expect(screen.queryByText(/^Tested /)).toBeNull();
  });

  it('replaces a key and shows it as not tested', async () => {
    const { mock } = setup({
      saved: [
        providerView({
          configured: true,
          keyLast4: 'OLD1',
          defaultModel: 'test-model-b',
          enabled: false,
        }),
      ],
    });
    const row = await findRow('Anthropic');
    await userEvent.click(testButton(row));
    expect(await within(row).findByText(/^Anthropic answered\./)).toBeInTheDocument();
    expect(within(row).getByText('Last test passed')).toBeInTheDocument();

    const dialog = await openKeyDialog(row, 'Replace key', 'Replace the Anthropic key');
    expect(
      within(dialog).getByText('The saved key is replaced and has to be tested again.'),
    ).toBeInTheDocument();
    // The saved key is not put into the form: there is nothing to put.
    expect(within(dialog).getByLabelText('API key')).toHaveValue('');
    await fillKeyDialog(dialog);
    await saveKey(dialog);
    await waitFor(() => expect(mock.count(SAVE('anthropic'))).toBe(1));
    await dialogClosed();

    expect(within(row).getByText('Key ending in ••••CDEF')).toBeInTheDocument();
    expect(within(row).queryByText(/OLD1/)).toBeNull();
    expect(within(row).getByText('Not tested')).toBeInTheDocument();
    // What the old key's test said is gone with the old key.
    expect(within(row).queryByText('Last test passed')).toBeNull();
    expect(within(row).queryByText(/^Tested /)).toBeNull();
    expect(within(row).queryByText(/answered/)).toBeNull();
    // The default model and the switch are kept.
    expect(within(row).getByText('Default model: test-model-b')).toBeInTheDocument();
    expect(within(row).getByRole('checkbox')).not.toBeChecked();
    expect(testButton(row)).toBeEnabled();
  });

  it('removes a key with the password', async () => {
    const { mock } = setup({ saved: [providerView({ provider: 'GEMINI', configured: true })] });
    const row = await findRow('Google Gemini');
    await userEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove the Google Gemini key?' });
    expect(
      within(dialog).getByText(
        'The encrypted key is deleted from SocialHub. The key stays valid at Google Gemini until you revoke it there.',
      ),
    ).toBeInTheDocument();

    // Not without the password.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove key' }));
    expect(await within(dialog).findByText('Password is required')).toBeInTheDocument();
    expect(mock.count(REMOVE('gemini'))).toBe(0);

    await userEvent.type(within(dialog).getByLabelText('Confirm with your password'), PASSWORD);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove key' }));
    await waitFor(() => expect(mock.count(REMOVE('gemini'))).toBe(1));
    expect(bodyOf(mock, REMOVE('gemini'))).toEqual({ password: PASSWORD });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Google Gemini key removed'));
    await dialogClosed();
    expect(within(row).getByText('No key saved')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Add key' })).toBeInTheDocument();
    expect(within(row).queryByText(/Key ending in/)).toBeNull();
  });

  it('switches a provider off and on', async () => {
    let refuse = false;
    const { mock } = setup({
      saved: [providerView({ configured: true })],
      routes: (server) => ({
        [UPDATE('anthropic')]: (request) =>
          refuse
            ? apiError(500, 'INTERNAL_ERROR', 'Something went wrong on our side.')
            : server.routes[UPDATE('anthropic')](request),
      }),
    });
    const row = await findRow('Anthropic');
    const box = () =>
      within(row).getByRole('checkbox', { name: 'Available for AI features in this workspace' });
    expect(box()).toBeChecked();

    await userEvent.click(box());
    await waitFor(() => expect(mock.count(UPDATE('anthropic'))).toBe(1));
    expect(bodyOf(mock, UPDATE('anthropic'))).toEqual({ enabled: false });
    await waitFor(() => expect(mock.count(PROVIDERS)).toBe(2));
    await waitFor(() => expect(box()).not.toBeChecked());

    await userEvent.click(box());
    await waitFor(() => expect(mock.count(UPDATE('anthropic'))).toBe(2));
    expect(bodyOf(mock, UPDATE('anthropic'))).toEqual({ enabled: true });
    await waitFor(() => expect(mock.count(PROVIDERS)).toBe(3));
    await waitFor(() => expect(box()).toBeChecked());

    // A change the server refused is said, and the box shows what is still stored.
    refuse = true;
    await userEvent.click(box());
    expect(await within(row).findByRole('alert')).toHaveTextContent(
      'Something went wrong on our side.',
    );
    expect(box()).toBeChecked();
  });

  it("shows this month's usage with the estimate note", async () => {
    const figures = gate();
    const { unmount } = setup({
      usage: aiUsage({
        live: {
          executions: 3,
          succeeded: 2,
          failed: 1,
          inputTokens: 42,
          outputTokens: 9,
          estimatedCostMicros: 118,
        },
      }),
      routes: (server) => ({
        [USAGE]: async (request) => {
          await figures.closed;
          return server.routes[USAGE](request);
        },
      }),
    });
    // The providers do not wait for the figures.
    await findRow('Anthropic');
    expect(
      screen.getByText("Loading this month's usage").closest('[role="status"]'),
    ).not.toBeNull();
    figures.open();
    const usage = await screen.findByRole('region', { name: USAGE_HEADING });
    expect(tile(usage, 'Calls')).toBe('Calls3');
    expect(tile(usage, 'Tokens in')).toBe('Tokens in42');
    expect(tile(usage, 'Tokens out')).toBe('Tokens out9');
    expect(tile(usage, 'Estimated cost')).toBe('Estimated cost$0.0001');
    expect(within(usage).getByText('1 of them failed.')).toBeInTheDocument();
    expect(
      within(usage).getByText(
        "An estimate from list prices recorded in SocialHub. The provider's invoice is the real figure.",
      ),
    ).toBeInTheDocument();
    expect(within(usage).queryByText(/no price on record/)).toBeNull();
    expect(within(usage).queryByText('SIMULATED USAGE.')).toBeNull();

    // A month without calls says so and shows no figures.
    unmount();
    const quiet = setup();
    const none = await screen.findByRole('region', { name: USAGE_HEADING });
    expect(within(none).getByText('No AI calls this month.')).toBeInTheDocument();
    expect(within(none).queryByText('Calls')).toBeNull();
    expect(within(none).queryByText('Estimated cost')).toBeNull();

    // Figures that cannot be read are not shown as zero: it is said, with a retry, and the
    // providers above stay usable.
    quiet.unmount();
    let down = true;
    setup({
      routes: (server) => ({
        [USAGE]: (request) =>
          down
            ? apiError(500, 'INTERNAL_ERROR', 'Something went wrong on our side.')
            : server.routes[USAGE](request),
      }),
    });
    expect(await screen.findByText("This month's usage could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText('No AI calls this month.')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Add key' })).toHaveLength(3);
    down = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: USAGE_HEADING })).toBeInTheDocument();
  });

  it('shows a dash for the cost when no call had a price, and says how many were unpriced', async () => {
    const { unmount } = setup({
      usage: aiUsage({
        live: {
          executions: 2,
          succeeded: 2,
          inputTokens: 30,
          outputTokens: 8,
          estimatedCostMicros: null,
          unpricedExecutions: 2,
        },
      }),
    });
    const usage = await screen.findByRole('region', { name: USAGE_HEADING });
    // Unknown, not free: never $0.00.
    expect(tile(usage, 'Estimated cost')).toBe('Estimated cost—');
    expect(usage).not.toHaveTextContent('$');
    expect(
      within(usage).getByText(
        '2 calls used a model with no price on record and are not in the estimate.',
      ),
    ).toBeInTheDocument();

    // Some calls priced, one not: the estimate covers the priced ones and says what it leaves out.
    unmount();
    setup({
      usage: aiUsage({
        live: {
          executions: 3,
          succeeded: 3,
          inputTokens: 44,
          outputTokens: 11,
          estimatedCostMicros: 2_500_000,
          unpricedExecutions: 1,
        },
      }),
    });
    const partly = await screen.findByRole('region', { name: USAGE_HEADING });
    expect(tile(partly, 'Estimated cost')).toBe('Estimated cost$2.50');
    expect(
      within(partly).getByText(
        '1 call used a model with no price on record and is not in the estimate.',
      ),
    ).toBeInTheDocument();
  });

  it('shows simulated usage in its own labelled block, never added to live usage', async () => {
    setup({
      mode: 'SIMULATED',
      usage: aiUsage({
        live: {
          executions: 3,
          succeeded: 3,
          inputTokens: 42,
          outputTokens: 9,
          estimatedCostMicros: 118,
        },
        simulated: { executions: 5, succeeded: 5, inputTokens: 100, outputTokens: 50 },
      }),
    });
    const usage = await screen.findByRole('region', { name: USAGE_HEADING });
    const block = within(usage).getByText('SIMULATED USAGE.').closest('[role="note"]');
    expect(block).toHaveTextContent(
      'SIMULATED USAGE. Made-up figures from simulation. No AI provider was contacted and nothing was billed.',
    );
    expect(tile(block, 'Calls')).toBe('Calls5');
    expect(tile(block, 'Tokens in')).toBe('Tokens in100');
    expect(tile(block, 'Tokens out')).toBe('Tokens out50');
    // Nothing was billed, so the block has no cost at all.
    expect(within(block).queryByText('Estimated cost')).toBeNull();
    expect(block).not.toHaveTextContent('$');

    // The real figures stand on their own, outside the block.
    expect(tile(usage, 'Calls')).toBe('Calls3');
    expect(tile(usage, 'Tokens in')).toBe('Tokens in42');
    expect(tile(usage, 'Tokens out')).toBe('Tokens out9');
    expect(tile(usage, 'Estimated cost')).toBe('Estimated cost$0.0001');
    expect(block).not.toContainElement(within(usage).getAllByText('Calls')[0]);
    // Nothing anywhere shows 8 calls, 142 tokens in or 59 tokens out.
    for (const sum of ['8', '142', '59']) expect(within(usage).queryByText(sum)).toBeNull();
  });

  it('editors see which providers have a key and cannot manage them', async () => {
    const { mock, unmount } = setup({
      role: 'EDITOR',
      saved: [
        providerView({ provider: 'ANTHROPIC', configured: true, status: 'VALID' }),
        providerView({ provider: 'OPENAI', configured: true }),
      ],
    });
    expect(await screen.findByText('Anthropic: key saved, last test passed')).toBeInTheDocument();
    expect(screen.getByText('OpenAI: key saved, not tested')).toBeInTheDocument();
    expect(screen.getByText('Google Gemini: no key saved')).toBeInTheDocument();
    expect(screen.getByText(MANAGERS_ONLY)).toBeInTheDocument();
    expect(screen.getByText(SCOPE_NOTE)).toBeInTheDocument();

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText(/Key ending in/)).toBeNull();
    expect(screen.queryByText(/Usage this month/)).toBeNull();
    // Only the status is read: not the list with key details, not a model list, not the usage.
    expect(requested(mock)).toEqual([STATUS]);

    unmount();
    const live = setup({
      role: 'EDITOR',
      saved: [
        providerView({ provider: 'ANTHROPIC', configured: true, status: 'INVALID' }),
        providerView({ provider: 'GEMINI', configured: true, status: 'ERROR' }),
      ],
    });
    expect(await screen.findByText('Anthropic: key saved, key rejected')).toBeInTheDocument();
    expect(screen.getByText('Google Gemini: key saved, last test failed')).toBeInTheDocument();

    // While the server simulates, a test outcome is named as simulated for them too.
    live.unmount();
    setup({
      role: 'EDITOR',
      mode: 'SIMULATED',
      saved: [
        providerView({ provider: 'ANTHROPIC', configured: true, status: 'VALID' }),
        providerView({ provider: 'OPENAI', configured: true, status: 'INVALID' }),
        providerView({ provider: 'GEMINI', configured: true, status: 'ERROR' }),
      ],
    });
    expect(
      await screen.findByText('Anthropic: key saved, simulated test passed'),
    ).toBeInTheDocument();
    expect(screen.getByText('OpenAI: key saved, simulated test: key rejected')).toBeInTheDocument();
    expect(screen.getByText('Google Gemini: key saved, simulated test failed')).toBeInTheDocument();
  });

  it('viewers see only that owners and admins manage AI providers', async () => {
    const { mock, unmount } = setup({
      role: 'VIEWER',
      saved: [providerView({ configured: true, status: 'VALID' })],
    });
    expect(await screen.findByText(MANAGERS_ONLY)).toBeInTheDocument();
    // Not even which providers have a key.
    expect(screen.queryByText(/Anthropic|OpenAI|Gemini/)).toBeNull();
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/Usage this month/)).toBeNull();
    expect(requested(mock)).toEqual([STATUS]);

    // While AI is switched off they are told that as well.
    unmount();
    setup({ role: 'VIEWER', mode: 'DISABLED' });
    expect(
      await screen.findByRole('region', { name: 'AI features are not switched on for this site.' }),
    ).toBeInTheDocument();
    expect(screen.getByText(MANAGERS_ONLY)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows a retry when the AI settings cannot be loaded', async () => {
    let down = true;
    const failing = (key) => (server) => ({
      [key]: (request) =>
        down
          ? apiError(500, 'INTERNAL_ERROR', 'Something went wrong on our side.')
          : server.routes[key](request),
    });
    const { mock, unmount } = setup({ routes: failing(STATUS) });
    expect(screen.getByText('Loading the AI settings').closest('[role="status"]')).not.toBeNull();
    expect(await screen.findByText('The AI settings could not be loaded.')).toBeInTheDocument();
    // No mode is claimed while it is not known.
    expect(screen.queryByText(/^(On|Off|Simulated)$/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add key' })).toBeNull();

    down = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(SCOPE_NOTE)).toBeInTheDocument();
    expect(mock.count(STATUS)).toBe(2);

    // The same when the mode is known but the providers of an owner or admin cannot be read.
    unmount();
    down = true;
    const second = setup({ routes: failing(PROVIDERS) });
    expect(await screen.findByText('The AI settings could not be loaded.')).toBeInTheDocument();
    down = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await findRow('Anthropic')).toBeInTheDocument();
    expect(second.mock.count(PROVIDERS)).toBe(2);
  });

  it('renders nothing when the API does not know the AI routes yet (404)', async () => {
    // The website and the API deploy separately: a newer website can meet an older API. There
    // is nothing to load and nothing a retry would change, so the card stays away.
    const { mock, container } = setup({
      routes: () => ({ [STATUS]: () => apiError(404, 'NOT_FOUND', 'Resource not found') }),
    });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(screen.queryByText('AI providers')).toBeNull();
    expect(screen.queryByText('The AI settings could not be loaded.')).toBeNull();
    expect(requested(mock)).toEqual([STATUS]);
  });
});
