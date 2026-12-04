// Posts page › Bulk upload, with the API mocked by fetch. Nothing reaches a server or Meta.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BulkUploadDialog } from './BulkUploadDialog.jsx';
import { BASE, WS } from './fixtures.js';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const page = (id, name, overrides = {}) => ({
  id,
  name,
  platform: 'FACEBOOK_PAGE',
  connectionStatus: 'ACTIVE',
  publishingStatus: 'READY',
  health: { readiness: 'READY', readinessReasons: [], needsAttention: false },
  ...overrides,
});
const PAGE_1 = '1'.repeat(24);
const PAGE_2 = '2'.repeat(24);
const BROKEN = '3'.repeat(24);

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const csv = (...lines) =>
  new File([['date,time,caption', ...lines].join('\n')], 'posts.csv', { type: 'text/csv' });

beforeEach(() => {
  setAccessToken('test-token');
  vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderDialog({ simulatedMode = true, onJob } = {}) {
  let drafts = 0;
  let jobs = 0;
  const mock = mockFetch({
    [`GET ${BASE}/social-accounts`]: () =>
      jsonResponse(200, {
        items: [
          page(PAGE_1, 'Acme Store'),
          page(PAGE_2, 'Acme Cafe'),
          page(BROKEN, 'Old Page', {
            connectionStatus: 'EXPIRED',
            health: { readiness: 'UNAVAILABLE', readinessReasons: [], needsAttention: true },
          }),
        ],
      }),
    [`POST ${BASE}/content-packages`]: () => {
      drafts += 1;
      return jsonResponse(201, { contentPackage: { id: `p${drafts}` } });
    },
    [`POST ${BASE}/publish-jobs`]: (req) => {
      jobs += 1;
      return (
        onJob?.(req, jobs) ?? jsonResponse(201, { publishJob: { id: `j${jobs}` }, created: true })
      );
    },
  });
  const onClose = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <BulkUploadDialog
        workspaceId={WS}
        workspaceTimeZone="UTC"
        simulatedMode={simulatedMode}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  return { mock, onClose };
}

const bodies = (mock, key) =>
  mock.calls.filter((c) => c.key === key).map((c) => JSON.parse(c.init.body));

describe('bulk upload', () => {
  it('shows every row, skips the broken ones, and schedules the rest to the ticked Pages', async () => {
    const user = userEvent.setup();
    const { mock, onClose } = renderDialog();
    await user.upload(
      screen.getByLabelText('CSV file'),
      csv(
        `${day(2)},10:00,First post`,
        `${day(3)},6:30 PM,"Second, with a comma"`,
        `${day(3)},,No time`,
      ),
    );
    expect(
      await screen.findByText('2. Check the posts (2 of 3 can be scheduled)'),
    ).toBeInTheDocument();
    expect(screen.getByText('“” is not a time. Use 18:30 or 6:30 PM.')).toBeInTheDocument();

    // Only Pages that can receive posts are offered.
    await screen.findByRole('checkbox', { name: /Acme Store/ });
    expect(screen.queryByRole('checkbox', { name: /Old Page/ })).toBeNull();
    const send = screen.getByRole('button', { name: 'Schedule 2 posts' });
    expect(send).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /Acme Store/ }));
    await user.click(screen.getByRole('checkbox', { name: /Acme Cafe/ }));
    await user.click(send);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(bodies(mock, `POST ${BASE}/content-packages`)).toEqual([
      { caption: 'First post', targetAccountIds: [PAGE_1, PAGE_2] },
      { caption: 'Second, with a comma', targetAccountIds: [PAGE_1, PAGE_2] },
    ]);
    const jobs = bodies(mock, `POST ${BASE}/publish-jobs`);
    expect(jobs.map((j) => [j.contentPackageId, j.scheduledAt])).toEqual([
      ['p1', `${day(2)}T10:00:00.000Z`],
      ['p2', `${day(3)}T18:30:00.000Z`],
    ]);
    expect(jobs.every((j) => j.confirmRealPost === undefined)).toBe(true);
    expect(new Set(jobs.map((j) => j.idempotencyKey)).size).toBe(2);
    expect(toast.success).toHaveBeenCalledWith('2 posts scheduled as simulations', {
      description: 'Nothing will be posted to Facebook.',
    });
  });

  it('needs the real-post confirmation in a live workspace, and sends it', async () => {
    const user = userEvent.setup();
    const { mock } = renderDialog({ simulatedMode: false });
    await user.upload(screen.getByLabelText('CSV file'), csv(`${day(2)},10:00,Real post`));
    await user.click(await screen.findByRole('checkbox', { name: /Acme Store/ }));
    expect(screen.getByText('This creates a REAL public post.')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Schedule 1 post' });
    expect(send).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /I understand/ }));
    await user.click(send);
    await waitFor(() => expect(mock.count(`POST ${BASE}/publish-jobs`)).toBe(1));
    expect(bodies(mock, `POST ${BASE}/publish-jobs`)[0]).toMatchObject({
      confirmRealPost: true,
      socialAccountIds: [PAGE_1],
    });
  });

  it('stops at a refused post, and trying again creates nothing twice', async () => {
    const user = userEvent.setup();
    let refuse = true;
    const { mock, onClose } = renderDialog({
      onJob: (_req, n) => {
        if (n === 2 && refuse) {
          refuse = false;
          return apiError(503, 'PUBLISHING_UNAVAILABLE', 'Publishing is not available right now.');
        }
        return undefined;
      },
    });
    await user.upload(
      screen.getByLabelText('CSV file'),
      csv(`${day(2)},10:00,One`, `${day(2)},11:00,Two`, `${day(2)},12:00,Three`),
    );
    await user.click(await screen.findByRole('checkbox', { name: /Acme Store/ }));
    await user.click(screen.getByRole('button', { name: 'Schedule 3 posts' }));

    expect(
      await screen.findByText('Not scheduled: Publishing is not available right now.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/1 of 3 posts are scheduled/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    // The Pages cannot change half-way: the drafts already made are for them.
    expect(screen.getByRole('checkbox', { name: /Acme Store/ })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Schedule the other 2' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    // Three drafts in all (the refused row's draft was reused), and the refused row was asked
    // again with the same key.
    expect(mock.count(`POST ${BASE}/content-packages`)).toBe(3);
    const jobs = bodies(mock, `POST ${BASE}/publish-jobs`);
    expect(jobs.map((j) => j.contentPackageId)).toEqual(['p1', 'p2', 'p2', 'p3']);
    expect(jobs[1].idempotencyKey).toBe(jobs[2].idempotencyKey);
  });

  it('explains a file it cannot use', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.upload(
      screen.getByLabelText('CSV file'),
      new File(['title,when\nHi,now'], 'wrong.csv', { type: 'text/csv' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The first row must name the columns date, time and caption. Missing: date, time, caption.',
    );
    expect(within(screen.getByRole('dialog')).queryByText(/2\. Check the posts/)).toBeNull();
  });
});
