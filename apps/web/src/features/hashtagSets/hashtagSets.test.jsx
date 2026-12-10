// Hashtag sets in the composer, with the API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../ai/fixtures.js';
import { HashtagSets } from './HashtagSets.jsx';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function renderSets({ hashtags = [], role = 'EDITOR' } = {}) {
  let items = [{ id: 's1', name: 'Pune bakery', hashtags: ['pune', 'bakery'], canEdit: false }];
  const mock = mockFetch({
    [`GET ${BASE}/hashtag-sets`]: () => jsonResponse(200, { items }),
    [`POST ${BASE}/hashtag-sets`]: ({ init }) => {
      const set = { id: 's2', ...JSON.parse(init.body), canEdit: true };
      items = [...items, set];
      return jsonResponse(201, { set });
    },
    [`POST ${BASE}/hashtag-sets/s1/use`]: () => jsonResponse(200, { useCount: 1 }),
  });
  const dispatch = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WorkspaceProvider workspace={workspace(role)}>
        <HashtagSets state={{ hashtags }} dispatch={dispatch} />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, dispatch };
}

describe('Hashtag sets', () => {
  it('adds a whole set with one click', async () => {
    const user = userEvent.setup();
    const { mock, dispatch } = renderSets();
    await user.click(
      await screen.findByRole('button', { name: /Add the hashtag set Pune bakery/ }),
    );
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ tags: ['pune', 'bakery'] }));
    await waitFor(() => expect(mock.count(`POST ${BASE}/hashtag-sets/s1/use`)).toBe(1));
    // Someone else's set cannot be deleted here.
    expect(screen.queryByRole('button', { name: /Delete the hashtag set Pune bakery/ })).toBeNull();
  });

  it('saves the post’s hashtags as a new set', async () => {
    const user = userEvent.setup();
    const { mock } = renderSets({ hashtags: ['offer', 'sale'] });
    await user.click(await screen.findByRole('button', { name: 'Save these 2 hashtags as a set' }));
    await user.type(screen.getByLabelText('Name of the set'), 'Offers');
    await user.click(screen.getByRole('button', { name: 'Save set' }));
    await waitFor(() => expect(mock.count(`POST ${BASE}/hashtag-sets`)).toBe(1));
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/hashtag-sets`).init.body),
    ).toEqual({
      name: 'Offers',
      hashtags: ['offer', 'sale'],
    });
    expect(
      await screen.findByRole('button', { name: /Add the hashtag set Offers/ }),
    ).toBeInTheDocument();
  });

  it('is hidden from viewers', () => {
    mockFetch({});
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <WorkspaceProvider workspace={workspace('VIEWER')}>
          <HashtagSets state={{ hashtags: [] }} dispatch={vi.fn()} />
        </WorkspaceProvider>
      </QueryClientProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
