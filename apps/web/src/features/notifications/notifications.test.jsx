// The notification bell in the top bar. MOCKED FRONTEND TESTS: the SocialHub API is a fetch
// mock; who gets which notification is tested in apps/api/test/notifications.test.js.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { NotificationBell } from './NotificationBell.jsx';
import { notificationHref, notificationText, unreadLabel } from './api.js';

const WS = { id: 'w1', slug: 'acme' };
const LIST = 'GET /workspaces/w1/notifications';
const READ = 'POST /workspaces/w1/notifications/read';
const now = new Date().toISOString();
const item = (overrides) => ({
  id: 'n1',
  type: 'REVIEW_REQUESTED',
  actorName: 'Eddie Editor',
  draftId: 'd'.repeat(24),
  jobId: null,
  preview: 'Diwali offer',
  message: 'Check the price',
  failed: null,
  published: null,
  viaPublish: false,
  simulated: false,
  read: false,
  createdAt: now,
  ...overrides,
});

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

function renderBell() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/w/acme']}>
        <NotificationBell workspace={WS} />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  setAccessToken('test-token');
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('notification texts', () => {
  it('says what happened in plain words', () => {
    expect(notificationText(item())).toBe('Eddie Editor sent a post for your review');
    expect(notificationText(item({ type: 'REVIEW_APPROVED', actorName: 'Olivia' }))).toBe(
      'Olivia approved your post',
    );
    expect(
      notificationText(item({ type: 'REVIEW_APPROVED', actorName: 'Olivia', viaPublish: true })),
    ).toBe('Olivia approved and published your post');
    expect(notificationText(item({ type: 'REVIEW_CHANGES_REQUESTED', actorName: null }))).toBe(
      'A reviewer asked for changes to your post',
    );
    expect(notificationText(item({ type: 'POST_FAILED', failed: 2, published: 1 }))).toBe(
      'Your post could not be posted to 2 accounts',
    );
    expect(
      notificationText(item({ type: 'POST_FAILED', failed: 1, published: 0, simulated: true })),
    ).toBe('Your post could not be posted (simulation)');
  });

  it('links to the draft, or to the post on the right Posts tab', () => {
    expect(notificationHref(item(), 'acme')).toBe(`/w/acme/compose?draft=${'d'.repeat(24)}`);
    const job = { draftId: null, jobId: 'j1' };
    expect(notificationHref(item({ ...job, published: 0 }), 'acme')).toBe(
      '/w/acme/publishing?tab=failed&post=j1',
    );
    expect(notificationHref(item({ ...job, published: 2 }), 'acme')).toBe(
      '/w/acme/publishing?tab=partial&post=j1',
    );
  });

  it('caps the unread count', () => {
    expect(unreadLabel(3)).toBe('3');
    expect(unreadLabel(51)).toBe('50+');
  });
});

describe('the bell', () => {
  it('shows the unread count, lists notifications, and opening one marks it read', async () => {
    const user = userEvent.setup();
    const api = mockFetch({
      [LIST]: () =>
        jsonResponse(200, {
          items: [
            item(),
            item({
              id: 'n2',
              type: 'POST_FAILED',
              draftId: null,
              jobId: 'j1',
              preview: 'Weekend brunch',
              failed: 1,
              published: 0,
              message: '',
              read: true,
            }),
          ],
          unreadCount: 1,
        }),
      [READ]: () => jsonResponse(200, { updated: 1 }),
    });
    renderBell();

    const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
    await user.click(bell);
    expect(screen.getByText('Eddie Editor sent a post for your review')).toBeInTheDocument();
    expect(screen.getByText('“Diwali offer”')).toBeInTheDocument();
    expect(screen.getByText(/Check the price/)).toBeInTheDocument();
    expect(screen.getByText('Your post could not be posted')).toBeInTheDocument();

    await user.click(screen.getByTestId('notification-n1'));
    await waitFor(() => expect(api.count(READ)).toBe(1));
    expect(JSON.parse(api.calls.find((c) => c.key === READ).init.body)).toEqual({ ids: ['n1'] });
    expect(screen.getByTestId('where')).toHaveTextContent(
      `/w/acme/compose?draft=${'d'.repeat(24)}`,
    );

    // Opening a read one does not mark it again.
    await user.click(await screen.findByRole('button', { name: /Notifications/ }));
    await user.click(screen.getByTestId('notification-n2'));
    expect(screen.getByTestId('where')).toHaveTextContent('/w/acme/publishing?tab=failed&post=j1');
    expect(api.count(READ)).toBe(1);
  });

  it('marks all as read', async () => {
    const user = userEvent.setup();
    const api = mockFetch({
      [LIST]: () => jsonResponse(200, { items: [item(), item({ id: 'n2' })], unreadCount: 2 }),
      [READ]: () => jsonResponse(200, { updated: 2 }),
    });
    renderBell();
    await user.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(api.count(READ)).toBe(1));
    expect(JSON.parse(api.calls.find((c) => c.key === READ).init.body)).toEqual({ all: true });
  });

  it('says so when there is nothing', async () => {
    const user = userEvent.setup();
    mockFetch({ [LIST]: () => jsonResponse(200, { items: [], unreadCount: 0 }) });
    renderBell();
    const bell = await screen.findByRole('button', { name: 'Notifications' });
    await waitFor(() => expect(bell).toBeEnabled());
    await user.click(bell);
    expect(await screen.findByText(/Nothing new/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
  });
});
