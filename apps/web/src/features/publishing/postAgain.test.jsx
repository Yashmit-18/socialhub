// "Post again" in the post details: copies the post into a new draft and opens the composer.
// The API is mocked with fetch; nothing is published.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import PublishingPage from './PublishingPage.jsx';
import { BASE, job, status, summary, workspace } from './fixtures.js';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const COPY_ID = 'e'.repeat(24);

function renderPage({ role = 'OWNER', omitted = { media: 0, accounts: 0 } } = {}) {
  const published = job({ id: 'j1', status: 'PUBLISHED' });
  const mock = mockFetch({
    [`GET ${BASE}/publishing/status`]: () => jsonResponse(200, status()),
    [`GET ${BASE}/publish-jobs/summary`]: () => jsonResponse(200, summary()),
    [`GET ${BASE}/publish-jobs`]: () => jsonResponse(200, { items: [published], nextCursor: null }),
    [`GET ${BASE}/publish-jobs/j1`]: () => jsonResponse(200, { publishJob: published }),
    [`POST ${BASE}/publish-jobs/j1/copy`]: () =>
      jsonResponse(201, { contentPackage: { id: COPY_ID, status: 'DRAFT' }, omitted }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/w/:slug/publishing',
        element: (
          <WorkspaceProvider workspace={workspace(role)}>
            <PublishingPage />
          </WorkspaceProvider>
        ),
      },
      { path: '/w/:slug/compose', element: <p>Composer</p> },
    ],
    { initialEntries: ['/w/acme/publishing?tab=all'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { mock, router };
}

async function openDetails() {
  await userEvent.click(
    await within(await screen.findByTestId('publish-job-j1')).findByRole('button', {
      name: /View details/,
    }),
  );
  return screen.findByRole('dialog', { name: 'Post details' });
}

beforeEach(() => {
  setAccessToken('test-token');
  vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'true');
});
afterEach(() => {
  setAccessToken(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('post again', () => {
  it('copies the post and opens the copy in the composer', async () => {
    const { mock, router } = renderPage();
    const dialog = await openDetails();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Post again' }));
    expect(await screen.findByText('Composer')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/w/acme/compose');
    expect(router.state.location.search).toBe(`?draft=${COPY_ID}`);
    expect(mock.count(`POST ${BASE}/publish-jobs/j1/copy`)).toBe(1);
    expect(toast.success).toHaveBeenCalledWith('A copy is ready to change and publish');
  });

  it('says what could not be copied', async () => {
    renderPage({ omitted: { media: 2, accounts: 1 } });
    const dialog = await openDetails();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Post again' }));
    await screen.findByText('Composer');
    expect(toast.warning).toHaveBeenCalledWith(
      'A copy is ready. Left out: 2 files that no longer exist and 1 account you can no longer post to.',
    );
  });

  it('is not offered to someone who cannot create posts', async () => {
    renderPage({ role: 'VIEWER' });
    const dialog = await openDetails();
    expect(within(dialog).queryByRole('button', { name: 'Post again' })).toBeNull();
  });

  it('is not offered when team drafts are off on this site', async () => {
    vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'false');
    renderPage();
    const dialog = await openDetails();
    expect(within(dialog).queryByRole('button', { name: 'Post again' })).toBeNull();
  });
});
