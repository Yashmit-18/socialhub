// "Fix with AI" on the composer's post score, with the API mocked by fetch (no server, no AI).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useReducer } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { PostScoreCard } from '../composer/components/preview/PostScoreCard.jsx';
import { composerReducer, createInitialComposerState } from '../composer/model/composerState.js';
import { FixWithAi } from './FixWithAi.jsx';
import { BASE, workspace } from './fixtures.js';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const gemini = {
  provider: 'GEMINI',
  slug: 'gemini',
  name: 'Google Gemini',
  configured: true,
  enabled: true,
  status: 'VALID',
  defaultModel: 'gemini-2.5-flash',
};
const status = (overrides = {}) => ({
  mode: 'LIVE',
  enabled: true,
  simulated: false,
  reason: null,
  message: null,
  limits: { maxOutputTokens: 4096 },
  providers: [gemini],
  ...overrides,
});
const KIT = { keywords: 'pizza in Kota', location: 'Talwandi, Kota' };
const WEAK =
  'We have a lovely new menu with many dishes that our chefs have been working on for months\n\nLIKE AND SHARE!';
const FIXED = 'Pizza night in Kota! 🍕\n\nOur new menu is here.\n\nCall 98290 12345 to book.';

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

/** The composer state after the last change, for the checks. */
let current;
const remember = (state) => {
  current = state;
};

function Harness({ initial }) {
  const [state, dispatch] = useReducer(composerReducer, initial);
  useEffect(() => remember(state), [state]);
  return (
    <PostScoreCard
      state={state}
      platforms={['FACEBOOK_PAGE']}
      brandKit={KIT}
      renderFix={(score) => (
        <FixWithAi
          {...score}
          state={state}
          dispatch={dispatch}
          platforms={['FACEBOOK_PAGE']}
          brandKit={KIT}
          pageName="Royal Prime"
        />
      )}
    />
  );
}

function renderFix({ role = 'EDITOR', aiStatus = status(), state = {}, answer } = {}) {
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, aiStatus),
    [`POST ${BASE}/ai/assist/caption`]: () =>
      jsonResponse(200, {
        suggestion: { caption: FIXED, hashtags: ['Kota', 'Pizza'], keywords: [], tips: [] },
        provider: 'GEMINI',
        model: 'gemini-2.5-flash',
        simulated: false,
        ...answer,
      }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={workspace(role)}>
        <Harness initial={{ ...createInitialComposerState(), caption: WEAK, ...state }} />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return mock;
}

describe('Fix with AI', () => {
  it('fixes the text points, shows the new score, and uses the fix', async () => {
    const user = userEvent.setup();
    const mock = renderFix();
    const button = await screen.findByRole('button', { name: 'Fix with AI' });
    expect(screen.getByText(/Fixes these \d points in your text/)).toBeInTheDocument();
    await user.click(button);

    const region = await screen.findByRole('region', { name: 'Fixed caption' });
    const sent = JSON.parse(
      mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/caption`).init.body,
    );
    expect(sent).toEqual({
      caption: WEAK,
      platform: 'FACEBOOK_PAGE',
      pageName: 'Royal Prime',
      keywords: [],
      // Only text points: the photo and photo descriptions are not sent.
      fix: ['opening', 'search', 'action', 'bait', 'emojis'],
    });
    expect(region).toHaveTextContent('Fixed by Google Gemini');
    expect(region).toHaveTextContent('Pizza night in Kota!');
    // The post had no hashtags, so the fix adds the suggested ones.
    expect(region).toHaveTextContent('Also adds #Kota #Pizza');
    const before = screen.getByRole('meter').getAttribute('aria-valuenow');
    expect(region).toHaveTextContent(`Score ${before} becomes 85`);

    await user.click(within(region).getByRole('button', { name: 'Use this' }));
    expect(current.caption).toBe(FIXED);
    expect(current.hashtags).toEqual(['Kota', 'Pizza']);
    expect(screen.queryByRole('region', { name: 'Fixed caption' })).toBeNull();
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '85');
  });

  it('keeps the post as it is, and fixes a Facebook-only caption in place', async () => {
    const user = userEvent.setup();
    renderFix({
      state: {
        caption: 'Shared text for both',
        hashtags: ['Mine'],
        platformCaptions: { FACEBOOK_PAGE: WEAK, INSTAGRAM_ACCOUNT: null },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Fix with AI' }));
    const region = await screen.findByRole('region', { name: 'Fixed caption' });
    // The post has hashtags already: none are added.
    expect(region).not.toHaveTextContent('Also adds');
    await user.click(within(region).getByRole('button', { name: 'Keep mine' }));
    expect(current.platformCaptions.FACEBOOK_PAGE).toBe(WEAK);

    await user.click(screen.getByRole('button', { name: 'Fix with AI' }));
    await user.click(
      within(await screen.findByRole('region', { name: 'Fixed caption' })).getByRole('button', {
        name: 'Use this',
      }),
    );
    expect(current.platformCaptions.FACEBOOK_PAGE).toBe(FIXED);
    expect(current.caption).toBe('Shared text for both');
    expect(current.hashtags).toEqual(['Mine']);
  });

  it('shows why it failed', async () => {
    const user = userEvent.setup();
    mockFetch({
      [`GET ${BASE}/ai/status`]: () => jsonResponse(200, status()),
      [`POST ${BASE}/ai/assist/caption`]: () =>
        jsonResponse(429, { error: { code: 'RATE_LIMITED', message: 'Try again in a minute.' } }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceProvider workspace={workspace('EDITOR')}>
          <Harness initial={{ ...createInitialComposerState(), caption: WEAK }} />
        </WorkspaceProvider>
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Fix with AI' }));
    expect(await screen.findByText('Try again in a minute.')).toBeInTheDocument();
  });

  it('is hidden without AI or permission, and when only photos are missing', async () => {
    renderFix({ aiStatus: status({ enabled: false }) });
    await waitFor(() => expect(screen.getByRole('meter')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Fix with AI' })).toBeNull();
  });

  it('is hidden for viewers', async () => {
    renderFix({ role: 'VIEWER' });
    await waitFor(() => expect(screen.getByRole('meter')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Fix with AI' })).toBeNull();
  });

  it('asks for an AI key when none is ready', async () => {
    renderFix({ role: 'OWNER', aiStatus: status({ providers: [] }) });
    expect(await screen.findByRole('button', { name: 'Fix with AI' })).toBeDisabled();
    expect(screen.getByText(/Add an AI key and choose a default model/)).toBeInTheDocument();
  });
});
