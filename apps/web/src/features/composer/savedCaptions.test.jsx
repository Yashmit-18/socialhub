import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse } from '../../test/fetchMock.js';
import { captionWithTemplate } from './model/text.js';
import { resumeLocalDrafts } from './services/localStore.js';
import { installObjectUrlMock } from './test/browserMocks.js';
import { setupComposerApi } from './test/fixtures.js';
import { renderComposer } from './test/renderComposer.jsx';

/** Saved captions in the composer (/caption-templates mocked; nothing is posted). */

vi.mock('./services/mediaInspector.js', () => ({
  INSPECTION_TIMEOUT_MS: 15000,
  inspectMediaFile: vi.fn(async () => ({ width: 1080, height: 1350, durationSec: null })),
}));
vi.setConfig({ testTimeout: 20_000 });

const LIST = 'GET /workspaces/w1/caption-templates';
const CREATE = 'POST /workspaces/w1/caption-templates';
const template = (overrides = {}) => ({
  id: 't1',
  name: 'Weekend offer',
  caption: 'Big weekend sale!',
  hashtags: ['sale'],
  createdBy: { id: 'u2', name: 'Eddie Editor' },
  useCount: 2,
  lastUsedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  canEdit: true,
  ...overrides,
});
let objectUrls;

function setup(routes = {}) {
  vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'true');
  return setupComposerApi({
    routes: {
      'GET /workspaces/w1/composer-defaults': () =>
        jsonResponse(200, { defaults: null, updatedAt: null }),
      'GET /workspaces/w1/content-packages': () =>
        jsonResponse(200, { items: [], nextCursor: null }),
      'GET /workspaces/w1/publishing/status': () =>
        jsonResponse(200, { mode: 'SIMULATED', canPublish: true, queue: { status: 'READY' } }),
      [LIST]: () => jsonResponse(200, { items: [template()] }),
      'POST /workspaces/w1/caption-templates/t1/use': () =>
        jsonResponse(200, { useCount: 3, lastUsedAt: '2026-12-02T10:00:00.000Z' }),
      ...routes,
    },
  });
}

const captionBox = () => screen.getByRole('textbox', { name: /^Caption/ });

beforeEach(() => {
  setAccessToken(null);
  objectUrls = installObjectUrlMock();
  resumeLocalDrafts('u1');
  localStorage.clear();
});

afterEach(() => {
  objectUrls.restore();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('putting a saved caption in', () => {
  it('uses it alone in an empty caption, after a blank line otherwise', () => {
    const t = { caption: 'Saved text' };
    expect(captionWithTemplate('', t)).toBe('Saved text');
    expect(captionWithTemplate('Hello  \n', t)).toBe('Hello\n\nSaved text');
  });
});

describe('saved captions in the composer', () => {
  it('adds a saved caption and its hashtags to the post', async () => {
    const mock = setup();
    renderComposer();
    await userEvent.click(await screen.findByRole('button', { name: /Saved captions \(1\)/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Saved captions' });
    expect(within(dialog).getByText('Big weekend sale!')).toBeInTheDocument();
    expect(within(dialog).getByText(/1 hashtag · Saved by Eddie Editor · Used 2×/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use Weekend offer' }));

    await waitFor(() => expect(captionBox()).toHaveValue('Big weekend sale!'));
    expect(screen.getByRole('button', { name: /remove #?sale/i })).toBeInTheDocument();
    await waitFor(() => expect(mock.count('POST /workspaces/w1/caption-templates/t1/use')).toBe(1));
    expect(screen.queryByRole('dialog', { name: 'Saved captions' })).not.toBeInTheDocument();
  });

  it('saves the caption that was written, with its hashtags', async () => {
    const mock = setup({
      [CREATE]: ({ init }) =>
        jsonResponse(201, { template: template({ id: 't2', ...JSON.parse(init.body) }) }),
    });
    renderComposer();
    const save = await screen.findByRole('button', { name: 'Save caption' });
    expect(save).toBeDisabled();
    await userEvent.type(captionBox(), 'Fresh bread every morning');
    const more = screen.getByRole('button', { name: /More options/ });
    if (more.getAttribute('aria-expanded') !== 'true') await userEvent.click(more);
    await userEvent.type(screen.getByRole('textbox', { name: /hashtag/i }), 'bakery ');
    await userEvent.click(save);

    const dialog = await screen.findByRole('dialog', { name: 'Save caption' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save caption' }));
    expect(await within(dialog).findByText('Give the caption a name.')).toBeInTheDocument();
    expect(mock.count(CREATE)).toBe(0);

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Bakery');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save caption' }));
    await waitFor(() => expect(mock.count(CREATE)).toBe(1));
    const call = mock.calls.find((c) => c.key === CREATE);
    expect(JSON.parse(call.init.body)).toEqual({
      name: 'Bakery',
      caption: 'Fresh bread every morning',
      hashtags: ['bakery'],
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Save caption' })).not.toBeInTheDocument(),
    );
  });

  it('shows the server’s reason when a name is taken', async () => {
    setup({
      [CREATE]: () =>
        apiError(409, 'CONFLICT', 'A saved caption called “Weekend offer” already exists.', {
          fields: { name: 'A saved caption with this name already exists' },
        }),
    });
    renderComposer();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Caption/ }), 'Hi');
    await userEvent.click(screen.getByRole('button', { name: 'Save caption' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save caption' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Weekend offer');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save caption' }));
    expect(
      await within(dialog).findByText('A saved caption with this name already exists'),
    ).toBeInTheDocument();
  });

  it('deletes one after asking', async () => {
    const mock = setup({
      'DELETE /workspaces/w1/caption-templates/t1': () => new Response(null, { status: 204 }),
    });
    renderComposer();
    await userEvent.click(await screen.findByRole('button', { name: /Saved captions/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Saved captions' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Weekend offer' }));
    expect(mock.count('DELETE /workspaces/w1/caption-templates/t1')).toBe(0);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm deleting Weekend offer' }),
    );
    await waitFor(() => expect(mock.count('DELETE /workspaces/w1/caption-templates/t1')).toBe(1));
  });

  it('is not offered, and nothing is requested, while team drafts are off', async () => {
    const mock = setupComposerApi();
    renderComposer();
    await screen.findByRole('textbox', { name: /^Caption/ });
    expect(screen.queryByRole('button', { name: /Saved captions/ })).not.toBeInTheDocument();
    expect(mock.count(LIST)).toBe(0);
  });
});
