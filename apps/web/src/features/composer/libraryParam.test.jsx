// Create post opened from the Media library (`?media=<ids>`), with the API mocked by fetch.
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse } from '../../test/fetchMock.js';
import { setupComposerApi } from './test/fixtures.js';
import { renderComposer } from './test/renderComposer.jsx';

vi.setConfig({ testTimeout: 60_000 });

const ID_1 = 'a'.repeat(24);
const ID_2 = 'b'.repeat(24);
const asset = (id, name) => ({
  id,
  kind: 'IMAGE',
  status: 'READY',
  fileName: name,
  mimeType: 'image/jpeg',
  sizeBytes: 1000,
  width: 800,
  height: 800,
  url: `https://cdn.example.test/${name}`,
  thumbnailUrl: `https://cdn.example.test/${name}`,
});

beforeEach(() => setAccessToken(null));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Create post from the media library', () => {
  it('adds the files named in ?media=, then removes the parameter', async () => {
    const mock = setupComposerApi({
      routes: {
        [`GET /workspaces/w1/media/${ID_1}`]: () =>
          jsonResponse(200, { media: asset(ID_1, 'cake.jpg') }),
        [`GET /workspaces/w1/media/${ID_2}`]: () => apiError(404, 'NOT_FOUND', 'File not found'),
      },
    });
    const { router } = renderComposer(`/w/acme/compose?media=${ID_1},${ID_2},not-an-id`);
    expect((await screen.findAllByText(/cake\.jpg/)).length).toBeGreaterThan(0);
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(mock.count(`GET /workspaces/w1/media/${ID_1}`)).toBe(1);
    expect(await screen.findByText(/could not be added: they no longer exist/)).toBeInTheDocument();
  });
});
