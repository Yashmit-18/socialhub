// Client review: the client's page (no sign-in) and the link dialog on the Posts page, with the
// API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../ai/fixtures.js';
import { notificationHref, notificationText } from '../notifications/api.js';
import ClientReviewPage from './ClientReviewPage.jsx';
import { ClientReviewButton } from './ClientReviewLinks.jsx';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const TOKEN = 'a'.repeat(43);
const JOB = 'j'.repeat(24);
const view = (feedback = null) => ({
  workspace: { name: 'Acme Social', timezone: 'UTC' },
  label: 'Priya',
  sharedBy: 'Olivia Owner',
  expiresAt: '2026-12-24T10:00:00.000Z',
  posts: [
    {
      id: JOB,
      scheduledAt: '2026-12-12T10:00:00.000Z',
      state: 'SCHEDULED',
      accounts: [{ name: 'Acme Bakery', platform: 'FACEBOOK_PAGE' }],
      caption: 'Cinnamon rolls are back!',
      media: [],
      feedback,
    },
  ],
});

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

function renderClientPage(routes) {
  const mock = mockFetch(routes);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[`/review/${TOKEN}`]}>
      <QueryClientProvider client={queryClient}>
        <Routes>
          <Route path="/review/:token" element={<ClientReviewPage />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return mock;
}

describe('client review page (no sign-in)', () => {
  it('shows the posts and sends an approval with the client’s name', async () => {
    const user = userEvent.setup();
    const mock = renderClientPage({
      [`GET /client-review/${TOKEN}`]: () => jsonResponse(200, view()),
      [`POST /client-review/${TOKEN}/feedback`]: ({ init }) => {
        const body = JSON.parse(init.body);
        return jsonResponse(201, {
          feedback: {
            decision: body.decision,
            comment: body.comment,
            name: body.name,
            at: '2026-12-10T10:00:00.000Z',
          },
        });
      },
    });
    expect(await screen.findByText('Posts from Acme Social for your review')).toBeInTheDocument();
    expect(screen.getByText('Cinnamon rolls are back!')).toBeInTheDocument();
    const approve = screen.getByRole('button', { name: 'Approve' });
    expect(approve).toBeDisabled();
    await user.type(screen.getByLabelText('Your name'), 'Priya');
    await user.click(approve);
    expect(await screen.findByText('Approved by Priya')).toBeInTheDocument();
    const sent = mock.calls.find((c) => c.key.startsWith('POST'));
    expect(JSON.parse(sent.init.body)).toEqual({
      jobId: JOB,
      decision: 'APPROVED',
      comment: '',
      name: 'Priya',
    });
    // No sign-in token is sent from this page.
    expect(sent.init.headers?.Authorization).toBeUndefined();
    expect(localStorage.getItem('sh-client-review-name')).toBe('Priya');
  });

  it('asks for a comment before sending changes', async () => {
    const user = userEvent.setup();
    localStorage.setItem('sh-client-review-name', 'Priya');
    const mock = renderClientPage({
      [`GET /client-review/${TOKEN}`]: () => jsonResponse(200, view()),
      [`POST /client-review/${TOKEN}/feedback`]: () =>
        jsonResponse(201, {
          feedback: {
            decision: 'CHANGES_REQUESTED',
            comment: 'Say 10 am',
            name: 'Priya',
            at: '2026-12-10T10:00:00.000Z',
          },
        }),
    });
    await user.click(await screen.findByRole('button', { name: 'Request changes' }));
    const send = screen.getByRole('button', { name: 'Send the changes' });
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText('What should change?'), 'Say 10 am');
    await user.click(send);
    expect(await screen.findByText('Priya asked for changes')).toBeInTheDocument();
    expect(JSON.parse(mock.calls.find((c) => c.key.startsWith('POST')).init.body).decision).toBe(
      'CHANGES_REQUESTED',
    );
  });

  it('explains a link that no longer works', async () => {
    renderClientPage({
      [`GET /client-review/${TOKEN}`]: () => apiError(404, 'NOT_FOUND', 'gone'),
    });
    expect(await screen.findByText('This link does not work')).toBeInTheDocument();
  });
});

describe('client review links (Posts page)', () => {
  it('makes a link, shows it once with Copy, and switches links off', async () => {
    setAccessToken('test-token');
    const user = userEvent.setup();
    let items = [];
    const mock = mockFetch({
      [`GET ${BASE}/client-review-links`]: () => jsonResponse(200, { items }),
      [`POST ${BASE}/client-review-links`]: ({ init }) => {
        const link = {
          id: 'l1',
          label: JSON.parse(init.body).label,
          posts: 3,
          feedback: 0,
          views: 0,
          active: true,
          expiresAt: '2026-12-24T10:00:00.000Z',
          revokedAt: null,
        };
        items = [link];
        return jsonResponse(201, { link, url: `https://app.test/review/${TOKEN}` });
      },
      [`DELETE ${BASE}/client-review-links/l1`]: () => {
        items = [{ ...items[0], active: false, revokedAt: '2026-12-10T10:00:00.000Z' }];
        return jsonResponse(200, { link: items[0] });
      },
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceProvider workspace={workspace('OWNER')}>
          <ClientReviewButton />
        </WorkspaceProvider>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Client review' }));
    const dialog = await screen.findByRole('dialog', { name: 'Client review' });
    await user.type(within(dialog).getByLabelText('Who is it for?'), 'Priya');
    await user.selectOptions(within(dialog).getByLabelText('Posts scheduled in the next'), '7');
    await user.click(within(dialog).getByRole('button', { name: 'Make the link' }));
    expect(await within(dialog).findByText(`https://app.test/review/${TOKEN}`)).toBeInTheDocument();
    expect(JSON.parse(mock.calls.find((c) => c.key.startsWith('POST')).init.body)).toEqual({
      label: 'Priya',
      days: 7,
      expiresInDays: 14,
    });
    await user.click(await within(dialog).findByRole('button', { name: 'Switch off' }));
    await waitFor(() => expect(mock.count(`DELETE ${BASE}/client-review-links/l1`)).toBe(1));
    expect(await within(dialog).findByText(/switched off/)).toBeInTheDocument();
    setAccessToken(null);
  });

  it('is only offered to members who may publish', () => {
    mockFetch({});
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WorkspaceProvider workspace={workspace('VIEWER')}>
          <ClientReviewButton />
        </WorkspaceProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Client review' })).toBeNull();
  });
});

describe('client feedback notifications', () => {
  it('says what the client decided and links to the scheduled post', () => {
    const n = {
      type: 'CLIENT_FEEDBACK',
      actorName: 'Priya (client)',
      decision: 'APPROVED',
      jobId: 'j1',
      draftId: null,
    };
    expect(notificationText(n)).toBe('Priya (client) approved a post');
    expect(notificationText({ ...n, decision: 'CHANGES_REQUESTED' })).toBe(
      'Priya (client) asked for changes to a post',
    );
    expect(notificationHref(n, 'acme')).toBe('/w/acme/publishing?tab=scheduled&post=j1');
  });
});
