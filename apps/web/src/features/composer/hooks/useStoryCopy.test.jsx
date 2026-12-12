// The story copy for "Also share it as a story". MOCKED: the content API calls are mocked;
// nothing reaches a server.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MEDIA_KINDS,
  UPLOAD_STATUS,
  createInitialComposerState,
  createMediaItem,
} from '../model/composerState.js';
import { createDraft, deleteDraft } from '../services/composerApi.js';
import { useStoryCopy } from './useStoryCopy.js';

vi.mock('../services/composerApi.js', () => ({
  createDraft: vi.fn(),
  deleteDraft: vi.fn(),
}));

const WS = 'w1';
const ACCOUNT = 'b'.repeat(24);

const photo = {
  ...createMediaItem({
    id: 'local-villa',
    kind: MEDIA_KINDS.IMAGE,
    fileName: 'villa.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 1,
  }),
  altText: '',
  upload: { status: UPLOAD_STATUS.UPLOADED, progress: 1, mediaId: 'media-villa', error: null },
};
const composer = (patch) => ({
  ...createInitialComposerState(),
  caption: 'Site visits this Sunday',
  selectedAccountIds: [ACCOUNT],
  media: [photo],
  facebookReel: false,
  ...patch,
});

let made = 0;
beforeEach(() => {
  made = 0;
  vi.mocked(createDraft).mockReset();
  vi.mocked(deleteDraft).mockReset();
  vi.mocked(createDraft).mockImplementation(async () => {
    made += 1;
    return { contentPackage: { id: `story-${made}` } };
  });
  vi.mocked(deleteDraft).mockResolvedValue(undefined);
});

function render(state) {
  return renderHook((props) => useStoryCopy({ workspaceId: WS, ...props }), {
    initialProps: { state, availableAccountIds: [ACCOUNT] },
  });
}

describe('useStoryCopy', () => {
  it('makes a story copy of the post, and reuses it until its job exists', async () => {
    const { result } = render(composer());
    let id;
    await act(async () => {
      id = await result.current.prepare();
    });
    expect(id).toBe('story-1');
    expect(createDraft).toHaveBeenCalledWith(
      WS,
      expect.objectContaining({
        caption: 'Site visits this Sunday',
        story: true,
        facebookReel: false,
        media: [{ mediaId: 'media-villa', altText: '' }],
        targetAccountIds: [ACCOUNT],
      }),
    );
    // A retry sends the same draft again (same request, same idempotency key).
    await act(async () => {
      id = await result.current.prepare();
    });
    expect(id).toBe('story-1');
    expect(createDraft).toHaveBeenCalledTimes(1);

    act(() => result.current.markSent());
    expect(deleteDraft).toHaveBeenCalledWith(WS, 'story-1');
  });

  it('a story copy is never a Reel', async () => {
    const { result } = render(composer({ facebookReel: true }));
    await act(async () => {
      await result.current.prepare();
    });
    expect(vi.mocked(createDraft).mock.calls[0][1].facebookReel).toBe(false);
  });

  it('replaces a copy made for earlier content, and cleans up when the composer closes', async () => {
    const { result, rerender, unmount } = render(composer());
    await act(async () => {
      await result.current.prepare();
    });
    rerender({ state: composer({ caption: 'Changed' }), availableAccountIds: [ACCOUNT] });
    let id;
    await act(async () => {
      id = await result.current.prepare();
    });
    expect(id).toBe('story-2');
    expect(deleteDraft).toHaveBeenCalledWith(WS, 'story-1');
    unmount();
    expect(deleteDraft).toHaveBeenCalledWith(WS, 'story-2');
  });

  it('says so when the server returns no draft', async () => {
    vi.mocked(createDraft).mockResolvedValueOnce({});
    const { result } = render(composer());
    await expect(result.current.prepare()).rejects.toThrow(
      /did not return the draft for the story/,
    );
  });
});
