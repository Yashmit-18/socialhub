// Posts page tools: search and account filter, acting on several scheduled posts at once, and
// repeating a scheduled post. The API is mocked with fetch; nothing is published.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import PublishingPage from './PublishingPage.jsx';
import { BASE, destination, job, status, summary, workspace } from './fixtures.js';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const LIST = `GET ${BASE}/publish-jobs`;
const ACCOUNTS = [
  { id: 'a1', name: 'Acme Store', platform: 'FACEBOOK_PAGE' },
  { id: 'a2', name: 'Acme Labs', platform: 'FACEBOOK_PAGE' },
];

/** 09:00 UTC, `days` days from today (the fixture workspace is in UTC). */
function at9(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(9, 0, 0, 0);
  return d.toISOString();
}

const scheduledJob = (id, caption, days = 2) =>
  job({
    id,
    status: 'SCHEDULED',
    scheduledAt: at9(days),
    canReschedule: true,
    canCancel: true,
    content: { captionPreview: caption, mediaCount: 0, hasVideo: false },
    destinations: [
      destination({
        state: 'SCHEDULED',
        scheduledAt: at9(days),
        completedAt: null,
        canCancel: true,
      }),
    ],
  });

function renderPage({ jobs = [], statusBody = status(), extra = {}, path } = {}) {
  const details = Object.fromEntries(
    jobs.map((j) => [
      `GET ${BASE}/publish-jobs/${j.id}`,
      () => jsonResponse(200, { publishJob: j }),
    ]),
  );
  const mock = mockFetch({
    [`GET ${BASE}/publishing/status`]: () => jsonResponse(200, statusBody),
    [`GET ${BASE}/publish-jobs/summary`]: () => jsonResponse(200, summary({ SCHEDULED: 2 })),
    [LIST]: () => jsonResponse(200, { items: jobs, nextCursor: null }),
    [`GET ${BASE}/social-accounts`]: () => jsonResponse(200, { items: ACCOUNTS }),
    ...details,
    ...extra,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/w/:slug/publishing',
        element: (
          <WorkspaceProvider workspace={workspace('OWNER')}>
            <PublishingPage />
          </WorkspaceProvider>
        ),
      },
    ],
    { initialEntries: [path ?? '/w/acme/publishing?tab=scheduled'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return mock;
}

const listCalls = (mock) => mock.calls.filter((c) => c.key === LIST).map((c) => c.url.searchParams);
const bodies = (mock, key) =>
  mock.calls.filter((c) => c.key === key).map((c) => JSON.parse(c.init.body ?? '{}'));

beforeEach(() => {
  setAccessToken('test-token');
  vi.clearAllMocks();
  vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'true');
});

afterEach(() => {
  setAccessToken(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('finding posts', () => {
  it('asks the API with the words typed and the account chosen', async () => {
    const mock = renderPage({
      jobs: [scheduledJob('j1', 'Summer sale')],
      path: '/w/acme/publishing',
    });
    await screen.findByText('Summer sale');

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search posts' }), 'sale');
    await waitFor(() => expect(listCalls(mock).some((p) => p.get('q') === 'sale')).toBe(true));
    expect(
      listCalls(mock)
        .filter((p) => p.get('q'))
        .every((p) => p.get('q') === 'sale'),
    ).toBe(true);

    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Show posts for' }),
      'a2',
    );
    await waitFor(() =>
      expect(
        listCalls(mock).some((p) => p.get('accountId') === 'a2' && p.get('q') === 'sale'),
      ).toBe(true),
    );
  });

  it('says when nothing matches and clears the search in one click', async () => {
    const mock = renderPage({
      path: '/w/acme/publishing',
      extra: {
        [LIST]: ({ url }) =>
          jsonResponse(200, {
            items: url.searchParams.get('q') ? [] : [scheduledJob('j1', 'Summer sale')],
            nextCursor: null,
          }),
      },
    });
    await screen.findByText('Summer sale');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search posts' }), 'zzz');
    expect(await screen.findByText('No posts match')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(await screen.findByText('Summer sale')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search posts' })).toHaveValue('');
    expect(listCalls(mock).at(-1).get('q')).toBeNull();
  });
});

describe('several scheduled posts at once', () => {
  it('moves the selected posts by a week, each keeping its time', async () => {
    const one = scheduledJob('j1', 'First post', 2);
    const two = scheduledJob('j2', 'Second post', 3);
    const ok = (j) => () => jsonResponse(200, { publishJob: j });
    const mock = renderPage({
      jobs: [one, two],
      extra: {
        [`PATCH ${BASE}/publish-jobs/j1/schedule`]: ok(one),
        [`PATCH ${BASE}/publish-jobs/j2/schedule`]: ok(two),
      },
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select: First post' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select: Second post' }));
    expect(screen.getByText('2 posts selected')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Move' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move 2 posts' });
    await userEvent.click(within(dialog).getByRole('button', { name: '+1 week' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move 2 posts' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 posts moved'));
    expect(bodies(mock, `PATCH ${BASE}/publish-jobs/j1/schedule`)).toEqual([
      { scheduledAt: at9(9) },
    ]);
    expect(bodies(mock, `PATCH ${BASE}/publish-jobs/j2/schedule`)).toEqual([
      { scheduledAt: at9(10) },
    ]);
  });

  it('cancels the selected posts after a confirmation and reports one that failed', async () => {
    const one = scheduledJob('j1', 'First post');
    const two = scheduledJob('j2', 'Second post');
    const mock = renderPage({
      jobs: [one, two],
      extra: {
        [`POST ${BASE}/publish-jobs/j1/cancel`]: () => jsonResponse(200, { publishJob: one }),
        [`POST ${BASE}/publish-jobs/j2/cancel`]: () =>
          apiError(409, 'CONFLICT', 'Nothing in this job can be cancelled any more.'),
      },
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select all shown' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel posts' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel 2 posts?' });
    expect(mock.count(`POST ${BASE}/publish-jobs/j1/cancel`)).toBe(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel 2 posts' }));

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith('1 post cancelled, 1 could not be.', {
        description: 'Nothing in this job can be cancelled any more.',
      }),
    );
    expect(mock.count(`POST ${BASE}/publish-jobs/j1/cancel`)).toBe(1);
    expect(mock.count(`POST ${BASE}/publish-jobs/j2/cancel`)).toBe(1);
  });

  it('offers no checkboxes outside the Scheduled tab', async () => {
    renderPage({ jobs: [scheduledJob('j1', 'First post')], path: '/w/acme/publishing' });
    await screen.findByText('First post');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('repeating a scheduled post', () => {
  const COPY = (n) => `c0000000000000000000000${n}`;

  function repeatRoutes() {
    let copies = 0;
    return {
      [`POST ${BASE}/publish-jobs/j1/copy`]: () => {
        copies += 1;
        return jsonResponse(201, {
          contentPackage: { id: COPY(copies) },
          omitted: { media: 0, accounts: 0 },
        });
      },
      [`POST ${BASE}/publish-jobs`]: () =>
        jsonResponse(201, { publishJob: scheduledJob('jn', 'x'), created: true }),
      [`DELETE ${BASE}/content-packages/${COPY(1)}`]: () => jsonResponse(204),
      [`DELETE ${BASE}/content-packages/${COPY(2)}`]: () => jsonResponse(204),
    };
  }

  async function openRepeat() {
    await userEvent.click(
      await within(await screen.findByTestId('publish-job-j1')).findByRole('button', {
        name: /View details/,
      }),
    );
    const details = await screen.findByRole('dialog', { name: 'Post details' });
    await userEvent.click(within(details).getByRole('button', { name: 'Repeat' }));
    return screen.findByRole('dialog', { name: 'Repeat this post' });
  }

  it('schedules each repeat from its own copy, then deletes the copies (simulation)', async () => {
    const mock = renderPage({
      jobs: [scheduledJob('j1', 'Weekly tip', 1)],
      statusBody: status({ mode: 'SIMULATED' }),
      extra: repeatRoutes(),
    });
    const dialog = await openRepeat();
    const more = within(dialog).getByRole('spinbutton', { name: 'How many more times' });
    await userEvent.clear(more);
    await userEvent.type(more, '2');
    expect(within(dialog).getByText(/Repeat 2:/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Schedule 2 posts' }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        '2 posts scheduled (simulation: nothing will be posted)',
      ),
    );
    const created = bodies(mock, `POST ${BASE}/publish-jobs`);
    expect(created.map((b) => [b.contentPackageId, b.scheduledAt, b.socialAccountIds])).toEqual([
      [COPY(1), at9(8), ['a1']],
      [COPY(2), at9(15), ['a1']],
    ]);
    expect(new Set(created.map((b) => b.idempotencyKey)).size).toBe(2);
    expect(created.every((b) => b.confirmRealPost === undefined)).toBe(true);
    await waitFor(() =>
      expect(mock.calls.filter((c) => c.key.startsWith('DELETE')).length).toBe(2),
    );
  });

  it('needs the real-post confirmation in real publishing, and sends it', async () => {
    const mock = renderPage({ jobs: [scheduledJob('j1', 'Weekly tip', 1)], extra: repeatRoutes() });
    const dialog = await openRepeat();
    const more = within(dialog).getByRole('spinbutton', { name: 'How many more times' });
    await userEvent.clear(more);
    await userEvent.type(more, '1');
    const send = within(dialog).getByRole('button', { name: 'Schedule 1 post' });
    expect(send).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('checkbox'));
    await userEvent.click(send);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('1 post scheduled'));
    expect(bodies(mock, `POST ${BASE}/publish-jobs`)[0].confirmRealPost).toBe(true);
  });

  it('is not offered without team drafts', async () => {
    vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'false');
    renderPage({ jobs: [scheduledJob('j1', 'Weekly tip', 1)] });
    await userEvent.click(
      await within(await screen.findByTestId('publish-job-j1')).findByRole('button', {
        name: /View details/,
      }),
    );
    const details = await screen.findByRole('dialog', { name: 'Post details' });
    expect(within(details).getByRole('button', { name: /Change time/ })).toBeInTheDocument();
    expect(within(details).queryByRole('button', { name: 'Repeat' })).not.toBeInTheDocument();
  });

  it('stops when files of the post were deleted, and deletes the copy', async () => {
    const mock = renderPage({
      jobs: [scheduledJob('j1', 'Weekly tip', 1)],
      statusBody: status({ mode: 'SIMULATED' }),
      extra: {
        ...repeatRoutes(),
        [`POST ${BASE}/publish-jobs/j1/copy`]: () =>
          jsonResponse(201, {
            contentPackage: { id: COPY(1) },
            omitted: { media: 1, accounts: 0 },
          }),
      },
    });
    const dialog = await openRepeat();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Schedule 3 posts' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0][1].description).toMatch(/files of this post were deleted/);
    expect(mock.count(`POST ${BASE}/publish-jobs`)).toBe(0);
    expect(mock.count(`POST ${BASE}/publish-jobs/j1/copy`)).toBe(1);
    await waitFor(() => expect(mock.count(`DELETE ${BASE}/content-packages/${COPY(1)}`)).toBe(1));
  });
});
