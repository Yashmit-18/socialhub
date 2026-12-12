// "Make a video with Google Flow" in the composer: SocialHub writes the prompt (with the AI
// writer, or without one), the person copies it into Google Flow and adds the downloaded video.
import { MEDIA_KINDS } from '@socialhub/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../ai/fixtures.js';
import { FlowVideoButton } from './FlowVideoButton.jsx';
import { FLOW_URL, startingIdea, templateScene } from './flowVideo.js';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const gemini = {
  provider: 'GEMINI',
  slug: 'gemini',
  name: 'Google Gemini',
  configured: true,
  enabled: true,
  status: 'VALID',
  defaultModel: 'gemini-3.5-flash',
};
const status = (providers) => ({
  mode: 'LIVE',
  enabled: true,
  simulated: false,
  reason: null,
  message: null,
  limits: { maxOutputTokens: 8192 },
  providers,
  images: { available: false },
});
const PROMPT =
  'A slow drone fly-over of white villas at golden hour. Vertical 9:16 video for Reels: keep the main subject in the centre of the frame. Audio: natural sounds of the scene only, no music and no speech. No on-screen text, captions, subtitles, logos or watermarks.';
const photo = (n) => ({ id: `m${n}`, kind: MEDIA_KINDS.IMAGE, previewUrl: `blob:p${n}` });

beforeEach(() => setAccessToken('test-token'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderButton({ providers = [gemini], items = [], brandKit, onAddFiles = vi.fn() } = {}) {
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, status(providers)),
    [`POST ${BASE}/ai/assist/video-prompt`]: () =>
      jsonResponse(200, { prompt: PROMPT, provider: 'GEMINI', model: 'm', simulated: false }),
  });
  const media = { removeMedia: vi.fn() };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={{ ...workspace('EDITOR'), ...(brandKit ? { brandKit } : {}) }}>
        <FlowVideoButton
          items={items}
          media={media}
          onAddFiles={onAddFiles}
          caption="Luxury villas in Kota 🏡 Book your site visit today! #Kota"
          pageName="Royal Prime"
        />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, media, onAddFiles };
}

async function openDialog(user) {
  await user.click(screen.getByRole('button', { name: 'Make a video with Google Flow' }));
  return screen.getByRole('dialog', { name: 'Make a video with Google Flow' });
}

describe('Make a video with Google Flow', () => {
  it('is offered only when uploads work', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WorkspaceProvider workspace={workspace('EDITOR')}>
          <FlowVideoButton items={[]} media={{}} onAddFiles={null} />
        </WorkspaceProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Make a video with Google Flow' })).toBeNull();
  });

  it('has the AI write the prompt, then copies it and links to Google Flow', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { mock } = renderButton({ brandKit: { imageStyle: 'Premium golden light' } });
    const dialog = await openDialog(user);

    // The idea starts from the caption's first sentence, without emojis or hashtags.
    expect(within(dialog).getByLabelText('What should the video show?')).toHaveValue(
      'Luxury villas in Kota Book your site visit today!',
    );
    await user.selectOptions(within(dialog).getByLabelText('Sound'), 'voice');
    const write = await within(dialog).findByRole('button', {
      name: 'Write the prompt with Google Gemini',
    });
    expect(write).toBeDisabled();
    await user.type(within(dialog).getByLabelText('What the voice says'), 'Your dream home');
    await user.click(write);

    const prompt = await within(dialog).findByLabelText('Prompt for Google Flow');
    expect(prompt).toHaveValue(PROMPT);
    const call = mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/video-prompt`);
    expect(JSON.parse(call.init.body)).toEqual({
      idea: 'Luxury villas in Kota Book your site visit today!',
      shape: '9:16',
      sound: 'voice',
      speech: 'Your dream home',
      useBrandStyle: true,
      caption: 'Luxury villas in Kota 🏡 Book your site visit today! #Kota',
      pageName: 'Royal Prime',
    });

    await user.click(within(dialog).getByRole('button', { name: 'Copy the prompt' }));
    expect(writeText).toHaveBeenCalledWith(PROMPT);
    expect(toast.success).toHaveBeenCalledWith('Prompt copied. Paste it into Google Flow.');

    const flow = within(dialog).getByRole('link', { name: 'Open Google Flow' });
    expect(flow).toHaveAttribute('href', FLOW_URL);
    expect(flow).toHaveAttribute('target', '_blank');
    expect(flow).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(dialog).getByText(/set the shape to portrait \(9:16\)/)).toBeInTheDocument();
  });

  it('makes the prompt in the browser when no AI writer is set up', async () => {
    const user = userEvent.setup();
    const { mock } = renderButton({ providers: [] });
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('radio', { name: /Wide 16:9/ }));
    await user.click(await within(dialog).findByRole('button', { name: 'Make the prompt' }));

    const prompt = within(dialog).getByLabelText('Prompt for Google Flow');
    expect(prompt.value).toContain('Luxury villas in Kota Book your site visit today! One smooth');
    expect(prompt.value).toContain('Wide 16:9 video.');
    expect(prompt.value).toContain('No on-screen text');
    expect(mock.count(`POST ${BASE}/ai/assist/video-prompt`)).toBe(0);
  });

  it('adds the downloaded video and removes the photos, and refuses other files', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { onAddFiles, media } = renderButton({ providers: [], items: [photo(1), photo(2)] });
    const dialog = await openDialog(user);
    await user.click(await within(dialog).findByRole('button', { name: 'Make the prompt' }));
    expect(within(dialog).getByRole('checkbox', { name: /Remove the photos/ })).toBeChecked();

    const input = within(dialog).getByLabelText('The video you downloaded from Google Flow');
    await user.upload(input, new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
    expect(within(dialog).getByText(/Choose the MP4 video you downloaded/)).toBeInTheDocument();
    expect(onAddFiles).not.toHaveBeenCalled();

    const video = new File(['mp4'], 'flow-video.mp4', { type: 'video/mp4' });
    await user.upload(input, video);
    expect(media.removeMedia.mock.calls).toEqual([['m1'], ['m2']]);
    expect(onAddFiles).toHaveBeenCalledWith([video]);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Make a video with Google Flow' })).toBeNull(),
    );
    expect(toast.success).toHaveBeenCalledWith('The video is in your post', expect.anything());
  });
});

describe('Flow helpers', () => {
  it('starts the idea from the caption, without links, hashtags or emojis', () => {
    expect(startingIdea('🔥 New menu! https://x.test #food\nCome today')).toBe('New menu!');
    expect(startingIdea('')).toBe('');
  });

  it('writes a scene with the brand style and an advert camera', () => {
    const scene = templateScene({ idea: 'Chai at sunrise!', style: 'Warm, cosy' });
    expect(scene).toBe(
      'Chai at sunrise! Visual style: Warm, cosy. One smooth, continuous cinematic shot with a slow camera movement, beautiful natural light, rich detail and a premium, inviting mood, like a short advert.',
    );
  });
});
