// The posts calendar: date helpers, and the Calendar view of the Posts page with the API
// mocked by fetch. Nothing here talks to a real server or to Meta.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import {
  addDays,
  entriesByDay,
  gridRange,
  isMonth,
  monthGrid,
  shiftMonth,
  startOfDay,
} from './calendar.js';
import PublishingPage from './PublishingPage.jsx';
import { BASE, job, status, summary, workspace } from './fixtures.js';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

describe('calendar dates', () => {
  it('shows whole weeks, Monday first, around the month', () => {
    const december = monthGrid('2026-12');
    expect(december[0]).toBe('2026-11-30');
    expect(december.at(-1)).toBe('2027-01-03');
    expect(december).toHaveLength(35);
    // February 2027 starts on a Monday and ends on a Sunday: exactly four weeks.
    expect(monthGrid('2027-02')).toHaveLength(28);
    expect(monthGrid('2026-08')).toHaveLength(42);
  });

  it('moves between months and days across year ends', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(isMonth('2026-12')).toBe(true);
    expect(isMonth('2026-13')).toBe(false);
    expect(isMonth('junk')).toBe(false);
  });

  it('uses the workspace time zone for day boundaries', () => {
    expect(startOfDay('2026-12-02', 'Asia/Kolkata').toISOString()).toBe('2026-12-01T18:30:00.000Z');
    const range = gridRange(monthGrid('2026-12'), 'UTC');
    expect(range.from.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(range.to.toISOString()).toBe('2027-01-04T00:00:00.000Z');
    // 20:00 UTC on 1 December is already 2 December in India.
    const late = { id: 'e', at: '2026-12-01T20:00:00.000Z' };
    expect([...entriesByDay([late], 'Asia/Kolkata').keys()]).toEqual(['2026-12-02']);
    expect([...entriesByDay([late], 'UTC').keys()]).toEqual(['2026-12-01']);
  });
});

const CALENDAR = `GET ${BASE}/publish-jobs/calendar`;

beforeEach(() => setAccessToken('test-token'));
afterEach(() => {
  setAccessToken(null);
  vi.unstubAllGlobals();
});

const entry = (overrides = {}) => ({
  id: 'd1',
  jobId: 'j1',
  socialAccountId: 'a1',
  platform: 'FACEBOOK_PAGE',
  accountName: 'Acme Store',
  state: 'PUBLISHED',
  simulated: false,
  at: '2026-12-10T09:30:00.000Z',
  timeKind: 'done',
  captionPreview: 'Winter sale starts now',
  mediaCount: 1,
  hasVideo: false,
  externalUrl: 'https://facebook.com/1_2',
  postDeleted: false,
  ...overrides,
});

function renderCalendar(entries) {
  const opened = job({ id: 'j1' });
  const mock = mockFetch({
    [`GET ${BASE}/publishing/status`]: () => jsonResponse(200, status()),
    [`GET ${BASE}/publish-jobs/summary`]: () => jsonResponse(200, summary()),
    [CALENDAR]: () => jsonResponse(200, { entries, truncated: false }),
    [`GET ${BASE}/publish-jobs/j1`]: () => jsonResponse(200, { publishJob: opened }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/w/:slug/publishing',
        element: (
          <WorkspaceProvider workspace={workspace()}>
            <PublishingPage />
          </WorkspaceProvider>
        ),
      },
    ],
    { initialEntries: ['/w/acme/publishing?view=calendar&month=2026-12'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { mock, router };
}

describe('the Calendar view of the Posts page', () => {
  it('asks for the shown weeks and marks each day with its posts', async () => {
    const { mock } = renderCalendar([
      entry(),
      entry({
        id: 'd2',
        jobId: 'j2',
        state: 'SCHEDULED',
        timeKind: 'scheduled',
        at: '2026-12-24T18:00:00.000Z',
        captionPreview: 'Merry Christmas',
      }),
    ]);
    expect(await screen.findByRole('heading', { name: /December 2026/ })).toBeInTheDocument();
    const call = await waitFor(() => {
      const found = mock.calls.find((c) => c.key === CALENDAR);
      expect(found).toBeTruthy();
      return found;
    });
    expect(call.url.searchParams.get('from')).toBe('2026-11-30T00:00:00.000Z');
    expect(call.url.searchParams.get('to')).toBe('2027-01-04T00:00:00.000Z');
    // The list view's requests are not made while the calendar is shown.
    expect(mock.count(`GET ${BASE}/publish-jobs`)).toBe(0);

    expect(await screen.findByText('2 posts this month · Times in UTC')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /10, 1 post$|December 10, 1 post/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /24, 1 post$|December 24, 1 post/ })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /no posts$/ }).length).toBe(33);
  });

  it('lists a day’s posts and opens one', async () => {
    const user = userEvent.setup();
    renderCalendar([entry()]);
    await user.click(await screen.findByRole('button', { name: /1 post$/ }));
    const day = screen.getByRole('region', { name: /Posts on/ });
    expect(within(day).getByText('Winter sale starts now')).toBeInTheDocument();
    expect(within(day).getByText('09:30')).toBeInTheDocument();
    expect(within(day).getByText('Published')).toBeInTheDocument();
    expect(within(day).getByText('1 file')).toBeInTheDocument();

    await user.click(within(day).getByRole('button', { name: /Winter sale/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('says so on a day without posts', async () => {
    const user = userEvent.setup();
    renderCalendar([]);
    expect(await screen.findByText('0 posts this month · Times in UTC')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /no posts$/ })[5]);
    expect(screen.getByText('Nothing published or scheduled on this day.')).toBeInTheDocument();
  });

  it('moves to the next month and back to the list', async () => {
    const user = userEvent.setup();
    const { router, mock } = renderCalendar([]);
    await screen.findByRole('heading', { name: /December 2026/ });
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(await screen.findByRole('heading', { name: /January 2027/ })).toBeInTheDocument();
    expect(router.state.location.search).toContain('month=2027-01');
    await waitFor(() =>
      expect(
        mock.calls.some(
          (c) =>
            c.key === CALENDAR && c.url.searchParams.get('from') === '2026-12-28T00:00:00.000Z',
        ),
      ).toBe(true),
    );

    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(router.state.location.search).not.toContain('view=calendar');
  });

  it('offers to plan a post on today or a later day, not on past days', async () => {
    const user = userEvent.setup();
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    mockFetch({
      [`GET ${BASE}/publishing/status`]: () => jsonResponse(200, status()),
      [`GET ${BASE}/publish-jobs/summary`]: () => jsonResponse(200, summary()),
      [CALENDAR]: () => jsonResponse(200, { entries: [], truncated: false }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        {
          path: '/w/:slug/publishing',
          element: (
            <WorkspaceProvider workspace={workspace()}>
              <PublishingPage />
            </WorkspaceProvider>
          ),
        },
        { path: '/w/:slug/compose', element: <p>Composer</p> },
      ],
      { initialEntries: [`/w/acme/publishing?view=calendar&month=${month}`] },
    );
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    // Today is picked by default.
    const plan = await screen.findByRole('link', { name: 'Plan a post for this day' });
    expect(plan).toHaveAttribute('href', `/w/acme/compose?date=${today}`);
    // The first cell of the grid is always before today.
    await user.click(screen.getAllByRole('button', { name: /no posts$/ })[0]);
    expect(screen.queryByRole('link', { name: 'Plan a post for this day' })).toBeNull();
  });
});
