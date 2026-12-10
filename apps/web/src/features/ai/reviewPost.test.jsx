// "Review to post" in the composer, with the API mocked by fetch. Drawing needs a real canvas
// (not in jsdom), so the quote picture is a stand-in here; its layout maths is tested directly.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { AiCaptionHelper } from './AiCaptionHelper.jsx';
import { BASE, workspace } from './fixtures.js';
import { quoteAuthor, quoteLayout } from './quoteCard.js';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./quoteCard.js', async (importOriginal) => ({
  ...(await importOriginal()),
  quoteCardBlob: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
  quoteCardFile: vi.fn(async () => new File(['x'], 'customer-review.jpg', { type: 'image/jpeg' })),
}));
const uploaded = {
  id: 'c'.repeat(24),
  kind: 'IMAGE',
  status: 'READY',
  fileName: 'customer-review.jpg',
  url: 'https://cdn.test/c.jpg',
};
vi.mock('../media/api.js', () => ({ uploadToLibrary: vi.fn(async () => uploaded) }));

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
const REVIEW = 'We ordered a birthday cake and it was perfect. The staff were so kind!';

beforeEach(() => {
  setAccessToken('test-token');
  vi.stubEnv('VITE_COMPOSER_MEDIA_UPLOAD', 'true');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function renderHelper() {
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, status),
    [`POST ${BASE}/ai/assist/review-post`]: () =>
      jsonResponse(200, {
        caption: 'Thank you, Priya S.! 🎂',
        hashtags: ['thankyou'],
        quote: 'The staff were so kind!',
        reviewer: 'Priya S.',
        source: 'Google',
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
          state={{ caption: '', hashtags: [] }}
          dispatch={dispatch}
          platform="FACEBOOK_PAGE"
          pageName="Acme Bakery"
        />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, dispatch };
}

describe('Review to post', () => {
  it('writes a thank-you post, and adds it with the quote picture after the customer’s OK', async () => {
    const user = userEvent.setup();
    const { mock, dispatch } = renderHelper();
    await user.click(await screen.findByRole('button', { name: 'Review to post' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review to post' });
    await user.type(within(dialog).getByLabelText('The review'), REVIEW);
    await user.type(within(dialog).getByLabelText('Show the customer as'), 'Priya S.');
    await user.click(within(dialog).getByRole('button', { name: /Write the post/ }));
    expect(await within(dialog).findByLabelText(/Post text/)).toHaveValue(
      'Thank you, Priya S.! 🎂',
    );
    expect(JSON.parse(mock.calls.find((c) => c.key.endsWith('/review-post')).init.body)).toEqual({
      review: REVIEW,
      reviewer: 'Priya S.',
      source: 'GOOGLE',
      pageName: 'Acme Bakery',
    });
    expect(
      await within(dialog).findByAltText('Quote picture: The staff were so kind!'),
    ).toBeInTheDocument();

    const use = within(dialog).getByRole('button', { name: 'Use in my post' });
    expect(use).toBeDisabled();
    await user.click(
      within(dialog).getByRole('checkbox', { name: /happy for us to share their review and name/ }),
    );
    await user.click(use);
    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ value: 'Thank you, Priya S.! 🎂' }),
      ),
    );
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ tags: ['thankyou'] }));
    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [expect.objectContaining({ id: `remote_${uploaded.id}` })],
        }),
      ),
    );
  });
});

describe('quote picture layout', () => {
  const measureAt = (text, size) => text.length * size * 0.55;

  it('uses big letters for short quotes and smaller ones for long quotes, centred', () => {
    const short = quoteLayout({ quote: '“Lovely!”', measureAt });
    expect(short.fontSize).toBe(72);
    expect(short.lines).toEqual(['“Lovely!”']);
    const long = quoteLayout({
      quote: `“${'We ordered a birthday cake and it was perfect and the staff were so kind. '.repeat(3)}”`,
      measureAt,
    });
    expect(long.fontSize).toBeLessThan(72);
    expect(long.lines.length).toBeLessThanOrEqual(7);
    expect(long.top).toBeGreaterThan(0);
  });

  it('signs the quote', () => {
    expect(quoteAuthor('Priya S.', 'Google')).toBe('— Priya S. · Google review');
    expect(quoteAuthor('', null)).toBe('— A happy customer');
    expect(quoteAuthor('', 'WhatsApp')).toBe('— WhatsApp review');
  });
});
