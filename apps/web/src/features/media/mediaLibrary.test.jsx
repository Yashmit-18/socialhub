// Media library page and the composer's "Choose from library", with the API mocked by fetch:
// no server, nothing is uploaded or deleted for real.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../ai/fixtures.js';
import { fileProblem, formatBytes, timeUntil } from './api.js';
import MediaLibraryPage from './MediaLibraryPage.jsx';
import { LibraryButton } from './MediaPicker.jsx';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const item = (n, overrides = {}) => ({
  id: String(n).repeat(24),
  kind: 'IMAGE',
  status: 'READY',
  fileName: `photo-${n}.jpg`,
  mimeType: 'image/jpeg',
  sizeBytes: 120_000,
  width: 1024,
  height: 1024,
  durationSec: null,
  url: `https://cdn.example.test/photo-${n}.jpg`,
  thumbnailUrl: `https://cdn.example.test/photo-${n}.jpg`,
  aiGenerated: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  saved: false,
  usedInDrafts: 0,
  inUse: false,
  canDelete: true,
  removedAfter: new Date(Date.now() + 5 * 3_600_000).toISOString(),
  ...overrides,
});

const ITEMS = [
  item(1, { aiGenerated: { provider: 'CLOUDFLARE', simulated: false } }),
  item(2, { saved: true, removedAfter: null }),
  item(3, { usedInDrafts: 2, inUse: true, canDelete: false, removedAfter: null }),
];

beforeEach(() => setAccessToken('test-token'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function libraryMock() {
  return mockFetch({
    [`GET ${BASE}/media`]: ({ url }) =>
      jsonResponse(200, {
        items: url.searchParams.get('kind') === 'VIDEO' ? [] : ITEMS,
        nextCursor: null,
        storage: { files: 3, bytes: 360_000 },
      }),
    [`PUT ${BASE}/media/${item(1).id}/saved`]: ({ init }) =>
      jsonResponse(200, { media: { ...item(1), saved: JSON.parse(init.body).saved } }),
    [`DELETE ${BASE}/media/${item(1).id}`]: () => new Response(null, { status: 204 }),
    [`GET ${BASE}/media/${item(2).id}`]: () => jsonResponse(200, { media: item(2) }),
  });
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function renderPage(role = 'OWNER') {
  const mock = libraryMock();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/w/acme/media']}>
      <QueryClientProvider client={queryClient}>
        <WorkspaceProvider workspace={workspace(role)}>
          <Routes>
            <Route path="/w/acme/media" element={<MediaLibraryPage />} />
            <Route path="/w/acme/compose" element={<Where />} />
          </Routes>
        </WorkspaceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return mock;
}

describe('Media library page', () => {
  it('shows files with their state, filters, keeps and deletes', async () => {
    const user = userEvent.setup();
    const mock = renderPage();
    const files = await screen.findByRole('list', { name: 'Files' });
    expect(within(files).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText(/3 files, 360 KB/)).toBeInTheDocument();
    expect(within(files).getByText('AI')).toBeInTheDocument();
    expect(within(files).getByText('Kept')).toBeInTheDocument();
    expect(within(files).getByText('In 2 drafts')).toBeInTheDocument();
    expect(within(files).getByText(/Removed in [45] hours/)).toBeInTheDocument();
    // A file drafts use cannot be deleted.
    expect(screen.queryByRole('button', { name: 'Delete photo-3.jpg' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Keep photo-1.jpg' }));
    await waitFor(() => expect(mock.count(`PUT ${BASE}/media/${item(1).id}/saved`)).toBe(1));
    expect(JSON.parse(mock.calls.find((c) => c.key.startsWith('PUT')).init.body)).toEqual({
      saved: true,
    });

    await user.click(screen.getByRole('button', { name: 'Delete photo-1.jpg' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete this file?' });
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mock.count(`DELETE ${BASE}/media/${item(1).id}`)).toBe(1));

    await user.click(screen.getByRole('tab', { name: 'Videos' }));
    expect(await screen.findByText('Nothing here')).toBeInTheDocument();
    const last = mock.calls.filter((c) => c.key === `GET ${BASE}/media`).at(-1);
    expect(last.url.searchParams.get('kind')).toBe('VIDEO');
  });

  it('opens a new post with the chosen files', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('list', { name: 'Files' });
    await user.click(screen.getByRole('button', { name: 'Select photo-1.jpg' }));
    await user.click(screen.getByRole('button', { name: 'Select photo-2.jpg' }));
    const bar = screen.getByRole('region', { name: 'Selected files' });
    expect(within(bar).getByText('2 selected')).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: 'Use in a new post' }));
    expect(screen.getByTestId('where')).toHaveTextContent(
      `/w/acme/compose?media=${item(1).id},${item(2).id}`,
    );
  });

  it('lets viewers look but not change anything', async () => {
    renderPage('VIEWER');
    await screen.findByRole('list', { name: 'Files' });
    expect(screen.queryByRole('button', { name: /^Keep / })).toBeNull();
    expect(screen.queryByRole('button', { name: /Use .* in a new post/ })).toBeNull();
  });
});

describe('Choose from library (composer)', () => {
  it('adds the picked files to the post, and not files already in it', async () => {
    const user = userEvent.setup();
    libraryMock();
    const dispatch = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceProvider workspace={workspace('EDITOR')}>
          <LibraryButton
            state={{ media: [{ id: `remote_${item(2).id}`, upload: { mediaId: item(2).id } }] }}
            dispatch={dispatch}
            mediaMax={20}
          />
        </WorkspaceProvider>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Choose from library' }));
    const dialog = await screen.findByRole('dialog', { name: 'Choose from your library' });
    await within(dialog).findByRole('list', { name: 'Library files' });
    expect(within(dialog).getByRole('button', { name: 'Select photo-2.jpg' })).toBeDisabled();
    expect(within(dialog).getByText('Already in the post')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Select photo-3.jpg' }));
    await user.click(within(dialog).getByRole('button', { name: 'Select photo-1.jpg' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add 2 to post' }));
    const action = dispatch.mock.calls[0][0];
    expect(action.items.map((m) => m.upload.mediaId)).toEqual([item(3).id, item(1).id]);
  });
});

describe('library helpers', () => {
  it('checks files, sizes and times', () => {
    expect(fileProblem(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toBeNull();
    expect(fileProblem(new File(['x'], 'a.webp', { type: 'image/webp' }))).toMatch(/only JPEG/);
    expect(formatBytes(360_000)).toBe('360 KB');
    expect(formatBytes(34_500_000)).toBe('35 MB');
    expect(formatBytes(2_500_000)).toBe('2.5 MB');
    expect(timeUntil(Date.now() + 5.5 * 3_600_000)).toBe('in 5 hours');
    expect(timeUntil(Date.now() + 10 * 60_000)).toBe('in 10 minutes');
  });
});
