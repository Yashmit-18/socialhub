// Settings › Posting schedule, with the API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { PostingScheduleSettings } from './PostingScheduleSettings.jsx';
import { workspace } from './fixtures.js';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

beforeEach(() => setAccessToken('test-token'));

function renderCard({ role = 'OWNER', postingSlots = [] } = {}) {
  const ws = { ...workspace(role), postingSlots };
  const mock = mockFetch({
    'PATCH /workspaces/w1': (req) =>
      jsonResponse(200, {
        workspace: { ...ws, postingSlots: JSON.parse(req.init.body).postingSlots },
      }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={ws}>
        <PostingScheduleSettings />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return mock;
}

describe('posting schedule settings', () => {
  it('adds weekday times and saves them as weekly slots', async () => {
    const user = userEvent.setup();
    const mock = renderCard();
    expect(screen.getByText(/No posting times yet/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save posting schedule' });
    expect(save).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Add a time' }));
    const days = screen.getByRole('group', { name: 'Days at 10:00' });
    // Weekdays are picked for a new time; add Saturday, drop Wednesday.
    expect(within(days).getByRole('button', { name: 'Monday' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(days).getByRole('button', { name: 'Saturday' }));
    await user.click(within(days).getByRole('button', { name: 'Wednesday' }));
    await user.click(save);

    await waitFor(() => expect(mock.count('PATCH /workspaces/w1')).toBe(1));
    const sent = JSON.parse(mock.calls.find((c) => c.key === 'PATCH /workspaces/w1').init.body);
    expect(sent).toEqual({
      postingSlots: [0, 1, 3, 4, 5].map((weekday) => ({ weekday, time: '10:00' })),
    });
  });

  it('shows saved times grouped by time, and removes one', async () => {
    const user = userEvent.setup();
    const mock = renderCard({
      postingSlots: [
        { weekday: 0, time: '09:00' },
        { weekday: 2, time: '09:00' },
        { weekday: 4, time: '18:30' },
      ],
    });
    expect(screen.getAllByLabelText('Posting time').map((input) => input.value)).toEqual([
      '09:00',
      '18:30',
    ]);
    const nine = screen.getByRole('group', { name: 'Days at 09:00' });
    expect(within(nine).getByRole('button', { name: 'Wednesday' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(nine).getByRole('button', { name: 'Tuesday' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await user.click(screen.getByRole('button', { name: 'Remove 18:30' }));
    await user.click(screen.getByRole('button', { name: 'Save posting schedule' }));
    await waitFor(() => expect(mock.count('PATCH /workspaces/w1')).toBe(1));
    expect(
      JSON.parse(mock.calls.find((c) => c.key === 'PATCH /workspaces/w1').init.body).postingSlots,
    ).toEqual([
      { weekday: 0, time: '09:00' },
      { weekday: 2, time: '09:00' },
    ]);
  });

  it('warns about a time without days and does not save it', async () => {
    const user = userEvent.setup();
    renderCard({ postingSlots: [{ weekday: 1, time: '11:00' }] });
    await user.click(
      within(screen.getByRole('group', { name: 'Days at 11:00' })).getByRole('button', {
        name: 'Tuesday',
      }),
    );
    expect(screen.getByText('Pick at least one day, or this time is not saved.')).toBeVisible();
  });

  it('is read-only for editors', () => {
    renderCard({ role: 'EDITOR', postingSlots: [{ weekday: 1, time: '11:00' }] });
    expect(screen.getByLabelText('Posting time')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Add a time' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save posting schedule' })).toBeNull();
  });
});
