// "Make a video from photos" in the composer. jsdom has no canvas or MediaRecorder: decoding,
// drawing and recording are mocked here (the real thing is checked in a real browser).
import { MEDIA_KINDS } from '@socialhub/shared';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { workspace } from '../ai/fixtures.js';
import { canMakeMusic, decodeSong, makeMusic, playMusic } from './music.js';
import { paintFrame, pickVideoType, recordVideo } from './slideshow.js';
import { VideoFromPhotosButton } from './VideoFromPhotosButton.jsx';

const VIDEO_TYPE = 'video/mp4;codecs=avc1.640028';
const SOUND_TYPE = 'video/mp4;codecs=avc1.640028,mp4a.40.2';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./slideshow.js', async (importOriginal) => ({
  ...(await importOriginal()),
  pickVideoType: vi.fn((_, options) => (options?.sound ? SOUND_TYPE : VIDEO_TYPE)),
  preparePhoto: vi.fn(async () => ({ width: 1600, height: 1200 })),
  paintFrame: vi.fn(),
  recordVideo: vi.fn(async () => new Blob(['mp4'], { type: 'video/mp4' })),
}));
// jsdom has no Web Audio: the music is a stand-in object here.
vi.mock('./music.js', async (importOriginal) => ({
  ...(await importOriginal()),
  canMakeMusic: vi.fn(() => true),
  makeMusic: vi.fn(async ({ choice, song, startAt }) =>
    choice === 'none' ? null : { sampleRate: 48_000, choice, song: song?.name, startAt },
  ),
  decodeSong: vi.fn(async (file) => ({ name: file.name, seconds: 200, buffer: {} })),
  playMusic: vi.fn(),
}));
const stopMusic = vi.fn();
beforeEach(() => {
  vi.mocked(playMusic).mockImplementation(() => stopMusic);
});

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

