// "Improve with AI" in the composer, with the API mocked by fetch (no server, no AI provider).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { composerActions } from '../composer/model/composerState.js';
import { AiCaptionHelper } from './AiCaptionHelper.jsx';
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
const suggestion = {
  caption: 'Fresh bread every morning! Come by before 10.',
  hashtags: ['bakery', 'freshbread'],
  keywords: ['bakery near me'],
  tips: ['Add a photo of the bread.'],
};

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function renderHelper({ role = 'EDITOR', aiStatus = status(), caption = 'we have bread' } = {}) {
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, aiStatus),
    [`POST ${BASE}/ai/assist/ideas`]: () =>
      jsonResponse(200, {
        ideas: [
          {
            title: 'Behind the oven',
            caption: 'Our bread is baked at [time] every morning.',
            hashtags: ['bakery', 'bread'],
            media: 'A short video of the baker',
          },
          { title: 'Ask followers', caption: 'Sourdough or rye?', hashtags: [], media: '' },
        ],
        provider: 'GEMINI',
        model: 'gemini-3.5-flash',
        simulated: false,
      }),
    [`POST ${BASE}/ai/assist/caption`]: () =>
      jsonResponse(200, {
        suggestion,
        provider: 'GEMINI',
        model: 'gemini-2.5-flash',
        simulated: false,
      }),
  });
  const dispatch = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={workspace(role)}>
        <AiCaptionHelper
          state={{ caption, keywords: ['bread'], hashtags: ['bread'] }}
          dispatch={dispatch}
          platform="FACEBOOK_PAGE"
          pageName="Acme Bakery"
        />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, dispatch };
}

describe('Improve with AI', () => {
  it('asks only when pressed, shows the suggestion, and uses what the person picks', async () => {
    const user = userEvent.setup();
    const { mock, dispatch } = renderHelper();
    await user.click(await screen.findByRole('button', { name: 'Improve with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Improve with AI' });
    expect(mock.count(`POST ${BASE}/ai/assist/caption`)).toBe(0);
    expect(dialog).toHaveTextContent(
      'Sent to Google Gemini: your caption, the Page name (Acme Bakery) and your keywords. Nothing else.',
    );

    await user.selectOptions(within(dialog).getByLabelText('What should this post do?'), 'SALES');
    await user.click(within(dialog).getByRole('button', { name: /Write a suggestion/ }));
    expect(await within(dialog).findByText(suggestion.caption)).toBeInTheDocument();
    const sent = JSON.parse(
      mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/caption`).init.body,
    );
    expect(sent).toEqual({
      caption: 'we have bread',
      goal: 'SALES',
      platform: 'FACEBOOK_PAGE',
      pageName: 'Acme Bakery',
      keywords: ['bread'],
    });
    expect(within(dialog).getByText('#bakery')).toBeInTheDocument();
    expect(within(dialog).getByText('Add a photo of the bread.')).toBeInTheDocument();
    // Nothing changed in the post yet.
    expect(dispatch).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Add hashtags' }));
    expect(dispatch).toHaveBeenCalledWith(composerActions.addHashtags(['bakery', 'freshbread']));
    await user.click(within(dialog).getByRole('button', { name: 'Use all' }));
    expect(dispatch).toHaveBeenCalledWith(composerActions.setCaption(suggestion.caption));
    expect(dispatch).toHaveBeenCalledWith(composerActions.addKeywords(['bakery near me']));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('explains what is missing when no provider is ready, or the caption is empty', async () => {
    renderHelper({
      role: 'OWNER',
      aiStatus: status({ providers: [{ ...gemini, defaultModel: null }] }),
    });
    expect(await screen.findByRole('button', { name: 'Improve with AI' })).toBeDisabled();
    expect(
      screen.getByText(
        'Add an AI key and choose a default model in Settings › AI providers to use this.',
      ),
    ).toBeInTheDocument();
  });

  it('needs a caption first', async () => {
    renderHelper({ caption: '  ' });
    expect(await screen.findByRole('button', { name: 'Improve with AI' })).toBeDisabled();
    expect(
      screen.getByText('Write a caption to improve it, or get ideas for a new post.'),
    ).toBeInTheDocument();
    // Ideas need no caption.
    expect(screen.getByRole('button', { name: 'Get post ideas' })).toBeEnabled();
  });

  it('is hidden while AI is off for the site, and for viewers', async () => {
    const { mock } = renderHelper({ aiStatus: status({ enabled: false, mode: 'DISABLED' }) });
    await waitFor(() => expect(mock.count(`GET ${BASE}/ai/status`)).toBe(1));
    expect(screen.queryByRole('button', { name: 'Improve with AI' })).toBeNull();
  });

  it('suggests post ideas and puts the chosen one in the post, with an undo', async () => {
    const { toast } = await import('sonner');
    const user = userEvent.setup();
    const { mock, dispatch } = renderHelper({ caption: '' });
    await user.click(await screen.findByRole('button', { name: 'Get post ideas' }));
    const dialog = await screen.findByRole('dialog', { name: 'Get post ideas' });
    await user.type(
      within(dialog).getByLabelText(/What's happening in your business/),
      'New sourdough',
    );
    await user.click(within(dialog).getByRole('button', { name: /Suggest ideas/ }));
    expect(await within(dialog).findByText('Behind the oven')).toBeInTheDocument();
    expect(within(dialog).getByText('A short video of the baker')).toBeInTheDocument();
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/ideas`).init.body),
    ).toEqual({
      topic: 'New sourdough',
      goal: 'REACH',
      platform: 'FACEBOOK_PAGE',
      pageName: 'Acme Bakery',
      count: 6,
    });

    await user.click(
      within(dialog).getByRole('button', { name: 'Use the idea “Behind the oven”' }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      composerActions.setCaption('Our bread is baked at [time] every morning.'),
    );
    // "bread" is already in the post: only the new hashtag is added.
    expect(dispatch).toHaveBeenCalledWith(composerActions.addHashtags(['bakery']));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const [, options] = toast.success.mock.calls.at(-1);
    options.action.onClick();
    expect(dispatch).toHaveBeenCalledWith(composerActions.setCaption(''));
    expect(dispatch).toHaveBeenCalledWith(composerActions.removeHashtag('bakery'));
  });
});
