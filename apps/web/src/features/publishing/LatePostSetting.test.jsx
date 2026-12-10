// "Late posts" on the Posting schedule page, with the API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../ai/fixtures.js';
import { LatePostSetting } from './LatePostSetting.jsx';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function renderSetting(role, extra = {}) {
  const mock = mockFetch({
    [`PATCH ${BASE}`]: ({ init }) =>
      jsonResponse(200, { workspace: { ...workspace(role), ...JSON.parse(init.body) } }),
    'GET /workspaces': () => jsonResponse(200, { items: [workspace(role)] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={{ ...workspace(role), ...extra }}>
        <LatePostSetting />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return mock;
}

describe('Late posts setting', () => {
  it('shows 2 hours by default and saves another choice', async () => {
    const user = userEvent.setup();
    const mock = renderSetting('OWNER');
    const select = screen.getByLabelText(/Hold back a scheduled post/);
    expect(select).toHaveValue('120');
    await user.selectOptions(select, 'never');
    await waitFor(() => expect(mock.count(`PATCH ${BASE}`)).toBe(1));
    expect(JSON.parse(mock.calls.find((c) => c.key === `PATCH ${BASE}`).init.body)).toEqual({
      latePostLimitMinutes: null,
    });
  });

  it('shows a saved choice, and lets only owners and admins change it', () => {
    renderSetting('EDITOR', { latePostLimitMinutes: null });
    expect(screen.getByLabelText(/Hold back a scheduled post/)).toHaveValue('never');
    expect(screen.getByLabelText(/Hold back a scheduled post/)).toBeDisabled();
    expect(screen.getByText('Only owners and admins can change this.')).toBeInTheDocument();
  });
});
