// Weekly themes on the Posting schedule page, with the API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../ai/fixtures.js';
import { WeeklyThemesCard } from './WeeklyThemesCard.jsx';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function renderCard(role, weeklyThemes = [{ weekday: 0, theme: 'A practical tip' }]) {
  const mock = mockFetch({
    [`PATCH ${BASE}`]: ({ init }) =>
      jsonResponse(200, { workspace: { ...workspace(role), ...JSON.parse(init.body) } }),
    'GET /workspaces': () => jsonResponse(200, { items: [workspace(role)] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WorkspaceProvider workspace={{ ...workspace(role), weeklyThemes }}>
        <WeeklyThemesCard />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return mock;
}

describe('Weekly themes', () => {
  it('shows saved themes and saves the days that have one', async () => {
    const user = userEvent.setup();
    const mock = renderCard('OWNER');
    expect(screen.getByLabelText('Monday')).toHaveValue('A practical tip');
    const save = screen.getByRole('button', { name: 'Save themes' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Friday'), 'Special offer');
    await user.click(save);
    await waitFor(() => expect(mock.count(`PATCH ${BASE}`)).toBe(1));
    expect(JSON.parse(mock.calls.find((c) => c.key === `PATCH ${BASE}`).init.body)).toEqual({
      weeklyThemes: [
        { weekday: 0, theme: 'A practical tip' },
        { weekday: 4, theme: 'Special offer' },
      ],
    });
  });

  it('is read-only for editors', () => {
    renderCard('EDITOR');
    expect(screen.getByLabelText('Monday')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save themes' })).toBeNull();
  });
});
