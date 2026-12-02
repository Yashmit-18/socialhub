// "Best time to post": the section on its own, with GET /analytics/best-times mocked.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BestTimesSection } from './BestTimesSection.jsx';
import { BASE, WS, bestTimes } from './fixtures.js';

const URL = `GET ${BASE}/best-times`;

function renderSection(body, params = { accountId: 'a'.repeat(24) }) {
  const mock = mockFetch({ [URL]: typeof body === 'function' ? body : () => body });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <BestTimesSection workspaceId={WS} params={params} />
    </QueryClientProvider>,
  );
  return mock;
}

const enough = () => {
  const data = bestTimes({
    enough: true,
    posts: { published: 9, withData: 8 },
    best: {
      weekday: { weekday: 3, average: 90, liftPercent: 50 },
      slot: { slot: 6, startHour: 18, average: 100, liftPercent: 67 },
    },
  });
  data.weekdays[3] = { weekday: 3, posts: 4, average: 90 };
  data.weekdays[0] = { weekday: 0, posts: 4, average: 30 };
  data.slots[6] = { slot: 6, startHour: 18, posts: 4, average: 100 };
  data.slots[3] = { slot: 3, startHour: 9, posts: 4, average: 20 };
  return data;
};

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

describe('best time to post', () => {
  it('says how many more posts it needs before suggesting anything', async () => {
    const mock = renderSection(jsonResponse(200, bestTimes()));
    expect(await screen.findByText('Not enough posts with numbers yet')).toBeInTheDocument();
    expect(screen.getByText(/once 6 posts have numbers from Facebook/)).toBeInTheDocument();
    expect(screen.getByText(/So far: 2 of 3 published posts/)).toBeInTheDocument();
    expect(screen.queryByText('Your best time so far')).not.toBeInTheDocument();
    const call = mock.calls.find((c) => c.key === URL);
    expect(call.url.searchParams.get('accountId')).toBe('a'.repeat(24));
  });

  it('shows the best day and time, and every day and time with its posts', async () => {
    renderSection(jsonResponse(200, enough()));
    const region = await screen.findByRole('region', { name: 'Best time to post' });
    expect(await within(region).findByText('Thursday, 18:00–21:00')).toBeInTheDocument();
    expect(within(region).getByText('Posts then got 67% more engagement than your average.'));
    expect(within(region).getByText('100 avg · 4 posts')).toBeInTheDocument();
    expect(within(region).getByText('20 avg · 4 posts')).toBeInTheDocument();
    expect(within(region).getAllByText('No posts').length).toBe(5 + 6);
    expect(within(region).getByText(/from 8 of your posts/)).toBeInTheDocument();
    expect(within(region).getByText(/not a guarantee/)).toBeInTheDocument();
  });

  it('says so when no time stands out yet', async () => {
    renderSection(jsonResponse(200, { ...enough(), best: { weekday: null, slot: null } }));
    expect(await screen.findByText(/did about the same at every time/)).toBeInTheDocument();
  });

  it('shows an error with a retry', async () => {
    renderSection(apiError(500, 'INTERNAL', 'Server error'));
    expect(await screen.findByText('Best times could not be worked out')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
