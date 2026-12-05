// The Posting schedule page, with the API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navSections } from '../../components/layout/navigation.js';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import PostingSchedulePage from './PostingSchedulePage.jsx';
import { upcomingSlots } from './postingSlots.js';
import { BASE, workspace } from './fixtures.js';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, time: '12:00' }));

describe('Posting schedule page', () => {
  it('shows the week, and which of the next posting times already have a post', async () => {
    const [first] = upcomingSlots(everyDay, 'UTC', new Date());
    mockFetch({
      [`GET ${BASE}/publish-jobs/calendar`]: () =>
        jsonResponse(200, {
          entries: [
            { id: 'd1', jobId: 'j1', state: 'SCHEDULED', at: first.instant.toISOString() },
            { id: 'd2', jobId: 'j2', state: 'FAILED', at: first.instant.toISOString() },
          ],
          truncated: false,
        }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceProvider workspace={{ ...workspace('OWNER'), postingSlots: everyDay }}>
          <PostingSchedulePage />
        </WorkspaceProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Posting schedule' })).toBeInTheDocument();
    const week = screen.getByRole('list', { name: 'Posting times per day' });
    expect(within(week).getByLabelText('Mon: 12:00')).toBeInTheDocument();
    expect(screen.getByText('7 posting times a week.')).toBeInTheDocument();
    const coming = screen.getByRole('list', { name: 'Coming up' });
    // A failed post does not count.
    expect(await within(coming).findByText('1 post planned')).toBeInTheDocument();
    expect(within(coming).getAllByText('Free')).toHaveLength(5);
  });
});

describe('the menu', () => {
  it('has its own Brand kit and Posting schedule pages', () => {
    const brand = navSections('acme', () => true).find((section) => section.id === 'brand');
    expect(brand.items.map((item) => [item.label, item.to])).toEqual([
      ['Brand kit', '/w/acme/brand'],
      ['Posting schedule', '/w/acme/schedule'],
    ]);
  });
});
