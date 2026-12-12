// "Make an AI video" in the composer: AI plans the scenes, each gets an AI picture, and the
// video editor opens with the pictures, labels and headline. The SocialHub API is mocked with
// fetch (no AI provider is contacted); jsdom cannot decode or record, so those are mocked too.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from '../ai/fixtures.js';
import { AiVideoButton } from './AiVideoButton.jsx';
import { pictureRatioFor, roughSeconds, SCENE_COUNTS, templateScenes } from './aiVideo.js';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../video/slideshow.js', async (importOriginal) => ({
  ...(await importOriginal()),
  pickVideoType: vi.fn(() => 'video/mp4;codecs=avc1.640028'),
  preparePhoto: vi.fn(async () => ({ width: 1024, height: 1024 })),
  paintFrame: vi.fn(),
  recordVideo: vi.fn(async () => new Blob(['mp4'], { type: 'video/mp4' })),
}));
vi.mock('../video/music.js', async (importOriginal) => ({
  ...(await importOriginal()),
  canMakeMusic: vi.fn(() => false),
}));

const gemini = {
  provider: 'GEMINI',
  slug: 'gemini',
  name: 'Google Gemini',
  configured: true,
  enabled: true,
  status: 'VALID',
  defaultModel: 'gemini-3.5-flash-lite',
};
const status = ({ providers = [gemini], images } = {}) => ({
  mode: 'LIVE',
  enabled: true,
  simulated: false,
  reason: null,
  message: null,
  limits: { maxOutputTokens: 8192 },
  providers,
  images: images ?? { available: true, provider: 'CLOUDFLARE', free: true, aspectRatios: ['1:1'] },
});
const SCENES = {
  headline: 'Your dream villa in Kota',
  cta: 'Book a site visit',
  scenes: [
    { picture: 'A wide drone view of white villas at golden hour', label: 'Welcome home' },
    { picture: 'The clubhouse pool at dusk with warm lights', label: 'Clubhouse and pool' },
    { picture: 'The gated entrance at night, softly lit', label: 'Safe and gated' },
  ],
  provider: 'GEMINI',
  model: 'gemini-3.5-flash-lite',
  simulated: false,
};
const picture = (n) => ({
  media: {
    id: `ai${n}`.padEnd(24, '0'),
    kind: 'IMAGE',
    fileName: `ai-image-${n}.jpg`,
    url: `/api/v1/storage/objects/ai${n}.jpg?expires=1&signature=s`,
  },
  provider: 'CLOUDFLARE',
  free: true,
});

beforeEach(() => setAccessToken('test-token'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderButton({ routes = {}, ...options } = {}) {
  let made = 0;
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, status(options)),
    [`POST ${BASE}/ai/assist/video-scenes`]: () => jsonResponse(200, SCENES),
    [`POST ${BASE}/ai/assist/image`]: () => jsonResponse(200, picture((made += 1))),
    ...routes,
  });
  const onAddFiles = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WorkspaceProvider
        workspace={{ ...workspace('EDITOR'), brandKit: { imageStyle: 'Golden light' } }}
      >
        <AiVideoButton
          onAddFiles={onAddFiles}
          caption="Luxury villas in Kota 🏡 Book your site visit today!"
          pageName="Royal Prime"
        />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, onAddFiles };
}

const bodies = (mock, key) =>
  mock.calls.filter((c) => c.key === key).map((c) => JSON.parse(c.init.body));

describe('AI video helpers', () => {
  it('offers 3 to 6 scenes and picks a picture shape the server makes', () => {
    expect(SCENE_COUNTS).toEqual([3, 4, 5, 6]);
    expect(roughSeconds(4)).toBe(15);
    expect(pictureRatioFor('tall', ['1:1'])).toBe('1:1');
    expect(pictureRatioFor('tall', ['1:1', '4:5', '16:9', '9:16'])).toBe('9:16');
    expect(pictureRatioFor('portrait', [])).toBe('4:5');
  });

  it('makes scenes from the idea when no AI writer can', () => {
    const plan = templateScenes('  Villas at sunset! ', 4);
    expect(plan.scenes).toHaveLength(4);
    expect(plan.scenes[0].picture).toMatch(/^Villas at sunset: a wide, inviting first view\./);
    expect(new Set(plan.scenes.map((s) => s.picture)).size).toBe(4);
    expect(templateScenes('Villas', 99).scenes).toHaveLength(6);
  });
});

