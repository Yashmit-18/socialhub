// Setup checklist page and the Overview reminder, with the API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../ai/fixtures.js';
import SetupChecklistPage from './SetupChecklistPage.jsx';
import { SetupReminder } from './SetupReminder.jsx';

const body = (overrides = {}) => ({
  checks: [
    {
      id: 'brand',
      status: 'OK',
      title: 'Brand kit is set',
      detail: 'AI follows your brand.',
      action: null,
    },
    {
      id: 'scheduling',
      status: 'ERROR',
      title: 'Scheduling does not work yet',
      detail: 'Set REDIS_URL.',
      action: null,
    },
    {
      id: 'schedule',
      status: 'WARNING',
      title: 'Set your posting times',
      detail: 'Plan my week needs them.',
      action: { label: 'Set posting times', to: '/w/acme/schedule' },
    },
  ],
  counts: { OK: 1, WARNING: 1, ERROR: 1, INFO: 0 },
  operator: null,
  ...overrides,
});

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function renderWith(ui, { role = 'OWNER', answer = body() } = {}) {
  const mock = mockFetch({ [`GET ${BASE}/setup`]: () => jsonResponse(200, answer) });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <WorkspaceProvider workspace={workspace(role)}>{ui}</WorkspaceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return mock;
}

describe('Setup checklist page', () => {
  it('lists problems first, with what to do', async () => {
    renderWith(<SetupChecklistPage />);
    const list = await screen.findByRole('list', { name: 'Checks' });
    const titles = within(list)
      .getAllByRole('listitem')
      .map((li) => li.querySelector('p').textContent);
    expect(titles).toEqual([
      'Needs fixing: Scheduling does not work yet',
      'Check this: Set your posting times',
      'Done: Brand kit is set',
    ]);
    expect(screen.getByText('2 things need your attention')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Set posting times/ })).toHaveAttribute(
      'href',
      '/w/acme/schedule',
    );
    expect(screen.queryByText(/admin console/)).toBeNull();
  });

  it('says when everything is set up, and points operators to the System page', async () => {
    renderWith(<SetupChecklistPage />, {
      answer: body({
        checks: [
          { id: 'brand', status: 'OK', title: 'Brand kit is set', detail: 'x', action: null },
        ],
        counts: { OK: 1, WARNING: 0, ERROR: 0, INFO: 0 },
        operator: { to: '/admin/system' },
      }),
    });
    expect(await screen.findByText('Everything important is set up')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /System page/ })).toHaveAttribute(
      'href',
      '/admin/system',
    );
  });

  it('is only for owners and admins', () => {
    const mock = renderWith(<SetupChecklistPage />, { role: 'EDITOR' });
    expect(screen.getByText('For owners and admins')).toBeInTheDocument();
    expect(mock.count(`GET ${BASE}/setup`)).toBe(0);
  });
});

describe('Overview reminder', () => {
  it('shows while something needs fixing, and not otherwise', async () => {
    renderWith(<SetupReminder />);
    expect(await screen.findByRole('link', { name: /1 thing stops SocialHub/ })).toHaveAttribute(
      'href',
      '/w/acme/setup',
    );
  });

  it('stays hidden when nothing is broken', async () => {
    const mock = renderWith(<SetupReminder />, {
      answer: body({ counts: { OK: 3, WARNING: 1, ERROR: 0, INFO: 0 } }),
    });
    await vi.waitFor(() => expect(mock.count(`GET ${BASE}/setup`)).toBe(1));
    expect(screen.queryByRole('link')).toBeNull();
  });
});
