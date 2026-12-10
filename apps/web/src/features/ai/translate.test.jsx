// "Translate" in the composer, with the API mocked by fetch (no AI provider is contacted).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { AiCaptionHelper } from './AiCaptionHelper.jsx';
import { BASE, workspace } from './fixtures.js';
import { translatedCaption } from './planWeek.js';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const status = {
  mode: 'LIVE',
  enabled: true,
  simulated: false,
  providers: [
    {
      provider: 'GEMINI',
      slug: 'gemini',
      configured: true,
      enabled: true,
      defaultModel: 'gemini-3.6-flash',
    },
  ],
  images: null,
};

beforeEach(() => {
  setAccessToken('test-token');
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

function renderHelper(caption = 'Fresh bread, every morning! ₹499') {
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, status),
    [`POST ${BASE}/ai/assist/translate`]: ({ init }) =>
      jsonResponse(200, {
        text: `[${JSON.parse(init.body).language}] ताज़ी ब्रेड ₹499`,
        language: JSON.parse(init.body).language,
        provider: 'GEMINI',
        simulated: false,
      }),
  });
  const dispatch = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WorkspaceProvider workspace={workspace('EDITOR')}>
        <AiCaptionHelper
          state={{ caption, hashtags: [] }}
          dispatch={dispatch}
          platform="FACEBOOK_PAGE"
        />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, dispatch };
}

describe('Translate', () => {
  it('translates the caption and adds it below the original', async () => {
    const user = userEvent.setup();
    const { mock, dispatch } = renderHelper();
    await user.click(await screen.findByRole('button', { name: 'Translate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Translate' });
    await user.selectOptions(within(dialog).getByLabelText('Into'), 'mr');
    await user.click(within(dialog).getByRole('button', { name: 'Translate' }));
    expect(await within(dialog).findByLabelText(/In Marathi/)).toHaveValue('[mr] ताज़ी ब्रेड ₹499');
    expect(JSON.parse(mock.calls.find((c) => c.key.startsWith('POST')).init.body)).toEqual({
      text: 'Fresh bread, every morning! ₹499',
      language: 'mr',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Use' }));
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'Fresh bread, every morning! ₹499\n\n[mr] ताज़ी ब्रेड ₹499' }),
    );
    expect(localStorage.getItem('sh-translate-language')).toBe('mr');
  });

  it('can replace the caption instead', () => {
    expect(translatedCaption(' Hello ', 'नमस्ते', 'replace')).toBe('नमस्ते');
    expect(translatedCaption(' Hello ', ' नमस्ते ', 'below')).toBe('Hello\n\nनमस्ते');
  });

  it('needs a caption', async () => {
    renderHelper('');
    expect(await screen.findByRole('button', { name: 'Translate' })).toBeDisabled();
  });
});