function renderButton({
  items = [photo(1), photo(2), photo(3)],
  onAddFiles = vi.fn(),
  saved = {},
} = {}) {
  const media = {
    getFile: vi.fn(() => new Blob(['jpg'], { type: 'image/jpeg' })),
    removeMedia: vi.fn(),
  };
  const ws = {
    ...workspace('EDITOR'),
    brandKit: { colors: ['#0b3d2e'] },
    propertyPoster: { phone: '+91 90000 00000', address: 'Manpura, Kota', cta: 'Book a visit' },
    ...saved,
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
    expect(within(dialog).getByLabelText('Phone (bottom)')).toHaveValue('+91 90000 00000');
    expect(within(dialog).getByLabelText('Address (bottom)')).toHaveValue('Manpura, Kota');
    // Nothing to open with (no logo, no project name): no title card.
    expect(
      within(dialog).getByRole('checkbox', { name: /Start with a title card/ }),
    ).not.toBeChecked();
    await user.type(within(dialog).getByLabelText('Label for photo 1'), 'Living room');
    await user.selectOptions(within(dialog).getByLabelText('Each photo shows for'), '2');
    await user.click(within(dialog).getByRole('radio', { name: 'Tall 9:16' }));

    // 3 photos × 2 s + the 3 s closing card.
    await user.click(within(dialog).getByRole('button', { name: 'Make the video (9 s)' }));
    expect(recordVideo).toHaveBeenCalledTimes(1);
    const { scene, mimeType, music } = vi.mocked(recordVideo).mock.calls[0][0];
    // With the music it starts with, so the type carries sound.
    expect(mimeType).toBe(SOUND_TYPE);
    expect(music).toMatchObject({ choice: 'elegant' });
    expect(scene).toMatchObject({
      width: 1080,
      height: 1920,
      text: {
        headline: 'More than a home, a complete lifestyle',
        cta: 'Book a visit',
        phone: '+91 90000 00000',
        address: 'Manpura, Kota',
      },
      plan: { count: 3, seconds: 2, total: 9, titleCard: false },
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

  it('opens on a title card and ends with the saved WhatsApp and RERA numbers', async () => {
    const user = userEvent.setup();
    renderButton({
      saved: {
        propertyPoster: {
          phone: '+91 90000 00000',
          address: 'Arjunpura Road, Manpura',
          projectName: 'Royal Prime Villa',
          projectTagline: 'Premium villa township',
          registration: 'RAJ/P/2024/1234',
        },
        whatsapp: { number: '+91 90000 00000' },
      },
    });
    const dialog = await openDialog(user);
    expect(within(dialog).getByRole('checkbox', { name: /Start with a title card/ })).toBeChecked();
    expect(within(dialog).getByLabelText('Title')).toHaveValue('Royal Prime Villa');
    expect(within(dialog).getByLabelText('Small line under it')).toHaveValue(
      'Premium villa township',
    );
    expect(within(dialog).getByLabelText('WhatsApp number')).toHaveValue('+91 90000 00000');
    expect(within(dialog).getByLabelText('RERA number (small, on the cards)')).toHaveValue(
      'RAJ/P/2024/1234',
    );
    await user.clear(within(dialog).getByLabelText('Title'));
    await user.type(within(dialog).getByLabelText('Title'), 'Royal Prime');

    // 2.5 s title card + 3 photos × 3 s + the 3 s closing card.
    await user.click(within(dialog).getByRole('button', { name: 'Make the video (15 s)' }));
    const { scene } = vi.mocked(recordVideo).mock.calls[0][0];
    expect(scene.plan).toMatchObject({ titleCard: true, photosStart: 2.5, total: 14.5 });
    expect(scene.text).toMatchObject({
      title: 'Royal Prime',
      subtitle: 'Premium villa township',
      whatsapp: '+91 90000 00000',
      rera: 'RAJ/P/2024/1234',
    });
  });

  it('shows the title card, the photos or the closing card in the still preview', async () => {
    const user = userEvent.setup();
    renderButton({ saved: { propertyPoster: { projectName: 'Royal Prime Villa' } } });
    const dialog = await openDialog(user);
    const lastTime = () => vi.mocked(paintFrame).mock.calls.at(-1)[2];
    expect(lastTime()).toBe(2.5 + 1.5);
    await user.click(within(dialog).getByRole('radio', { name: 'Title card' }));
    expect(lastTime()).toBe(0);
    await user.click(within(dialog).getByRole('radio', { name: 'Closing card' }));
    expect(lastTime()).toBe(2.5 + 9 + 3);
    // Typing in a card's field shows that card.
    await user.type(within(dialog).getByLabelText('Small line under it'), 'Kota');
    expect(within(dialog).getByRole('radio', { name: 'Title card' })).toBeChecked();
    expect(lastTime()).toBe(0);
  });

  it('can leave the title card out, and says when it would be empty', async () => {
    const user = userEvent.setup();
    renderButton({ saved: { propertyPoster: { projectName: 'Royal Prime Villa' } } });
    const dialog = await openDialog(user);
    await user.clear(within(dialog).getByLabelText('Title'));
    expect(within(dialog).getByText(/Add a title, a small line or your logo/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: 'Title card' })).toBeNull();
    await user.click(within(dialog).getByRole('checkbox', { name: /Start with a title card/ }));
    expect(within(dialog).queryByLabelText('Title')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Make the video (12 s)' }));
    expect(vi.mocked(recordVideo).mock.calls[0][0].scene.plan).toMatchObject({
      titleCard: false,
      photosStart: 0,
    });
  });

  it('says when the finished video came out shorter than planned', async () => {
    const user = userEvent.setup();
    renderButton();
    const dialog = await openDialog(user);
    const finished = async (seconds) => {
      await user.click(within(dialog).getByRole('button', { name: /Make the video/ }));
      const video = await within(dialog).findByLabelText('The finished video');
      Object.defineProperty(video, 'duration', { value: seconds, configurable: true });
      fireEvent.loadedMetadata(video);
    };
    // 3 photos × 3 s + the closing card = 12 s; held a moment at the start: fine.
    await finished(12.6);
    expect(await within(dialog).findByText(/^13 seconds/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/shorter than planned/)).toBeNull();
    // The end was lost.
    await user.click(within(dialog).getByRole('button', { name: 'Change it' }));
    await finished(9.4);
    const warning = await within(dialog).findByRole('alert');
    expect(warning).toHaveTextContent('The video came out shorter than planned.');
    expect(warning).toHaveTextContent(
      /It is 9 of 12 seconds, so its end, with the closing card, may/,
    );
    // Still the person's choice to use it.
    expect(within(dialog).getByRole('button', { name: 'Add the video to the post' })).toBeEnabled();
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

  it('plays its music in the preview and puts it in the video', async () => {
    const user = userEvent.setup();
    renderButton();
    const dialog = await openDialog(user);
    const choice = within(dialog).getByLabelText('Background music');
    expect(choice).toHaveValue('elegant');
    expect(
      within(dialog).getByText(/Made by SocialHub for this video, so it is free to use/),
    ).toBeVisible();

    await user.selectOptions(choice, 'calm');
    await user.click(within(dialog).getByRole('button', { name: 'Play the preview' }));
    // 3 photos × 3 s + the 3 s closing card.
    await waitFor(() =>
      expect(playMusic).toHaveBeenCalledWith(expect.objectContaining({ choice: 'calm' })),
    );
    expect(makeMusic).toHaveBeenLastCalledWith(
      expect.objectContaining({ choice: 'calm', seconds: 12 }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Stop the preview' }));
    expect(stopMusic).toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Make the video (12 s)' }));
    const { mimeType, music } = vi.mocked(recordVideo).mock.calls[0][0];
    expect(mimeType).toBe(SOUND_TYPE);
    expect(music).toMatchObject({ choice: 'calm' });
    expect(await within(dialog).findByText(/MP4\. Music: Calm piano\./)).toBeVisible();
  });

  it('can be made without music', async () => {
    const user = userEvent.setup();
    renderButton();
    const dialog = await openDialog(user);
    await user.selectOptions(within(dialog).getByLabelText('Background music'), 'none');
    expect(within(dialog).getByText('The video will have no sound.')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: /Make the video/ }));
    const { mimeType, music } = vi.mocked(recordVideo).mock.calls[0][0];
    expect(mimeType).toBe(VIDEO_TYPE);
    expect(music).toBeNull();
    expect(await within(dialog).findByText(/MP4\. No music\./)).toBeVisible();
  });

  it('can use a music file from the computer, from a chosen point', async () => {
    const user = userEvent.setup();
    renderButton();
    const dialog = await openDialog(user);
    await user.selectOptions(within(dialog).getByLabelText('Background music'), 'song');
    expect(
      within(dialog).getByText(/Use only music you own or have permission to use/),
    ).toBeVisible();
    // No file yet: no video.
    expect(within(dialog).getByRole('button', { name: /Make the video/ })).toBeDisabled();

    const file = new File(['mp3'], 'theme.mp3', { type: 'audio/mpeg' });
    await user.upload(within(dialog).getByLabelText('Music file'), file);
    expect(decodeSong).toHaveBeenCalledWith(file);
    expect(await within(dialog).findByText('theme.mp3 (3:20)')).toBeVisible();
    await user.selectOptions(within(dialog).getByLabelText('Start the song at'), '30');

    await user.click(within(dialog).getByRole('button', { name: /Make the video/ }));
    expect(makeMusic).toHaveBeenLastCalledWith(
      expect.objectContaining({
        choice: 'song',
        seconds: 12,
        startAt: 30,
        song: expect.objectContaining({ name: 'theme.mp3' }),
      }),
    );
    expect(vi.mocked(recordVideo).mock.calls[0][0].music).toMatchObject({
      song: 'theme.mp3',
      startAt: 30,
    });
    expect(await within(dialog).findByText(/Music: “theme\.mp3”\./)).toBeVisible();
  });

  it('says when a music file cannot be used', async () => {
    const user = userEvent.setup();
    vi.mocked(decodeSong).mockRejectedValueOnce(
      new Error('This file could not be played. Try an MP3 or M4A file.'),
    );
    renderButton();
    const dialog = await openDialog(user);
    await user.selectOptions(within(dialog).getByLabelText('Background music'), 'song');
    await user.upload(
      within(dialog).getByLabelText('Music file'),
      new File(['?'], 'broken.mp3', { type: 'audio/mpeg' }),
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This file could not be played. Try an MP3 or M4A file.',
    );
    expect(within(dialog).getByRole('button', { name: /Make the video/ })).toBeDisabled();
  });

  it('says when the music could not be made, and makes no video', async () => {
    const user = userEvent.setup();
    renderButton();
    const dialog = await openDialog(user);
    await user.selectOptions(within(dialog).getByLabelText('Background music'), 'bright');
    // The music is made ahead only after a pause: making the video asks for it first.
    vi.mocked(makeMusic).mockRejectedValueOnce(
      new Error('The music could not be made. Try again.'),
    );
    await user.click(within(dialog).getByRole('button', { name: /Make the video/ }));
    const alerts = await within(dialog).findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent('The music could not be made. Try again.');
    expect(recordVideo).not.toHaveBeenCalled();
  });

  it('makes a silent video where this browser cannot record sound', async () => {
    const user = userEvent.setup();
    vi.mocked(canMakeMusic).mockReturnValueOnce(false);
    renderButton();
    const dialog = await openDialog(user);
    const choice = within(dialog).getByLabelText('Background music');
    expect(choice).toBeDisabled();
    expect(choice).toHaveValue('none');
    expect(within(dialog).getByText(/This browser cannot add sound to the video/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: /Make the video/ }));
    const { mimeType, music } = vi.mocked(recordVideo).mock.calls[0][0];
    expect(mimeType).toBe(VIDEO_TYPE);
    expect(music).toBeNull();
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
