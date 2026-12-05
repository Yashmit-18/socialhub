// Comments on a draft, in the composer's side column. MOCKED FRONTEND TESTS: the SocialHub API
// is a fetch mock; the API's own rules are tested in apps/api/test/draftComments.test.js.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { DraftComments } from './DraftComments.jsx';

vi.mock('sonner', async (original) => ({
  ...(await original()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

const BASE = '/workspaces/w1/content-packages/d1/comments';
const now = new Date().toISOString();
const theirs = {
  id: 'c1',
  body: 'Use the other photo',
  author: { id: 'u2', name: 'Olivia Owner' },
  createdAt: now,
  canDelete: false,
};

function renderComments(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DraftComments workspaceId="w1" draftId="d1" userId="u1" canWrite {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => setAccessToken('test-token'));
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('draft comments', () => {
  it('lists comments and adds one', async () => {
    const user = userEvent.setup();
    let items = [theirs];
    const api = mockFetch({
      [`GET ${BASE}`]: () => jsonResponse(200, { items }),
      [`POST ${BASE}`]: ({ init }) => {
        const comment = {
          id: 'c2',
          body: JSON.parse(init.body).body,
          author: { id: 'u1', name: 'Eddie Editor' },
          createdAt: now,
          canDelete: true,
        };
        items = [...items, comment];
        return jsonResponse(201, { comment });
      },
    });
    renderComments();

    expect(await screen.findByText('Use the other photo')).toBeInTheDocument();
    expect(screen.getByText('Olivia Owner')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: /Comment/ });
    expect(send).toBeDisabled();

    await user.type(screen.getByLabelText('Add a comment'), 'Changed it');
    await user.click(send);
    const list = await screen.findByRole('list', { name: 'Comments' });
    await waitFor(() => expect(within(list).getByText('Changed it')).toBeInTheDocument());
    expect(within(list).getByText('You')).toBeInTheDocument();
    expect(screen.getByLabelText('Add a comment')).toHaveValue('');
    expect(api.count(`POST ${BASE}`)).toBe(1);
  });

  it('sends with Ctrl+Enter and deletes one’s own', async () => {
    const user = userEvent.setup();
    let items = [];
    const api = mockFetch({
      [`GET ${BASE}`]: () => jsonResponse(200, { items }),
      [`POST ${BASE}`]: () => {
        const comment = {
          id: 'c9',
          body: 'Quick one',
          author: { id: 'u1', name: 'Me' },
          createdAt: now,
          canDelete: true,
        };
        items = [comment];
        return jsonResponse(201, { comment });
      },
      [`DELETE ${BASE}/c9`]: () => {
        items = [];
        return jsonResponse(204);
      },
    });
    renderComments();
    expect(await screen.findByText('No comments yet.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Add a comment'), 'Quick one');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(await screen.findByText('Quick one')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete comment: Quick one' }));
    await waitFor(() => expect(screen.queryByText('Quick one')).not.toBeInTheDocument());
    expect(api.count(`DELETE ${BASE}/c9`)).toBe(1);
  });

  it('only reads when the person may not write', async () => {
    mockFetch({ [`GET ${BASE}`]: () => jsonResponse(200, { items: [theirs] }) });
    renderComments({ canWrite: false });
    expect(await screen.findByText('Use the other photo')).toBeInTheDocument();
    expect(screen.queryByLabelText('Add a comment')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete comment/ })).not.toBeInTheDocument();
  });
});
