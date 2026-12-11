// "Make a video from photos" in the composer. jsdom has no canvas or MediaRecorder: decoding,
// drawing and recording are mocked here (the real thing is checked in a real browser).
import { MEDIA_KINDS } from '@socialhub/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { workspace } from '../ai/fixtures.js';
import { pickVideoType, recordVideo } from './slideshow.js';
import { VideoFromPhotosButton } from './VideoFromPhotosButton.jsx';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./slideshow.js', async (importOriginal) => ({
  ...(await importOriginal()),
  pickVideoType: vi.fn(() => 'video/mp4;codecs=avc1.640028'),
  preparePhoto: vi.fn(async () => ({ width: 1600, height: 1200 })),
  paintFrame: vi.fn(),
  recordVideo: vi.fn(async () => new Blob(['mp4'], { type: 'video/mp4' })),
}));

const photo = (n) => ({
  id: `m${n}`,
  kind: MEDIA_KINDS.IMAGE,
  fileName: `villa-${n}.jpg`,
  previewUrl: `blob:photo-${n}`,
});

// jsdom has no blob: links either.
const { createObjectURL, revokeObjectURL } = URL;
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:video');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  vi.clearAllMocks();
});

function renderButton({ items = [photo(1), photo(2), photo(3)], onAddFiles = vi.fn() } = {}) {
  const media = {
    getFile: vi.fn(() => new Blob(['jpg'], { type: 'image/jpeg' })),
    removeMedia: vi.fn(),
  };
  const ws = {
    ...workspace('EDITOR'),
    brandKit: { colors: ['#0b3d2e'] },
    propertyPoster: { phone: '+91 90000 00000', address: 'Manpura, Kota', cta: 'Book a visit' },
  };
  render(
    <WorkspaceProvider workspace={ws}>
      <VideoFromPhotosButton
        items={items}
        media={media}
        onAddFiles={onAddFiles}
        caption="More than a home, a complete lifestyle. New villas in Kota."
      />
    </WorkspaceProvider>,
  );
  return { media, onAddFiles };
}

async function openDialog(user) {
  await user.click(screen.getByRole('button', { name: 'Make a video from photos' }));
  const dialog = screen.getByRole('dialog', { name: 'Video from your photos' });
  // The photos are decoded: the preview can play.
  await within(dialog).findByRole('button', { name: /Play the preview/ });
  return dialog;
}

describe('Video from photos', () => {
  it('is offered for two or more photos when uploads work', () => {
    const { unmount } = render(
      <WorkspaceProvider workspace={workspace('EDITOR')}>
        <VideoFromPhotosButton items={[photo(1)]} media={{}} onAddFiles={vi.fn()} />
      </WorkspaceProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Make a video from photos' })).toBeNull();
    unmount();
    render(
      <WorkspaceProvider workspace={workspace('EDITOR')}>
        <VideoFromPhotosButton items={[photo(1), photo(2)]} media={{}} onAddFiles={null} />
      </WorkspaceProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Make a video from photos' })).toBeNull();
  });

  it('makes the video from the chosen photos and puts it in place of them', async () => {
    const user = userEvent.setup();
    const { media, onAddFiles } = renderButton();
    const dialog = await openDialog(user);
    // Starts from the caption and the saved Property poster details.
    expect(within(dialog).getByLabelText('Headline (top)')).toHaveValue(
      'More than a home, a complete lifestyle',
    );
    expect(within(dialog).getByLabelText('Call to action (bottom)')).toHaveValue('Book a visit');
    expect(within(dialog).getByLabelText('Phone and address (bottom)')).toHaveValue(
      '+91 90000 00000 | Manpura, Kota',
    );
    await user.type(within(dialog).getByLabelText('Label for photo 1'), 'Living room');
    await user.selectOptions(within(dialog).getByLabelText('Each photo shows for'), '2');
    await user.click(within(dialog).getByRole('radio', { name: 'Tall 9:16' }));

    // 3 photos × 2 s + the 3 s closing card.
    await user.click(within(dialog).getByRole('button', { name: 'Make the video (9 s)' }));
    expect(recordVideo).toHaveBeenCalledTimes(1);
    const { scene, mimeType } = vi.mocked(recordVideo).mock.calls[0][0];
    expect(mimeType).toBe('video/mp4;codecs=avc1.640028');
    expect(scene).toMatchObject({
      width: 1080,
      height: 1920,
      text: {
        headline: 'More than a home, a complete lifestyle',
        cta: 'Book a visit',
        contact: '+91 90000 00000 | Manpura, Kota',
      },
      plan: { count: 3, seconds: 2, total: 9 },
    });
    expect(scene.photos.map((p) => p.label)).toEqual(['Living room', '', '']);

    expect(await within(dialog).findByLabelText('The finished video')).toHaveAttribute(
      'src',
      'blob:video',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Add the video to the post' }));
    expect(media.removeMedia.mock.calls.map((c) => c[0])).toEqual(['m1', 'm2', 'm3']);
    const [[files]] = onAddFiles.mock.calls;
    expect(files[0]).toBeInstanceOf(File);
    expect(files[0].type).toBe('video/mp4');
    expect(files[0].name).toMatch(/^video-from-photos-\d{4}-\d{2}-\d{2}\.mp4$/);
    expect(toast.success).toHaveBeenCalledWith(
      'The video is in your post',
      expect.objectContaining({ description: 'It replaces the photos it was made from.' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('can leave a photo out and keep the photos in the post', async () => {
    const user = userEvent.setup();
    const { media, onAddFiles } = renderButton();
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('checkbox', { name: /Use photo 2/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /End with a closing card/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Replace these photos/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Make the video (6 s)' }));
    expect(vi.mocked(recordVideo).mock.calls[0][0].scene.plan).toMatchObject({
      count: 2,
      endCard: false,
    });
    await user.click(
      await within(dialog).findByRole('button', { name: 'Add the video to the post' }),
    );
    expect(media.removeMedia).not.toHaveBeenCalled();
    expect(onAddFiles).toHaveBeenCalledTimes(1);

    // With one photo left, no video can be made.
    const again = await openDialog(user);
    await user.click(within(again).getByRole('checkbox', { name: /Use photo 2/ }));
    await user.click(within(again).getByRole('checkbox', { name: /Use photo 3/ }));
    expect(within(again).getByRole('button', { name: /Make the video/ })).toBeDisabled();
  });

  it('can be cancelled while it is being made', async () => {
    const user = userEvent.setup();
    vi.mocked(recordVideo).mockImplementationOnce(
      ({ signal, onProgress }) =>
        new Promise((resolve, reject) => {
          onProgress(0.5);
          signal.addEventListener('abort', () =>
            reject(new DOMException('The video was cancelled.', 'AbortError')),
          );
        }),
    );
    renderButton();
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('button', { name: /Make the video/ }));
    expect(await within(dialog).findByText(/Making the video: 6 of 12 seconds/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /Make the video/ })).toBeEnabled(),
    );
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('says which browsers can make it when this one cannot record MP4', async () => {
    const user = userEvent.setup();
    vi.mocked(pickVideoType).mockReturnValueOnce(null);
    renderButton();
    const dialog = await openDialog(user);
    expect(within(dialog).getByText('This browser cannot make MP4 videos.')).toBeVisible();
    expect(within(dialog).getByRole('button', { name: /Make the video/ })).toBeDisabled();
  });
});
