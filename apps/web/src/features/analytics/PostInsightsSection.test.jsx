// "Post insights" section of the Analytics screen. MOCKED FRONTEND TESTS: the SocialHub API is
// mocked with fetch; nothing here talks to a real server, to Redis or to Meta. The API side is
// tested in apps/api/test/analytics*.test.js.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import AnalyticsPage from './AnalyticsPage.jsx';
import {
  BASE,
  accounts,
  overview,
  post,
  postHistory,
  bestTimes,
  postInsights,
  postMetrics,
  postsPage,
  status,
  syncStatus,
  topPosts,
  trends,
  workspace,
} from './fixtures.js';
import { missingPermissionsText } from './labels.js';
import { historyPoints, historyRows, reportedMetrics } from './postData.js';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const SUMMARY = `GET ${BASE}/post-insights`;
const POSTS = `GET ${BASE}/posts`;
const P1 = 'p'.repeat(24);
const HISTORY = `GET ${BASE}/posts/${P1}/history`;

const live = status({
  mode: 'LIVE',
  source: 'META',
  canSync: true,
  reason: null,
  message: null,
  queue: { status: 'READY' },
});

function setup({ path = '/w/acme/analytics', routes = {}, analytics = status() } = {}) {
  const mock = mockFetch({
    [`GET ${BASE}/overview`]: () => jsonResponse(200, overview({ analytics })),
    [`GET ${BASE}/trends`]: () => jsonResponse(200, trends()),
    [`GET ${BASE}/accounts`]: () => jsonResponse(200, accounts()),
    [`GET ${BASE}/top-posts`]: () => jsonResponse(200, topPosts([])),
    [`GET ${BASE}/sync-status`]: () => jsonResponse(200, syncStatus(analytics)),
    [SUMMARY]: () => jsonResponse(200, postInsights()),
    [POSTS]: () => jsonResponse(200, postsPage()),
    [`GET ${BASE}/best-times`]: () => jsonResponse(200, bestTimes()),
    ...routes,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/w/:slug/analytics',
        element: (
          <WorkspaceProvider workspace={workspace()}>
            <AnalyticsPage />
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

const lastQuery = (mock, key) => mock.calls.filter((c) => c.key === key).at(-1)?.url.searchParams;
const section = () => screen.findByRole('region', { name: 'Post insights' });
/** The tile of one metric: the element that holds its label, figure and coverage. */
const tile = async (region, name) => {
  const group = await within(region).findByRole('group', { name: 'Metric' });
  return within(group).getByRole('button', { name }).parentElement;
};

beforeEach(() => {
  setAccessToken('test-token');
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe('totals', () => {
  it('comes after the audience section and before the accounts', async () => {
    setup();
    await section();
    const names = screen.getAllByRole('region').map((el) => el.getAttribute('aria-label'));
    expect(names.indexOf('Post insights')).toBe(names.indexOf('Audience and engagement') + 1);
    expect(names.indexOf('Best time to post')).toBe(names.indexOf('Post insights') + 1);
    expect(names.indexOf('Accounts')).toBe(names.indexOf('Best time to post') + 1);
  });

  it('shows the totals with how many posts reported each one', async () => {
    setup();
    const region = await section();
    const views = await tile(region, 'Views');
    expect(views).toHaveTextContent('120');
    expect(views).toHaveTextContent('2 of 3 posts reported this');
    expect(await tile(region, 'Comments')).toHaveTextContent('1 of 3 posts reported this');
    expect(within(region).getByText(/Posts published:/)).toHaveTextContent('Posts published: 3');
    expect(within(region).getByText('2 with numbers')).toBeInTheDocument();
    expect(within(region).getByText(/^Last read /)).toBeInTheDocument();
  });

  it('shows a total nobody reported as Unavailable, never 0', async () => {
    setup();
    const region = await section();
    const reach = await tile(region, 'Reach');
    expect(reach).toHaveTextContent('Unavailable');
    expect(reach).toHaveTextContent('No post reported this');
    expect(reach).not.toHaveTextContent(/\b0\b/);
  });

  it('draws the chosen total per day, with the days before the first reading as gaps', async () => {
    setup();
    const region = await section();
    expect(
      await within(region).findByRole('img', {
        name: 'Views on your posts: known for 2 of 3 days',
      }),
    ).toBeInTheDocument();
    await userEvent.click(within(await tile(region, 'Likes')).getByRole('button'));
    expect(
      within(region).getByRole('img', { name: 'Likes on your posts: known for 2 of 3 days' }),
    ).toBeInTheDocument();
    await userEvent.click(within(region).getByRole('button', { name: 'Show table' }));
    const table = within(region).getByRole('table', {
      name: 'Likes on your posts, total per day',
    });
    expect(within(table).getAllByText('Unavailable')).toHaveLength(1);
    expect(within(table).getByText('14')).toBeInTheDocument();
    // Reach was never reported: nothing to draw, and it says so.
    await userEvent.click(within(await tile(region, 'Reach')).getByRole('button'));
    expect(
      within(region).getByText(/Reach was not reported for any of these posts/),
    ).toBeInTheDocument();
  });

  it('says when growth will show while the numbers were read on one day only', async () => {
    const oneDay = postInsights();
    oneDay.series[1].metrics = { ...oneDay.series[1].metrics, views: null };
    setup({ routes: { [SUMMARY]: () => jsonResponse(200, oneDay) } });
    const region = await section();
    expect(
      await within(region).findByText(/Growth shows here once the numbers have been read on two/),
    ).toBeInTheDocument();
    expect(within(region).queryByRole('img', { name: /Views on your posts/ })).toBeNull();
    expect(within(region).queryByRole('button', { name: 'Show table' })).toBeNull();
  });
});

describe('missing permissions', () => {
  it('names the Facebook permissions that hide numbers, and what to do', async () => {
    setup({
      routes: {
        [SUMMARY]: () =>
          jsonResponse(
            200,
            postInsights({ missingPermissions: ['pages_read_user_content', 'read_insights'] }),
          ),
      },
    });
    const region = await section();
    const note = await within(region).findByRole('note');
    expect(note).toHaveTextContent('Facebook did not share every number.');
    expect(note).toHaveTextContent(
      'Likes and comments on photo and text posts need the Facebook permission pages_read_user_content.',
    );
    expect(note).toHaveTextContent(/Reach needs the Facebook permission read_insights/);
    expect(note).toHaveTextContent(/reconnect Facebook under Accounts to grant them/);
    expect(note).toHaveTextContent(/Until then these numbers show as unavailable\./);
  });

  it('says nothing when no permission is missing', async () => {
    setup();
    const region = await section();
    await tile(region, 'Views');
    expect(within(region).queryByRole('note')).toBeNull();
  });

  it('names a permission it has no sentence for as it is', () => {
    expect(missingPermissionsText(['pages_read_engagement'])).toBe(
      'Facebook also asks for: pages_read_engagement. Add the permission to the Meta app and reconnect Facebook under Accounts to grant it. Until then these numbers show as unavailable.',
    );
  });
});

describe('posts', () => {
  const video = post({
    mediaKind: 'VIDEO',
    metrics: postMetrics({ views: 45, likes: 3, comments: 0 }),
    change: {
      since: '2026-11-02',
      metrics: {
        views: 12,
        likes: -1,
        comments: 0,
        shares: null,
        reach: null,
        saves: null,
        engagement: null,
      },
    },
  });
  const unread = post({
    id: 'q'.repeat(24),
    captionPreview: 'Not read so far',
    url: 'javascript:alert(1)',
    metricsSource: null,
    metricsFetchedAt: null,
    metrics: postMetrics(),
  });

  it('lists each post with its numbers and how they changed', async () => {
    setup({ routes: { [POSTS]: () => jsonResponse(200, postsPage([video, unread])) } });
    const region = await section();
    const list = await within(region).findByRole('list', { name: 'Posts' });
    const [first, second] = within(list).getAllByRole('listitem');

    expect(first).toHaveTextContent('Winter collection drops Friday');
    expect(first).toHaveTextContent('Acme Store');
    expect(first).toHaveTextContent('Video');
    const cell = (name) => within(first).getByText(name).parentElement;
    // The day of the earlier reading, written as this machine writes days.
    const since = new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date('2026-11-02T00:00:00Z'));
    expect(cell('Views')).toHaveTextContent(`45+12 since ${since}`);
    // A fall is shown as a fall; no change is not shown as a figure of its own.
    expect(cell('Likes')).toHaveTextContent(`3−1 since ${since}`);
    expect(cell('Comments')).toHaveTextContent(`0±0 since ${since}`);
    // Not reported: a dash for the eye, "Unavailable" for a screen reader, no change, no 0.
    expect(cell('Shares')).toHaveTextContent('—Unavailable');
    expect(cell('Shares')).not.toHaveTextContent(/since/);
    expect(cell('Reach')).not.toHaveTextContent(/\d/);
    expect(within(first).getByRole('link', { name: /View post/ })).toHaveAttribute(
      'href',
      'https://www.facebook.com/123_456',
    );

    // A post nobody has read yet says so once, and offers neither a history nor an unsafe link.
    expect(within(second).getByText('Not read yet')).toBeInTheDocument();
    expect(within(second).queryByText('Unavailable')).toBeNull();
    expect(within(second).queryByRole('button', { name: /History/ })).toBeNull();
    expect(within(second).queryByRole('link')).toBeNull();
  });

  it('shows no change while a post has one reading only', async () => {
    setup();
    const region = await section();
    const list = await within(region).findByRole('list', { name: 'Posts' });
    expect(list).not.toHaveTextContent(/since/);
    expect(within(list).getByText('Likes').parentElement).toHaveTextContent('30');
  });

  it('asks for ten posts, newest first, then in the order chosen', async () => {
    const { mock, router } = setup();
    const region = await section();
    await within(region).findByRole('list', { name: 'Posts' });
    const first = lastQuery(mock, POSTS);
    expect(Object.fromEntries(first)).toMatchObject({
      page: '1',
      limit: '10',
      sortBy: 'publishedAt',
      sortOrder: 'desc',
      source: 'META',
    });
    await userEvent.selectOptions(within(region).getByRole('combobox', { name: 'Sort by' }), [
      'views',
    ]);
    await waitFor(() => expect(lastQuery(mock, POSTS).get('sortBy')).toBe('views'));
    expect(lastQuery(mock, POSTS).get('sortOrder')).toBe('desc');
    expect(router.state.location.search).toBe('');
  });

  it('pages through the posts, and starts again at page 1 for other filters or order', async () => {
    const { mock } = setup({
      routes: {
        [POSTS]: ({ url }) =>
          jsonResponse(
            200,
            postsPage([post()], {
              page: Number(url.searchParams.get('page')),
              total: 25,
              pages: 3,
            }),
          ),
      },
    });
    const region = await section();
    const nav = await within(region).findByRole('navigation', { name: 'Pagination' });
    expect(nav).toHaveTextContent('Showing 1–10 of 25 posts');
    await userEvent.click(within(nav).getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(lastQuery(mock, POSTS).get('page')).toBe('2'));
    expect(await within(region).findByText('Page 2 of 3')).toBeInTheDocument();

    await userEvent.selectOptions(within(region).getByRole('combobox', { name: 'Sort by' }), [
      'likes',
    ]);
    await waitFor(() => expect(lastQuery(mock, POSTS).get('sortBy')).toBe('likes'));
    expect(lastQuery(mock, POSTS).get('page')).toBe('1');

    await userEvent.click(
      within(await within(region).findByRole('navigation', { name: 'Pagination' })).getByRole(
        'button',
        { name: /Next/ },
      ),
    );
    await waitFor(() => expect(lastQuery(mock, POSTS).get('page')).toBe('2'));
    await userEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() => {
      const query = lastQuery(mock, POSTS);
      const days =
        (Date.parse(query.get('endDate')) - Date.parse(query.get('startDate'))) / 86_400_000 + 1;
      expect(days).toBe(7);
      expect(query.get('page')).toBe('1');
    });
  });
});

describe('history of one post', () => {
  it('loads the readings of that post and draws the metrics that have numbers', async () => {
    const { mock } = setup({ routes: { [HISTORY]: () => jsonResponse(200, postHistory()) } });
    const region = await section();
    const list = await within(region).findByRole('list', { name: 'Posts' });
    await userEvent.click(within(list).getByRole('button', { name: /History/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Winter collection drops Friday' });
    expect(dialog).toHaveTextContent('Acme Store · Facebook Page · published');
    // 2 and 4 November were read; 3 November is a gap, not a 0.
    expect(
      await within(dialog).findByRole('img', { name: 'Views: 2 of 3 days read' }),
    ).toBeInTheDocument();
    expect(Object.fromEntries(lastQuery(mock, HISTORY))).toEqual({ source: 'META' });
    expect(within(dialog).getByText(/2 readings saved/)).toBeInTheDocument();

    // Only the metrics with a number are offered.
    const metrics = within(dialog).getByRole('group', { name: 'Metric' });
    expect(within(metrics).getAllByRole('button')).toHaveLength(2);
    await userEvent.click(within(metrics).getByRole('button', { name: 'Likes' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Show table' }));
    const table = within(dialog).getByRole('table', { name: 'Likes on each day read' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('First reading');
    expect(rows[2]).toHaveTextContent('−1');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when no reading has been saved', async () => {
    setup({ routes: { [HISTORY]: () => jsonResponse(200, postHistory({ series: [] })) } });
    const region = await section();
    const list = await within(region).findByRole('list', { name: 'Posts' });
    await userEvent.click(within(list).getByRole('button', { name: /History/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('No readings yet')).toBeInTheDocument();
    expect(within(dialog).queryByRole('img')).toBeNull();
  });

  it('shows an error with a retry of its own', async () => {
    let fail = true;
    setup({
      routes: {
        [HISTORY]: () =>
          fail
            ? apiError(404, 'NOT_FOUND', 'This post was not found')
            : jsonResponse(200, postHistory()),
      },
    });
    const region = await section();
    const list = await within(region).findByRole('list', { name: 'Posts' });
    await userEvent.click(within(list).getByRole('button', { name: /History/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('This post was not found')).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(dialog).getByRole('button', { name: /try again/i }));
    expect(await within(dialog).findByRole('img', { name: /Views: 2 of 3/ })).toBeInTheDocument();
  });

  it('shapes readings without inventing any', () => {
    const { series } = postHistory();
    expect(historyPoints(series, 'views')).toEqual([
      { day: '2026-11-02', value: 40 },
      { day: '2026-11-03', value: null },
      { day: '2026-11-04', value: 65 },
    ]);
    expect(historyRows(series, 'likes').map((row) => row.change)).toEqual([null, -1]);
    expect(historyRows(series, 'reach')).toEqual([]);
    expect(reportedMetrics(series, ['views', 'likes', 'reach'])).toEqual(['views', 'likes']);
    expect(historyPoints([], 'views')).toEqual([]);
  });
});

describe('nothing to show', () => {
  const none = postInsights({
    posts: { published: 3, withInsights: 0 },
    totals: Object.fromEntries(
      Object.keys(postInsights().totals).map((key) => [key, { value: null, postsReporting: 0 }]),
    ),
    lastFetchedAt: null,
    series: postInsights().series.map((point) => ({
      ...point,
      postsReporting: 0,
      metrics: Object.fromEntries(Object.keys(point.metrics).map((key) => [key, null])),
    })),
  });
  const unreadPost = post({
    metricsSource: null,
    metricsFetchedAt: null,
    metrics: postMetrics(),
  });

  it('says when no post was published in the range, without a list', async () => {
    const { mock } = setup({
      routes: {
        [SUMMARY]: () =>
          jsonResponse(200, { ...none, posts: { published: 0, withInsights: 0 }, series: [] }),
        [POSTS]: () => jsonResponse(200, postsPage([])),
      },
    });
    const region = await section();
    expect(await within(region).findByText('No posts published in this range')).toBeInTheDocument();
    expect(within(region).queryByRole('list', { name: 'Posts' })).toBeNull();
    expect(within(region).queryByRole('combobox', { name: 'Sort by' })).toBeNull();
    expect(mock.count(SUMMARY)).toBe(1);
  });

  it('explains that this server does not read post numbers yet, and still lists the posts', async () => {
    setup({
      routes: {
        [SUMMARY]: () => jsonResponse(200, none),
        [POSTS]: () => jsonResponse(200, postsPage([unreadPost])),
      },
    });
    const region = await section();
    expect(
      await within(region).findByText(
        'Reading post numbers from Meta is not switched on for this server yet.',
      ),
    ).toBeInTheDocument();
    expect(within(region).queryByRole('group', { name: 'Metric' })).toBeNull();
    expect(await within(region).findByText('Not read yet')).toBeInTheDocument();
    expect(within(region).getByText(/Posts published:/)).toHaveTextContent('Posts published: 3');
    expect(within(region).queryByText(/Last read/)).toBeNull();
  });

  it('points to a sync when the server can read the numbers but has not yet', async () => {
    setup({
      analytics: live,
      routes: {
        [SUMMARY]: () => jsonResponse(200, none),
        [POSTS]: () => jsonResponse(200, postsPage([unreadPost])),
      },
    });
    const region = await section();
    expect(
      await within(region).findByText('Sync insights to read the numbers for these posts.'),
    ).toBeInTheDocument();
  });

  it('keeps the page and the list when only the totals fail, with a retry of their own', async () => {
    let fail = true;
    setup({
      routes: {
        [SUMMARY]: () =>
          fail
            ? apiError(500, 'INTERNAL_ERROR', 'Post insights are temporarily unavailable')
            : jsonResponse(200, postInsights()),
      },
    });
    const region = await section();
    expect(
      await within(region).findByText('Post insights are temporarily unavailable'),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Publishing performance' })).toBeInTheDocument();
    expect(await within(region).findByRole('list', { name: 'Posts' })).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(region).getByRole('button', { name: /try again/i }));
    expect(await tile(region, 'Views')).toHaveTextContent('120');
  });

  it('keeps the totals when only the list fails', async () => {
    setup({
      routes: {
        [POSTS]: () => apiError(500, 'INTERNAL_ERROR', 'The list is temporarily unavailable'),
      },
    });
    const region = await section();
    expect(
      await within(region).findByText('The list is temporarily unavailable'),
    ).toBeInTheDocument();
    expect(await tile(region, 'Views')).toHaveTextContent('120');
    expect(within(region).queryByRole('navigation', { name: 'Pagination' })).toBeNull();
  });
});

describe('demo data', () => {
  it('labels the section and each post as demo, and hides Facebook permission notes', async () => {
    const demoPost = post({ simulated: true, url: null, metricsSource: 'SIMULATED' });
    const { mock } = setup({
      path: '/w/acme/analytics?source=SIMULATED',
      routes: {
        [SUMMARY]: () =>
          jsonResponse(
            200,
            postInsights({
              source: 'SIMULATED',
              simulated: true,
              missingPermissions: ['read_insights'],
            }),
          ),
        [POSTS]: () =>
          jsonResponse(200, postsPage([demoPost], { source: 'SIMULATED', simulated: true })),
      },
    });
    const region = await section();
    expect(await within(region).findByText('DEMO')).toBeInTheDocument();
    expect(within(region).getByText(/with demo numbers made up for testing/)).toBeInTheDocument();
    expect(within(region).getByText('2 with numbers (demo)')).toBeInTheDocument();
    expect(within(region).queryByRole('note')).toBeNull();
    const list = await within(region).findByRole('list', { name: 'Posts' });
    expect(within(list).getByText('Demo metrics')).toBeInTheDocument();
    expect(within(list).getByText('Simulated')).toBeInTheDocument();
    expect(within(list).queryByRole('link')).toBeNull();
    expect(lastQuery(mock, SUMMARY).get('source')).toBe('SIMULATED');
    expect(lastQuery(mock, POSTS).get('source')).toBe('SIMULATED');
  });
});
