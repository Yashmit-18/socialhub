// Home screen tests: the SocialHub API is mocked with fetch; no Meta API is involved.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { post, postMetrics, postsPage } from '../../features/analytics/fixtures.js';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { renderApp } from '../../test/renderApp.jsx';

const NONE = { mode: 'SELECTED', socialAccountIds: [] };
const user = { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' };

const followers = (overrides = {}) => ({
  total: null,
  facebook: null,
  instagram: null,
  counted: 0,
  missing: 0,
  facebookMissing: 0,
  instagramMissing: 0,
  asOf: null,
  ...overrides,
});

const healthy = {
  connectionStatus: 'ACTIVE',
  connectionStatusReason: null,
  readiness: 'READY',
  attention: [],
  needsAttention: false,
};

const account = (overrides = {}) => ({
  id: 'a'.repeat(24),
  name: 'Acme Store',
  platform: 'FACEBOOK_PAGE',
  pictureUrl: null,
  followersCount: 1_284,
  health: healthy,
  ...overrides,
});

const expired = {
  connectionStatus: 'EXPIRED',
  connectionStatusReason: 'The login expired.',
  readiness: 'UNAVAILABLE',
  attention: [{ code: 'CONNECTION_EXPIRED', message: 'The login expired.' }],
  needsAttention: true,
};

function setup({
  role = 'OWNER',
  accounts = [account()],
  totals,
  counts = {},
  tasks = 0,
  posts = [post()],
  summary,
  accountList,
  postList,
  jobSummary,
  upcoming = [
    { id: 'u1', state: 'SCHEDULED', at: new Date(Date.now() + 86_400_000).toISOString() },
  ],
} = {}) {
  const fb = accounts.filter((a) => a.platform === 'FACEBOOK_PAGE').length;
  return mockFetch({
    'POST /auth/refresh': () => jsonResponse(200, { user, accessToken: 'access' }),
    'GET /workspaces': () =>
      jsonResponse(200, {
        items: [
          {
            id: 'w1',
            name: 'Acme Social',
            slug: 'acme',
            timezone: 'UTC',
            membership: { id: 'm1', role, permissions: [], accountAccess: NONE },
          },
        ],
      }),
    'GET /workspaces/w1/social-accounts':
      accountList ?? (() => jsonResponse(200, { items: accounts, total: accounts.length })),
    'GET /workspaces/w1/social-accounts/summary':
      summary ??
      (() =>
        jsonResponse(200, {
          accounts: totals ?? {
            total: accounts.length,
            facebookPages: fb,
            instagramAccounts: accounts.length - fb,
          },
          followers: followers(),
          connections: null,
          meta: { facebookConfigured: true, instagramConfigured: true },
        })),
    'GET /workspaces/w1/publish-jobs/summary':
      jobSummary ??
      (() =>
        jsonResponse(200, {
          counts,
          total: Object.values(counts).reduce((a, b) => a + b, 0),
        })),
    'GET /workspaces/w1/sharing-tasks': () =>
      jsonResponse(200, {
        items: [],
        total: tasks,
        page: 1,
        limit: 1,
        pages: 1,
        counts: { open: tasks, done: 0, skipped: 0, total: tasks },
      }),
    'GET /workspaces/w1/publish-jobs/calendar': () =>
      jsonResponse(200, { entries: upcoming, truncated: false }),
    'GET /workspaces/w1/analytics/posts': postList ?? (() => jsonResponse(200, postsPage(posts))),
  });
}

const quickActions = async () =>
  within(await screen.findByRole('navigation', { name: 'Quick actions' }));
const pagesSection = () => screen.getByRole('region', { name: 'Your Pages' });

beforeEach(() => {
  setAccessToken(null);
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe('Home: greeting and quick actions', () => {
  it('gives an owner the main button and every quick action', async () => {
    setup();
    renderApp('/w/acme');

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(', Ada');
    const actions = await quickActions();
    const links = actions.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/w/acme/compose',
      '/w/acme/publishing?tab=scheduled',
      '/w/acme/analytics',
      '/w/acme/groups',
      '/w/acme/accounts',
    ]);
    // The main button beside the greeting opens the composer too.
    const header = screen.getByRole('heading', { level: 1 }).parentElement.parentElement
      .parentElement;
    expect(within(header).getByRole('link', { name: /Create post/ })).toHaveAttribute(
      'href',
      '/w/acme/compose',
    );
  });

  it('shows a viewer only what they may do: no create, no connect', async () => {
    setup({ role: 'VIEWER' });
    renderApp('/w/acme');

    const actions = await quickActions();
    expect(actions.getAllByRole('link').map((l) => l.textContent)).toEqual([
      expect.stringContaining('Scheduled posts'),
      expect.stringContaining('Analytics'),
      expect.stringContaining('Group sharing'),
    ]);
    expect(screen.queryByRole('link', { name: /Create post/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Connect a Page/ })).toBeNull();
  });

  it('gives an editor Create post but not Connect a Page', async () => {
    setup({ role: 'EDITOR' });
    renderApp('/w/acme');

    const actions = await quickActions();
    expect(actions.getByRole('link', { name: /Create post/ })).toBeVisible();
    expect(actions.queryByRole('link', { name: /Connect a Page/ })).toBeNull();
  });

  it('says how many posts are scheduled', async () => {
    setup({ counts: { SCHEDULED: 3 } });
    renderApp('/w/acme');

    const actions = await quickActions();
    expect(await actions.findByText('3 posts waiting')).toBeVisible();
  });
});

describe('Home: your Pages', () => {
  it('links every Page card to its dashboard and never shows unknown followers as 0', async () => {
    setup({
      accounts: [
        account(),
        account({ id: 'b'.repeat(24), name: 'Acme Café', followersCount: null }),
      ],
    });
    renderApp('/w/acme');

    const cards = await screen.findAllByTestId('home-page-card');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute('href', `/w/acme/p/${'a'.repeat(24)}`);
    expect(cards[0]).toHaveTextContent('1,284 followers');
    expect(cards[1]).toHaveAttribute('href', `/w/acme/p/${'b'.repeat(24)}`);
    expect(cards[1]).toHaveTextContent('— followers');
    expect(cards[1]).not.toHaveTextContent('0 followers');
  });

  it('warns on a Page that needs reconnecting', async () => {
    setup({ accounts: [account({ health: expired })] });
    renderApp('/w/acme');

    const [card] = await screen.findAllByTestId('home-page-card');
    expect(within(card).getByText('Login expired')).toBeVisible();
  });

  it('offers to connect a Page when a manager has none', async () => {
    setup({ accounts: [] });
    renderApp('/w/acme');

    expect(await screen.findByText('No Pages yet')).toBeVisible();
    expect(within(pagesSection()).getByRole('link', { name: /Connect a Page/ })).toHaveAttribute(
      'href',
      '/w/acme/accounts',
    );
    // Nothing to add up, so no combined followers card.
    expect(screen.queryByTestId('followers-total')).toBeNull();
  });

  it('asks a viewer without Pages to contact an admin', async () => {
    setup({ role: 'VIEWER', accounts: [] });
    renderApp('/w/acme');

    expect(await screen.findByText(/Ask an admin to connect a Page/)).toBeVisible();
    expect(within(pagesSection()).queryByRole('link', { name: /Connect a Page/ })).toBeNull();
  });

  it('shows an error with a retry when the Pages cannot be loaded', async () => {
    setup({ accountList: () => apiError(500, 'INTERNAL', 'Accounts failed') });
    renderApp('/w/acme');

    expect(await screen.findByText('Couldn’t load your Pages')).toBeVisible();
    expect(within(pagesSection()).getByRole('button', { name: 'Try again' })).toBeVisible();
    // The other sections still load.
    expect(await screen.findByText('Winter collection drops Friday')).toBeVisible();
  });
});

describe('Home: combined followers', () => {
  it('shows the Facebook, Instagram and combined totals', async () => {
    setup({
      totals: { total: 11, facebookPages: 6, instagramAccounts: 5 },
      summary: () =>
        jsonResponse(200, {
          accounts: { total: 11, facebookPages: 6, instagramAccounts: 5 },
          followers: followers({
            total: 8_420,
            facebook: 5_210,
            instagram: 3_210,
            counted: 11,
            asOf: new Date().toISOString(),
          }),
          connections: null,
          meta: { facebookConfigured: true, instagramConfigured: true },
        }),
    });
    renderApp('/w/acme');

    expect(await screen.findByTestId('followers-total')).toHaveTextContent('8,420');
    const facebook = screen.getByTestId('followers-facebook');
    expect(within(facebook).getByText('5,210')).toBeVisible();
    expect(within(facebook).getByText('Across 6 Pages')).toBeVisible();
    const instagram = screen.getByTestId('followers-instagram');
    expect(within(instagram).getByText('3,210')).toBeVisible();
    expect(within(instagram).getByText('Across 5 accounts')).toBeVisible();
  });

  it('shows an error with a retry when the totals cannot be loaded', async () => {
    setup({ summary: () => apiError(500, 'INTERNAL', 'Summary failed') });
    renderApp('/w/acme');

    expect(await screen.findByText('Couldn’t load combined followers')).toBeVisible();
    expect(within(pagesSection()).getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});

describe('Home: recent posts', () => {
  const postsCard = () => screen.getByRole('region', { name: 'Recent posts' });

  it('lists the latest posts with their numbers, unknown ones as unavailable', async () => {
    const { calls } = setup({
      posts: [
        post({ metrics: postMetrics({ views: 120, likes: 14, comments: 3 }) }),
        post({
          id: 'q'.repeat(24),
          captionPreview: 'Test post',
          simulated: true,
          url: null,
          metricsSource: null,
          metrics: postMetrics(),
        }),
      ],
    });
    renderApp('/w/acme');

    expect(await screen.findByText('Winter collection drops Friday')).toBeVisible();
    const [first, second] = within(postsCard()).getAllByRole('listitem');
    expect(within(first).getByText('120')).toBeVisible();
    expect(within(first).getByText('14')).toBeVisible();
    expect(within(first).getByText('3')).toBeVisible();
    expect(within(second).getAllByText('Unavailable')).toHaveLength(3);
    expect(within(second).queryByText('0')).toBeNull();
    expect(within(second).getByText('Simulated')).toBeVisible();
    expect(within(postsCard()).getByRole('link', { name: /See all insights/ })).toHaveAttribute(
      'href',
      '/w/acme/analytics',
    );

    const request = calls.find((c) => c.key === 'GET /workspaces/w1/analytics/posts');
    expect(request.url.searchParams.get('sortBy')).toBe('publishedAt');
    expect(request.url.searchParams.get('limit')).toBe('5');
  });

  it('says so when nothing was published yet', async () => {
    setup({ posts: [] });
    renderApp('/w/acme');

    expect(await screen.findByText('No posts yet')).toBeVisible();
    expect(within(postsCard()).getByRole('link', { name: /Create post/ })).toHaveAttribute(
      'href',
      '/w/acme/compose',
    );
  });

  it('shows its own error with a retry that reads the posts again', async () => {
    let fail = true;
    const { count } = setup({
      postList: () =>
        fail ? apiError(500, 'INTERNAL', 'Posts failed') : jsonResponse(200, postsPage()),
    });
    renderApp('/w/acme');

    expect(await screen.findByText('Couldn’t load recent posts')).toBeVisible();
    // The Pages still show.
    expect(await screen.findAllByTestId('home-page-card')).toHaveLength(1);
    fail = false;
    await userEvent.click(within(postsCard()).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Winter collection drops Friday')).toBeVisible();
    expect(count('GET /workspaces/w1/analytics/posts')).toBe(2);
  });
});

describe('Home: needs attention', () => {
  const attention = () => screen.queryByRole('region', { name: 'Needs attention' });

  it('is not shown when nothing needs attention', async () => {
    setup();
    renderApp('/w/acme');

    expect(await screen.findAllByTestId('home-page-card')).toHaveLength(1);
    expect(await screen.findByText('Winter collection drops Friday')).toBeVisible();
    expect(attention()).toBeNull();
  });

  it('lists Pages to reconnect, failed posts and groups waiting', async () => {
    const mock = setup({
      accounts: [account({ health: expired }), account({ id: 'b'.repeat(24), name: 'Other' })],
      counts: { FAILED: 2, PUBLISHED: 4 },
      tasks: 3,
    });
    renderApp('/w/acme');

    expect(await screen.findByRole('region', { name: 'Needs attention' })).toBeVisible();
    const reconnect = await screen.findByTestId('attention-reconnect');
    expect(reconnect).toHaveTextContent('1 Page needs reconnecting');
    expect(reconnect).toHaveTextContent('Acme Store');
    expect(within(reconnect).getByRole('link', { name: /Reconnect/ })).toHaveAttribute(
      'href',
      '/w/acme/accounts',
    );
    const failed = await screen.findByTestId('attention-failed');
    expect(failed).toHaveTextContent('2 posts could not be published in the last 7 days');
    // Failures are counted only for the last week; the waiting count is for every post.
    const summaryCalls = mock.calls.filter(
      (c) => c.key === 'GET /workspaces/w1/publish-jobs/summary',
    );
    expect(summaryCalls.map((c) => c.url.searchParams.get('recentDays'))).toEqual(
      expect.arrayContaining([null, '7']),
    );
    expect(within(failed).getByRole('link', { name: /See why/ })).toHaveAttribute(
      'href',
      '/w/acme/publishing?tab=failed',
    );
    const groups = await screen.findByTestId('attention-groups');
    expect(groups).toHaveTextContent('3 groups are waiting for your post');
    expect(within(groups).getByRole('link', { name: /Share now/ })).toHaveAttribute(
      'href',
      '/w/acme/groups',
    );
  });

  it('suggests planning ahead when nothing is scheduled for the coming week', async () => {
    const mock = setup({ upcoming: [] });
    renderApp('/w/acme');

    const plan = await screen.findByTestId('attention-plan');
    expect(plan).toHaveTextContent('Nothing is scheduled for the next 7 days');
    expect(within(plan).getByRole('link', { name: /Plan posts/ })).toHaveAttribute(
      'href',
      '/w/acme/publishing?view=calendar',
    );
    const call = mock.calls.find((c) => c.key === 'GET /workspaces/w1/publish-jobs/calendar');
    const from = new Date(call.url.searchParams.get('from'));
    const to = new Date(call.url.searchParams.get('to'));
    expect((to - from) / 86_400_000).toBe(8);
  });

  it('does not suggest planning to a viewer, or without Pages', async () => {
    setup({ role: 'VIEWER', upcoming: [] });
    renderApp('/w/acme');
    await screen.findAllByTestId('home-page-card');
    expect(screen.queryByTestId('attention-plan')).toBeNull();
  });

  it('asks a viewer to contact an admin to reconnect', async () => {
    setup({ role: 'VIEWER', accounts: [account({ health: expired })] });
    renderApp('/w/acme');

    const reconnect = await screen.findByTestId('attention-reconnect');
    expect(reconnect).toHaveTextContent('Ask an admin to reconnect.');
    expect(within(reconnect).queryByRole('link')).toBeNull();
  });
});