describe('Make an AI video', () => {
  it('is offered only when AI pictures can be made', async () => {
    renderButton({ images: { available: false } });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Make an AI video' })).not.toBeInTheDocument();
  });

  it('plans the scenes, makes a picture of each and opens the editor with the AI text', async () => {
    const user = userEvent.setup();
    const { mock } = renderButton();
    await user.click(await screen.findByRole('button', { name: 'Make an AI video' }));
    const dialog = screen.getByRole('dialog', { name: 'Make an AI video' });
    expect(within(dialog).getByLabelText('What should the video show?')).toHaveValue(
      'Luxury villas in Kota Book your site visit today!',
    );
    await user.selectOptions(within(dialog).getByLabelText('Scenes'), '3');
    await user.click(within(dialog).getByRole('button', { name: 'Make the video' }));

    const editor = await screen.findByRole('dialog', { name: 'Your AI video' });
    expect(bodies(mock, `POST ${BASE}/ai/assist/video-scenes`)).toEqual([
      {
        idea: 'Luxury villas in Kota Book your site visit today!',
        caption: 'Luxury villas in Kota 🏡 Book your site visit today!',
        pageName: 'Royal Prime',
        scenes: 3,
        useBrandStyle: true,
      },
    ]);
    const images = bodies(mock, `POST ${BASE}/ai/assist/image`);
    expect(images.map((b) => b.description)).toEqual(SCENES.scenes.map((s) => s.picture));
    expect(images[0]).toMatchObject({ aspectRatio: '1:1', enhance: false, useBrandStyle: true });

    // The editor starts with the AI's labels and headline; nothing to replace in the post.
    expect(within(editor).getByLabelText('Label for photo 1')).toHaveValue('Welcome home');
    expect(within(editor).getByLabelText('Label for photo 3')).toHaveValue('Safe and gated');
    expect(within(editor).getByDisplayValue('Your dream villa in Kota')).toBeInTheDocument();
    expect(within(editor).queryByText(/Replace these photos/)).not.toBeInTheDocument();
  }, 30_000);

  it('offers to go on without AI writing when planning fails, and stops at the picture limit', async () => {
    const user = userEvent.setup();
    let made = 0;
    const { mock } = renderButton({
      routes: {
        [`POST ${BASE}/ai/assist/video-scenes`]: () =>
          jsonResponse(502, {
            error: { code: 'AI_PROVIDER_ERROR', message: 'Google Gemini did not answer in time.' },
          }),
        [`POST ${BASE}/ai/assist/image`]: () =>
          (made += 1) === 1
            ? jsonResponse(200, picture(1))
            : jsonResponse(429, { error: { code: 'DAILY_IMAGE_LIMIT', message: 'Limit reached' } }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Make an AI video' }));
    const dialog = screen.getByRole('dialog', { name: 'Make an AI video' });
    await user.click(within(dialog).getByRole('button', { name: 'Make the video' }));
    expect(await within(dialog).findByText(/did not answer in time/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Make it without AI writing' }));
    expect(
      await within(dialog).findByText(/Only 1 of 4 pictures could be made/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Today’s AI picture limit is reached.')).toBeInTheDocument();
    // The limit stops the run: two picture requests, not four.
    const images = bodies(mock, `POST ${BASE}/ai/assist/image`);
    expect(images).toHaveLength(2);
    expect(images[0].description).toMatch(/: a wide, inviting first view\./);
  }, 30_000);
});
