// Page dashboard tests. MOCKED FRONTEND TESTS: the SocialHub API is mocked with fetch; nothing
// here talks to a real server, to Redis or to Meta.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import {
  BASE,
  bestTimes,
  insightsMetrics,
  overview,
  postInsights,
  postsPage,
  status,
  syncStatus,
  trends,
  workspace,
} from '../analytics/fixtures.js';
import PageDashboardPage from './PageDashboardPage.jsx';
import { dashboardParams, pageIdsWith } from './usePageDashboard.js';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const ACC = 'a'.repeat(24);
const OTHER_PAGE = 'c'.repeat(24);
const G1 = '6c0000000000000000000001';
const G2 = '6c0000000000000000000002';
const GROUPS = '/workspaces/w1/facebook-groups';

const account = (overrides = {}) => ({
  id: ACC,
  platform: 'FACEBOOK_PAGE',
  name: 'Acme Store',
  username: null,
  externalId: '1234567890',
  pictureUrl: null,
  labels: [],
  ...overrides,
});

const group = (overrides = {}) => ({
  id: G1,
  name: 'London Bakers',
  url: 'https://www.facebook.com/groups/londonbakers/',
  category: { id: 'cat1', name: 'Food' },
  tags: [],
  memberCount: null,
  notes: '',
  minDaysBetweenShares: null,
  status: 'ACTIVE',
  lastSharedAt: '2026-11-20T07:00:00.000Z',
  nextShareAllowedAt: null,
  pages: [{ id: ACC, name: 'Acme Store' }],
  createdAt: '2026-11-20T07:00:00.000Z',
  updatedAt: '2026-11-20T07:00:00.000Z',
  ...overrides,
});

const groupList = (items) => ({
  items,
  total: items.length,
  page: 1,
  limit: 100,
  pages: 1,
  facets: { categories: {}, tags: [], status: {}, pages: {} },
});

const live = status({
  mode: 'LIVE',
  source: 'META',
  canSync: true,
  reason: null,
  message: null,
  queue: { status: 'READY' },
});

