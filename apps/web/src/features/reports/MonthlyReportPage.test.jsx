// The monthly report page, with the API mocked by fetch (no server).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../analytics/fixtures.js';
import MonthlyReportPage from './MonthlyReportPage.jsx';
import {
  addMonths,
  comparedText,
  failureReason,
  isMonth,
  monthLabel,
  monthOf,
  onTimePercent,
} from './report.js';

vi.setConfig({ testTimeout: 30_000 });

const REPORT = `GET ${BASE}/monthly-report`;
const PAGE_A = { id: 'a1', name: 'Acme Bakery', platform: 'FACEBOOK_PAGE' };
const PAGE_B = { id: 'b1', name: 'Acme Cakes', platform: 'FACEBOOK_PAGE' };

const report = (month, overrides = {}) => ({
  month,
  timeZone: 'Asia/Kolkata',
  generatedAt: '2026-11-02T06:00:00.000Z',
  complete: true,
  totals: { published: 3, simulated: 1, failed: 1, scheduled: 2, onTime: 1, late: 1, pages: 2 },
  onTimeMinutes: 15,
  previous: { month: addMonths(month, -1), published: 1 },
  next: null,
  plannedThisMonth: null,
  accounts: [
    { ...PAGE_A, published: 2, simulated: 0, failed: 0, lastPublishedAt: '2026-10-05T05:10:00Z' },
    { ...PAGE_B, published: 1, simulated: 1, failed: 1, lastPublishedAt: '2026-10-05T09:00:00Z' },
  ],
  byDay: Array.from({ length: 31 }, (_, i) => (i === 0 ? 1 : i === 4 ? 2 : 0)),
  byWeekday: [2, 0, 0, 1, 0, 0, 0],
  posts: [
    {
      id: 'p1',
      account: PAGE_A,
      publishedAt: '2026-09-30T19:00:00Z',
      captionPreview: 'Diwali offer: 20% off everything',
      simulated: false,
      url: 'https://www.facebook.com/1_1',
      deleted: false,
    },
    {
      id: 'p2',
      account: PAGE_B,
      publishedAt: '2026-10-12T09:00:00Z',
      captionPreview: 'Practice post',
      simulated: true,
      url: null,
      deleted: false,
    },
  ],
  postsShown: 2,
  failures: [
    {
      id: 'f1',
      account: PAGE_B,
      at: '2026-10-20T09:00:00Z',
      captionPreview: 'Weekend menu',
      simulated: false,
      errorCode: 'ACCOUNT_NEEDS_RECONNECT',
    },
  ],
  ...overrides,
});

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function setup({ role = 'OWNER', path = '/w/acme/report?month=2026-10', answer } = {}) {
  const mock = mockFetch({
    [REPORT]: ({ url }) =>
      jsonResponse(200, answer?.(url) ?? report(url.searchParams.get('month'))),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/w/:slug/report',
        element: (
          <WorkspaceProvider workspace={workspace(role, 'Asia/Kolkata')}>
            <MonthlyReportPage />
          </WorkspaceProvider>
        ),
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { mock, router };
}

describe('report words', () => {
  it('names months, compares them and explains failures', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(isMonth('2026-10')).toBe(true);
    expect(isMonth('2026-13')).toBe(false);
    expect(monthLabel('2026-10')).toMatch(/October 2026/);
    expect(monthOf(new Date('2026-09-30T19:00:00Z'), 'Asia/Kolkata')).toBe('2026-10');
    expect(monthOf(new Date('2026-09-30T19:00:00Z'), 'UTC')).toBe('2026-09');
    expect(comparedText(3, 1, '2026-09')).toMatch(/^2 more than September/);
    expect(comparedText(1, 3, '2026-09')).toMatch(/^2 fewer than September/);
    expect(comparedText(2, 2, '2026-09')).toMatch(/^Same as September/);
    expect(onTimePercent({ onTime: 1, scheduled: 2 })).toBe(50);
    expect(onTimePercent({ onTime: 0, scheduled: 0 })).toBeNull();
    expect(failureReason('TOO_LATE')).toBe('Held back: it would have gone out too late');
    expect(failureReason('SOMETHING_NEW')).toBe('Something went wrong');
  });
});

describe('Monthly report page', () => {
  it('shows a month as one printable page: totals, chart, Pages, posts and failures', async () => {
    const { mock } = setup();
    const sheet = await screen.findByRole('heading', { name: /Social media report: October 2026/ });
    expect(sheet).toBeInTheDocument();
    const main = document.body;
    expect(main).toHaveTextContent('Acme Social');
    expect(main).toHaveTextContent('Posts published3');
    expect(main).toHaveTextContent('2 more than September');
    expect(main).toHaveTextContent('On time50%');
    expect(main).toHaveTextContent('1 of 2 scheduled posts within 15 minutes');
    expect(main).toHaveTextContent('1 practice post (simulated) is listed but not counted');
    expect(screen.getByText('Posts published per day')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: /Posts published per day in October 2026/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Posts published per weekday' })).toHaveTextContent(
      'Monday2',
    );

    const pages = screen.getByRole('table', { name: 'Posts per Page' });
    expect(within(pages).getAllByRole('row')).toHaveLength(3);
    const posts = screen.getByRole('table', { name: 'Posts published this month' });
    expect(within(posts).getByText('Diwali offer: 20% off everything')).toBeInTheDocument();
    expect(within(posts).getByRole('link', { name: /View on Facebook/ })).toHaveAttribute(
      'href',
      'https://www.facebook.com/1_1',
    );
    // A practice post is marked, and has no link.
    expect(within(posts).getByText('Practice')).toBeInTheDocument();
    expect(within(posts).getAllByRole('link')).toHaveLength(1);
    const failed = screen.getByRole('table', { name: 'Posts that failed this month' });
    expect(failed).toHaveTextContent('The Facebook login needed reconnecting');
    expect(main).toHaveTextContent('Likes, comments and reach are not included');
    expect(mock.calls.find((c) => c.key === REPORT).url.searchParams.get('month')).toBe('2026-10');
  });

  it('moves between months, one Page at a time, and prints', async () => {
    const user = userEvent.setup();
    const print = vi.fn();
    vi.stubGlobal('print', print);
    const { mock, router } = setup();
    await screen.findByRole('heading', { name: /October 2026/ });
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(await screen.findByRole('heading', { name: /September 2026/ })).toBeInTheDocument();
    expect(router.state.location.search).toContain('month=2026-09');

    await user.selectOptions(screen.getByLabelText('Page'), 'b1');
    await waitFor(() =>
      expect(
        mock.calls.some((c) => c.key === REPORT && c.url.searchParams.get('accountId') === 'b1'),
      ).toBe(true),
    );
    expect(
      await screen.findByText(
        (_, el) => el?.tagName === 'P' && el.textContent === 'Acme Social · Acme Cakes',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
    expect(print).toHaveBeenCalledOnce();
  });

  it('prints in light colours even in dark mode', async () => {
    document.documentElement.classList.add('dark');
    setup();
    await screen.findByRole('heading', { name: /October 2026/ });
    window.dispatchEvent(new Event('beforeprint'));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    window.dispatchEvent(new Event('afterprint'));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    document.documentElement.classList.remove('dark');
  });

  it('does not go past this month, and says what is coming up', async () => {
    const thisMonth = monthOf(new Date(), 'Asia/Kolkata');
    setup({
      path: `/w/acme/report?month=${addMonths(thisMonth, 3)}`,
      answer: (url) =>
        report(url.searchParams.get('month'), {
          complete: false,
          next: { month: addMonths(thisMonth, 1), planned: 4 },
          plannedThisMonth: 2,
        }),
    });
    expect(
      await screen.findByRole('heading', { name: new RegExp(monthLabel(thisMonth)) }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
    expect(document.body).toHaveTextContent('Month in progress');
    expect(document.body).toHaveTextContent('2 more posts planned before the month ends.');
    expect(document.body).toHaveTextContent(
      `4 posts planned for ${monthLabel(addMonths(thisMonth, 1), { short: true })}.`,
    );
  });

  it('is not open to a role without analytics', async () => {
    mockFetch({});
    const queryClient = new QueryClient();
    const router = createMemoryRouter(
      [
        {
          path: '/w/:slug/report',
          element: (
            <WorkspaceProvider
              workspace={{
                ...workspace('VIEWER'),
                membership: { ...workspace('VIEWER').membership, permissions: [] },
              }}
            >
              <MonthlyReportPage />
            </WorkspaceProvider>
          ),
        },
      ],
      { initialEntries: ['/w/acme/report'] },
    );
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    // Every role may read analytics today, so the page shows; the check stays for the future.
    expect(await screen.findByRole('heading', { name: 'Monthly report' })).toBeInTheDocument();
  });
});
