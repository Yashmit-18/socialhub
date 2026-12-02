import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse } from '../../test/fetchMock.js';
import {
  composerActions,
  composerReducer,
  createInitialComposerState,
  hasContent,
} from './model/composerState.js';
import { resumeLocalDrafts } from './services/localStore.js';
import { installObjectUrlMock } from './test/browserMocks.js';
import { setupComposerApi } from './test/fixtures.js';
import { renderComposer } from './test/renderComposer.jsx';

/** "Remember my settings": the hashtags, their placement and SEO keywords new posts start with. */

vi.mock('./services/mediaInspector.js', () => ({
  INSPECTION_TIMEOUT_MS: 15000,
  inspectMediaFile: vi.fn(async () => ({ width: 1080, height: 1350, durationSec: null })),
}));
vi.setConfig({ testTimeout: 20_000 });

const DEFAULTS_KEY = 'sh-composer-defaults:v1:u1:w1';
const DRAFT_KEY = 'sh-composer-draft:v1:u1:w1';
const MINE = {
  hashtags: ['bb20', 'scoutop'],
  hashtagPlacement: 'FIRST_COMMENT',
  keywords: ['reels'],
};
let objectUrls;

const chips = () =>
  screen.queryAllByRole('button', { name: /^remove /i }).map((b) => b.getAttribute('aria-label'));
const openMore = async () => {
  const toggle = await screen.findByRole('button', { name: /More options/ });
  if (toggle.getAttribute('aria-expanded') !== 'true') await userEvent.click(toggle);
};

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

describe('the composer state', () => {
  const apply = (state, defaults = MINE) =>
    composerReducer(state, composerActions.applyDefaults(defaults));

  it('puts defaults into an empty post without making it "content" or an edit', () => {
    const state = apply(createInitialComposerState());
    expect(state).toMatchObject({
      hashtags: ['bb20', 'scoutop'],
      hashtagPlacement: 'FIRST_COMMENT',
      keywords: ['reels'],
      revision: 0,
    });
    expect(hasContent(state)).toBe(false);
    // Anything more, or a change to the defaults, is content.
    expect(hasContent(composerReducer(state, composerActions.setCaption('Hi')))).toBe(true);
    expect(hasContent(composerReducer(state, composerActions.removeHashtag('bb20')))).toBe(true);
    expect(hasContent(composerReducer(state, composerActions.addKeywords(['more'])))).toBe(true);
  });

  it('never touches a post that has something in it or was edited', () => {
    const typed = composerReducer(createInitialComposerState(), composerActions.setCaption('Hi'));
    expect(apply(typed)).toBe(typed);
    const edited = composerReducer(typed, composerActions.setCaption(''));
    expect(apply(edited)).toBe(edited);
    const once = apply(createInitialComposerState());
    expect(apply(once, { hashtags: ['other'], keywords: [] })).toBe(once);
    expect(apply(createInitialComposerState(), null)).toEqual(createInitialComposerState());
  });

  it('applies again after a reset, and a loaded draft keeps its own values', () => {
    const reset = composerReducer(apply(createInitialComposerState()), composerActions.reset());
    expect(reset.appliedDefaults).toBeNull();
    expect(apply(reset).hashtags).toEqual(['bb20', 'scoutop']);
    const loaded = composerReducer(
      apply(createInitialComposerState()),
      composerActions.load({ caption: 'Draft', hashtags: ['own'] }),
    );
    expect(loaded).toMatchObject({ hashtags: ['own'], appliedDefaults: null });
  });
});

describe('in this browser (team drafts off)', () => {
  it('remembers the hashtags, placement and keywords, and starts the next post with them', async () => {
    setupComposerApi();
    const first = renderComposer();
    await openMore();
    expect(screen.getByRole('button', { name: 'Remember as my defaults' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: /hashtag/i }), 'bb20 scoutop ');
    await userEvent.type(screen.getByRole('textbox', { name: /seo keywords/i }), 'reels{Enter}');
    await userEvent.click(screen.getByRole('radio', { name: /first comment/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Remember as my defaults' }));

    expect(await screen.findByText('Saved as your defaults')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(DEFAULTS_KEY))).toEqual(MINE);
    expect(screen.getByText(/Saved in this browser only/)).toBeInTheDocument();
    first.unmount();
    localStorage.removeItem(DRAFT_KEY);

    renderComposer();
    // The section opens by itself because the post now has hashtags.
    expect(await screen.findByText(/were added to this post/)).toBeInTheDocument();
    expect(chips()).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/bb20/),
        expect.stringMatching(/scoutop/),
        expect.stringMatching(/reels/),
      ]),
    );
    expect(screen.getByRole('radio', { name: /first comment/i })).toBeChecked();
    expect(screen.getByText(/These are your defaults/)).toBeInTheDocument();
    // A post holding only the defaults is not saved as a browser draft.
    await new Promise((r) => setTimeout(r, 1200));
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('removes the defaults, so new posts start empty again', async () => {
    localStorage.setItem(DEFAULTS_KEY, JSON.stringify(MINE));
    setupComposerApi();
    const view = renderComposer();
    await openMore();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove my defaults' }));
    expect(await screen.findByText('Your defaults were removed')).toBeInTheDocument();
    expect(localStorage.getItem(DEFAULTS_KEY)).toBeNull();
    view.unmount();
    renderComposer();
    await openMore();
    expect(chips()).toEqual([]);
  });
});

describe('in your SocialHub account (team drafts on)', () => {
  it('loads them from the API, and saves changes there', async () => {
    vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'true');
    const mock = setupComposerApi({
      routes: {
        'GET /workspaces/w1/composer-defaults': () =>
          jsonResponse(200, { defaults: MINE, updatedAt: '2026-12-01T10:00:00.000Z' }),
        'PUT /workspaces/w1/composer-defaults': ({ init }) =>
          jsonResponse(200, {
            defaults: JSON.parse(init.body),
            updatedAt: '2026-12-02T10:00:00.000Z',
          }),
        'GET /workspaces/w1/content-packages': () =>
          jsonResponse(200, { items: [], nextCursor: null }),
        'GET /workspaces/w1/publishing/status': () =>
          jsonResponse(200, { mode: 'SIMULATED', canPublish: true, queue: { status: 'READY' } }),
      },
    });
    renderComposer();
    expect(await screen.findByText(/were added to this post/)).toBeInTheDocument();
    expect(screen.getByText(/on every device/)).toBeInTheDocument();

    await userEvent.type(screen.getByRole('textbox', { name: /hashtag/i }), 'news ');
    await userEvent.click(screen.getByRole('button', { name: 'Save these as my defaults' }));
    await waitFor(() => expect(mock.count('PUT /workspaces/w1/composer-defaults')).toBe(1));
    const call = mock.calls.find((c) => c.key === 'PUT /workspaces/w1/composer-defaults');
    expect(JSON.parse(call.init.body)).toEqual({
      hashtags: ['bb20', 'scoutop', 'news'],
      hashtagPlacement: 'FIRST_COMMENT',
      keywords: ['reels'],
    });
    expect(await screen.findByText(/These are your defaults/)).toBeInTheDocument();
    // Nothing went to the browser's storage.
    expect(localStorage.getItem(DEFAULTS_KEY)).toBeNull();
  });
});