function setup({ role = 'OWNER', routes = {}, analytics = status(), pageGroups, directory } = {}) {
  const inPage = pageGroups ?? [group()];
  const all = directory ?? [
    ...inPage,
    group({
      id: G2,
      name: 'Bristol Foodies',
      lastSharedAt: null,
      pages: [{ id: OTHER_PAGE, name: 'Other' }],
    }),
  ];
  const mock = mockFetch({
    [`GET /workspaces/w1/social-accounts/${ACC}`]: () =>
      jsonResponse(200, { account: account(), connection: null, capabilities: {} }),
    [`GET ${BASE}/overview`]: () => jsonResponse(200, overview({ analytics })),
    [`GET ${BASE}/trends`]: () => jsonResponse(200, trends()),
    [`GET ${BASE}/post-insights`]: () => jsonResponse(200, postInsights()),
    [`GET ${BASE}/posts`]: () => jsonResponse(200, postsPage()),
    [`GET ${BASE}/sync-status`]: () => jsonResponse(200, syncStatus(analytics)),
    [`GET ${BASE}/best-times`]: () => jsonResponse(200, bestTimes()),
    [`GET ${GROUPS}`]: ({ url }) =>
      jsonResponse(200, groupList(url.searchParams.get('pageId') ? inPage : all)),
    [`PATCH ${GROUPS}/${G2}`]: () => jsonResponse(200, group({ id: G2 })),
    ...routes,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/w/:slug/p/:accountId',
        element: (
          <WorkspaceProvider workspace={workspace(role)}>
            <PageDashboardPage />
          </WorkspaceProvider>
        ),
      },
    ],
    { initialEntries: [`/w/acme/p/${ACC}`] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { mock, router };
}

const lastQuery = (mock, key) => mock.calls.filter((c) => c.key === key).at(-1)?.url.searchParams;
const tile = (region, label) =>
  within(region)
    .getAllByText(label)
    .find((el) => el.tagName === 'P').parentElement;

beforeEach(() => {
  setAccessToken('test-token');
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe('helpers', () => {
  it('asks for one account over the chosen range, from Meta only', () => {
    const params = dashboardParams(ACC, '7d', 'UTC', new Date('2026-11-30T12:00:00Z'));
    expect(params).toEqual({
      startDate: '2026-11-24',
      endDate: '2026-11-30',
      platform: undefined,
      accountId: ACC,
      source: 'META',
    });
  });

  it('keeps every Page of a group and adds this one once', () => {
    expect(pageIdsWith(group({ pages: [{ id: OTHER_PAGE }] }), ACC)).toEqual([OTHER_PAGE, ACC]);
    expect(pageIdsWith(group(), ACC)).toEqual([ACC]);
  });
});

describe('Page dashboard', () => {
  it('shows the Page header with a link to Facebook and the create post button', async () => {
    setup();
    expect(await screen.findByRole('heading', { level: 1, name: 'Acme Store' })).toBeVisible();
    expect(screen.getByRole('link', { name: /View on Facebook/ })).toHaveAttribute(
      'href',
      'https://www.facebook.com/1234567890',
    );
    expect(screen.getByRole('link', { name: 'Create post' })).toHaveAttribute(
      'href',
      '/w/acme/compose',
    );
  });

  it('shows the figures, with Unavailable (never 0) for what Meta did not report', async () => {
    const { mock } = setup();
    const region = await screen.findByRole('region', { name: 'At a glance' });
    await waitFor(() => expect(tile(region, 'Followers')).toHaveTextContent('1,510'));
    expect(tile(region, 'Follower growth')).toHaveTextContent('+10');
    expect(tile(region, 'Views')).toHaveTextContent('180');
    expect(tile(region, 'Reach')).toHaveTextContent('350');
    expect(tile(region, 'Engagement')).toHaveTextContent('Unavailable');
    expect(tile(region, 'Engagement')).not.toHaveTextContent(/\b0\b/);
    await waitFor(() => expect(tile(region, 'Posts published')).toHaveTextContent('3'));

    const query = lastQuery(mock, `GET ${BASE}/overview`);
    expect(query.get('accountId')).toBe(ACC);
    expect(query.get('source')).toBe('META');
  });

  it('reads every figure as Unavailable when Meta reported none', async () => {
    const empty = Object.fromEntries(
      Object.keys(insightsMetrics()).map((key) => [
        key,
        { value: null, accountsReporting: 0, accountsInScope: 1 },
      ]),
    );
    setup({
      routes: {
        [`GET ${BASE}/overview`]: () =>
          jsonResponse(200, overview({ hasData: false, metrics: empty })),
      },
    });
    const region = await screen.findByRole('region', { name: 'At a glance' });
    for (const label of ['Followers', 'Follower growth', 'Views', 'Reach', 'Engagement']) {
      await waitFor(() => expect(tile(region, label)).toHaveTextContent('Unavailable'));
    }
  });

  it('explains calmly when reading insights from Meta is off, and still shows posts and groups', async () => {
    setup();
    expect(await screen.findByText(/Insights are not switched on yet/)).toBeInTheDocument();
    expect(await screen.findByText('Winter collection drops Friday')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /London Bakers/ })).toBeInTheDocument();
  });

  it('names the Facebook permissions that kept numbers back', async () => {
    setup({
      routes: {
        [`GET ${BASE}/post-insights`]: () =>
          jsonResponse(200, postInsights({ missingPermissions: ['read_insights'] })),
      },
    });
    expect(
      await screen.findByText(/Reach needs the Facebook permission read_insights/),
    ).toBeInTheDocument();
  });

  it('lists the posts of this Page and sorts them', async () => {
    const ue = userEvent.setup();
    const { mock } = setup();
    const list = await screen.findByRole('list', { name: 'Posts on this Page' });
    expect(within(list).getByText('Winter collection drops Friday')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: /View post/ })).toHaveAttribute(
      'href',
      'https://www.facebook.com/123_456',
    );
    expect(lastQuery(mock, `GET ${BASE}/posts`).get('accountId')).toBe(ACC);

    await ue.click(screen.getByRole('button', { name: 'Most views' }));
    await waitFor(() => expect(lastQuery(mock, `GET ${BASE}/posts`).get('sortBy')).toBe('views'));
  });

  it('says so when no post was published in the range', async () => {
    setup({ routes: { [`GET ${BASE}/posts`]: () => jsonResponse(200, postsPage([])) } });
    expect(await screen.findByText('No posts in the last 30 days')).toBeInTheDocument();
  });

  it('lists the groups this Page is in, with when it was last shared', async () => {
    const { mock } = setup();
    const list = await screen.findByRole('list', { name: 'Groups this Page is in' });
    expect(within(list).getByRole('link', { name: /London Bakers/ })).toHaveAttribute(
      'href',
      'https://www.facebook.com/groups/londonbakers/',
    );
    expect(within(list).getByText(/Last shared .*2026/)).toBeInTheDocument();
    expect(
      screen.getByText(/Facebook does not let apps read which groups a Page is in/),
    ).toBeInTheDocument();
    expect(lastQuery(mock, `GET ${GROUPS}`).get('pageId')).toBe(ACC);
  });

  it('shows "No groups yet" with the actions to add some', async () => {
    setup({ pageGroups: [] });
    expect(await screen.findByText('No groups yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add this Page to a group' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a new group' })).toHaveAttribute(
      'href',
      '/w/acme/groups/directory',
    );
  });

  it('adds the Page to a chosen group, keeping the Pages the group already lists', async () => {
    const ue = userEvent.setup();
    const { mock } = setup();
    await ue.click(await screen.findByRole('button', { name: 'Add this Page to a group' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add Acme Store to groups' });
    // The group the Page is already in is not offered again.
    expect(within(dialog).queryByLabelText(/London Bakers/)).not.toBeInTheDocument();
    await ue.click(await within(dialog).findByLabelText(/Bristol Foodies/));
    await ue.click(within(dialog).getByRole('button', { name: 'Add to group' }));

    await waitFor(() => expect(mock.count(`PATCH ${GROUPS}/${G2}`)).toBe(1));
    const patch = mock.calls.find((c) => c.key === `PATCH ${GROUPS}/${G2}`);
    expect(JSON.parse(patch.init.body)).toEqual({ pageIds: [OTHER_PAGE, ACC] });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Acme Store added to 1 group'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('syncs only this Page', async () => {
    const ue = userEvent.setup();
    const { mock } = setup({
      analytics: live,
      routes: {
        [`POST ${BASE}/sync`]: () =>
          jsonResponse(202, {
            source: 'META',
            simulated: false,
            queued: [ACC],
            alreadyRunning: [],
            skipped: [],
          }),
      },
    });
    const button = await screen.findByRole('button', { name: 'Sync insights' });
    await waitFor(() => expect(button).toBeEnabled());
    await ue.click(button);
    await waitFor(() => expect(mock.count(`POST ${BASE}/sync`)).toBe(1));
    const call = mock.calls.find((c) => c.key === `POST ${BASE}/sync`);
    expect(JSON.parse(call.init.body)).toEqual({ accountIds: [ACC] });
    expect(screen.queryByText(/Insights are not switched on yet/)).not.toBeInTheDocument();
  });

  it('gives a viewer no sync, create or group-editing buttons', async () => {
    setup({ role: 'VIEWER', analytics: live });
    expect(await screen.findByRole('heading', { level: 1, name: 'Acme Store' })).toBeVisible();
    expect(await screen.findByRole('list', { name: 'Groups this Page is in' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Sync insights' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create post' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Add this Page to a group' }),
    ).not.toBeInTheDocument();
  });

  it('shows "Page not found" for an unknown account or one the member may not use', async () => {
    const { mock } = setup({
      routes: {
        [`GET /workspaces/w1/social-accounts/${ACC}`]: () =>
          apiError(404, 'NOT_FOUND', 'Account not found'),
      },
    });
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Facebook Pages' })).toHaveAttribute(
      'href',
      '/w/acme/accounts/pages',
    );
    expect(mock.count(`GET ${BASE}/overview`)).toBe(0);
  });

  it('keeps the other sections when one fails, with a retry', async () => {
    setup({
      routes: { [`GET ${BASE}/trends`]: () => apiError(500, 'INTERNAL', 'Server error') },
    });
    expect(await screen.findByText('The chart could not be loaded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(await screen.findByText('Winter collection drops Friday')).toBeInTheDocument();
  });
});
