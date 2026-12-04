// "Create image with AI" in the composer, with the API mocked by fetch (no server, no Google).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { AiImageButton } from './AiImageButton.jsx';
import { BASE, workspace } from './fixtures.js';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const MEDIA_ID = 'f'.repeat(24);
const gemini = {
  provider: 'GEMINI',
  slug: 'gemini',
  name: 'Google Gemini',
  configured: true,
  enabled: true,
  status: 'VALID',
  defaultModel: 'gemini-3.5-flash',
};
const status = (providers = [gemini]) => ({
  mode: 'LIVE',
  enabled: true,
  simulated: false,
  reason: null,
  message: null,
  limits: { maxOutputTokens: 8192 },
  providers,
});

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function renderButton({ providers, media = [], role = 'EDITOR' } = {}) {
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, status(providers)),
    [`POST ${BASE}/ai/assist/image`]: () =>
      jsonResponse(201, {
        media: {
          id: MEDIA_ID,
          kind: 'IMAGE',
          status: 'READY',
          fileName: 'ai-image-2026-12-04.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 120000,
          width: 1024,
          height: 1280,
          url: 'https://cdn.example.test/ai.jpg',
          thumbnailUrl: 'https://cdn.example.test/ai.jpg',
          aiGenerated: { provider: 'GEMINI', simulated: false },
        },
        provider: 'GEMINI',
        model: 'gemini-3.1-flash-lite-image',
        simulated: false,
        remainingToday: 29,
      }),
  });
  const dispatch = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={workspace(role)}>
        <AiImageButton
          state={{ caption: 'Fresh croissants today', media }}
          dispatch={dispatch}
          pageName="Acme Bakery"
          mediaMax={20}
        />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, dispatch };
}

describe('Create image with AI', () => {
  it('creates an image only on request, shows it, and adds it to the post when chosen', async () => {
    const user = userEvent.setup();
    const { mock, dispatch } = renderButton();
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    expect(within(dialog).getByRole('button', { name: /Create image/ })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: 'Use my caption as the idea' }));
    expect(within(dialog).getByLabelText('Describe the picture')).toHaveValue(
      'Fresh croissants today',
    );
    await user.click(within(dialog).getByRole('radio', { name: /Portrait/ }));
    expect(mock.count(`POST ${BASE}/ai/assist/image`)).toBe(0);
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));

    const img = await within(dialog).findByRole('img', { name: /Created with AI/ });
    expect(img).toHaveAttribute('src', 'https://cdn.example.test/ai.jpg');
    expect(dialog).toHaveTextContent('1024 × 1280 · 29 more AI images allowed today');
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/image`).init.body),
    ).toEqual({
      description: 'Fresh croissants today',
      aspectRatio: '4:5',
      caption: 'Fresh croissants today',
      pageName: 'Acme Bakery',
    });
    expect(dispatch).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: /Add to post/ }));
    const [action] = dispatch.mock.calls[0];
    expect(action.type).toBe('media/add');
    expect(action.items[0]).toMatchObject({
      id: `remote_${MEDIA_ID}`,
      kind: 'IMAGE',
      width: 1024,
      height: 1280,
      previewUrl: 'https://cdn.example.test/ai.jpg',
      upload: { status: 'UPLOADED', mediaId: MEDIA_ID },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('explains that a Gemini key is needed, and is off when the post is full', async () => {
    renderButton({ providers: [{ ...gemini, configured: false }], role: 'OWNER' });
    expect(await screen.findByRole('button', { name: 'Create image with AI' })).toBeDisabled();
    expect(
      screen.getByText('Needs a Google Gemini key in Settings › AI providers.'),
    ).toBeInTheDocument();
  });

  it('is disabled when the post already has the most files', async () => {
    renderButton({ media: Array.from({ length: 20 }, (_, i) => ({ id: `m${i}` })) });
    expect(await screen.findByRole('button', { name: 'Create image with AI' })).toBeDisabled();
    expect(screen.getByText('This post already has the most files allowed.')).toBeInTheDocument();
  });
});
