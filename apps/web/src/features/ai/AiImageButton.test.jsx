// "Create image with AI" in the composer, with the API mocked by fetch (no server, no Google).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { AiImageButton } from './AiImageButton.jsx';
import { BASE, workspace } from './fixtures.js';
import { posterFile } from './poster.js';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock('./stamp.js', async (importOriginal) => ({
  ...(await importOriginal()),
  stampedFile: vi.fn(async () => new File(['x'], 'ai-branded.jpg', { type: 'image/jpeg' })),
}));
// jsdom has no canvas: the drawing itself is checked in a real browser.
vi.mock('./poster.js', async (importOriginal) => ({
  ...(await importOriginal()),
  posterBlob: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
  posterFile: vi.fn(async () => new File(['x'], 'ai-poster.jpg', { type: 'image/jpeg' })),
}));

const MEDIA_ID = 'f'.repeat(24);
const gemini = {
  provider: 'GEMINI',
  slug: 'gemini',
  name: 'Google Gemini',
  configured: true,
  enabled: true,
  status: 'VALID',
  defaultModel: 'gemini-3.5-flash',
};
const GEMINI_IMAGES = {
  available: true,
  provider: 'GEMINI',
  free: false,
  aspectRatios: ['1:1', '4:5', '16:9', '9:16'],
};
const status = (providers = [gemini], images = GEMINI_IMAGES) => ({
  mode: 'LIVE',
  enabled: true,
  simulated: false,
  reason: null,
  message: null,
  limits: { maxOutputTokens: 8192 },
  providers,
  images,
});

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function renderButton({
  providers,
  images,
  media = [],
  role = 'EDITOR',
  brandKit,
  onAddFiles = vi.fn(),
  answer = {},
  extra = {},
} = {}) {
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, status(providers, images)),
    [`POST ${BASE}/ai/assist/image`]: () =>
      jsonResponse(201, {
        media: {
          id: MEDIA_ID,
          kind: 'IMAGE',
          status: 'READY',
          fileName: 'ai-image-2026-12-04.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 120000,
          width: 1024,
          height: 1280,
          url: 'https://cdn.example.test/ai.jpg',
          thumbnailUrl: 'https://cdn.example.test/ai.jpg',
          aiGenerated: { provider: 'GEMINI', simulated: false },
        },
        provider: 'GEMINI',
        model: 'gemini-3.1-flash-lite-image',
        simulated: false,
        remainingToday: 29,
        enhancedDescription: null,
        ...answer,
      }),
  });
  const dispatch = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider
        workspace={{ ...workspace(role), ...(brandKit ? { brandKit } : {}), ...extra }}
      >
        <AiImageButton
          state={{ caption: 'Fresh croissants today', media }}
          dispatch={dispatch}
          pageName="Acme Bakery"
          mediaMax={20}
          onAddFiles={onAddFiles}
        />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { mock, dispatch, onAddFiles };
}

describe('Create image with AI', () => {
  it('creates an image only on request, shows it, and adds it to the post when chosen', async () => {
    const user = userEvent.setup();
    const { mock, dispatch } = renderButton();
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    expect(within(dialog).getByRole('button', { name: /Create image/ })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: 'Use my caption as the idea' }));
    expect(within(dialog).getByLabelText('Describe the picture')).toHaveValue(
      'Fresh croissants today',
    );
    await user.click(within(dialog).getByRole('radio', { name: /Portrait/ }));
    // The plain picture, without text on it.
    await user.click(within(dialog).getByRole('checkbox', { name: /Put text on the picture/ }));
    expect(mock.count(`POST ${BASE}/ai/assist/image`)).toBe(0);
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));

    const img = await within(dialog).findByRole('img', { name: /Created with AI/ });
    expect(img).toHaveAttribute('src', 'https://cdn.example.test/ai.jpg');
    expect(dialog).toHaveTextContent('1024 × 1280 · 29 more AI images allowed today');
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/image`).init.body),
    ).toEqual({
      description: 'Fresh croissants today',
      aspectRatio: '4:5',
      caption: 'Fresh croissants today',
      pageName: 'Acme Bakery',
      // No brand kit in this workspace: nothing to apply.
      useBrandStyle: false,
      // Gemini is ready to write, so the idea is written out in detail first (on by default).
      enhance: true,
    });
    expect(dispatch).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: /Add to post/ }));
    const [action] = dispatch.mock.calls[0];
    expect(action.type).toBe('media/add');
    expect(action.items[0]).toMatchObject({
      id: `remote_${MEDIA_ID}`,
      kind: 'IMAGE',
      width: 1024,
      height: 1280,
      previewUrl: 'https://cdn.example.test/ai.jpg',
      upload: { status: 'UPLOADED', mediaId: MEDIA_ID },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('explains that a Gemini key is needed, and is off when the post is full', async () => {
    renderButton({
      providers: [{ ...gemini, configured: false }],
      images: { ...GEMINI_IMAGES, available: false },
      role: 'OWNER',
    });
    expect(await screen.findByRole('button', { name: 'Create image with AI' })).toBeDisabled();
    expect(
      screen.getByText('Needs a Google Gemini key in Settings › AI providers.'),
    ).toBeInTheDocument();
  });

  it('with ChatGPT pictures: every shape, follows the picture designs unless switched off', async () => {
    const user = userEvent.setup();
    const { mock } = renderButton({
      images: {
        available: true,
        provider: 'OPENAI',
        free: false,
        aspectRatios: ['1:1', '4:5', '16:9', '9:16'],
        designs: 2,
        quality: 'medium',
      },
      answer: { provider: 'OPENAI', model: 'gpt-image-2.6-sunburst', designsUsed: 2 },
    });
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    expect(dialog).toHaveTextContent('ChatGPT (OpenAI) creates it');
    expect(within(dialog).getAllByRole('radio')).toHaveLength(4);
    const follow = within(dialog).getByRole('checkbox', {
      name: /Follow my picture designs \(2\)/,
    });
    expect(follow).toBeChecked();
    expect(dialog).toHaveTextContent('your 2 picture designs');
    expect(dialog).toHaveTextContent('OpenAI bills your account for each picture.');

    await user.type(within(dialog).getByLabelText('Describe the picture'), 'A villa garden');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));
    await within(dialog).findByRole('img', { name: /Created with AI/ });
    expect(dialog).toHaveTextContent('Made with ChatGPT · Follows 2 designs');
    const bodies = () =>
      mock.calls
        .filter((c) => c.key === `POST ${BASE}/ai/assist/image`)
        .map((c) => JSON.parse(c.init.body));
    expect(bodies()[0].followDesigns).toBe(true);

    await user.click(follow);
    expect(dialog).not.toHaveTextContent('your 2 picture designs');
    await user.click(within(dialog).getByRole('button', { name: /Create another/ }));
    await waitFor(() => expect(bodies()).toHaveLength(2));
    expect(bodies()[1].followDesigns).toBe(false);
  });

  it('says what ChatGPT pictures need when the OpenAI key is off', async () => {
    renderButton({
      images: {
        available: false,
        provider: 'OPENAI',
        free: false,
        aspectRatios: ['1:1'],
        designs: 0,
      },
      role: 'OWNER',
    });
    expect(await screen.findByRole('button', { name: 'Create image with AI' })).toBeDisabled();
    expect(
      screen.getByText(
        'ChatGPT pictures need your OpenAI key switched on in Settings › AI providers.',
      ),
    ).toBeInTheDocument();
  });

  it('is disabled when the post already has the most files', async () => {
    renderButton({ media: Array.from({ length: 20 }, (_, i) => ({ id: `m${i}` })) });
    expect(await screen.findByRole('button', { name: 'Create image with AI' })).toBeDisabled();
    expect(screen.getByText('This post already has the most files allowed.')).toBeInTheDocument();
  });

  it('with the free service: square only, said to be free, no shape choice', async () => {
    const user = userEvent.setup();
    const { mock } = renderButton({
      images: { available: true, provider: 'CLOUDFLARE', free: true, aspectRatios: ['1:1'] },
    });
    expect(await screen.findByText('Free, square images.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    expect(dialog).toHaveTextContent('Cloudflare Workers AI creates it');
    expect(within(dialog).queryByRole('radio')).toBeNull();
    await user.type(within(dialog).getByLabelText('Describe the picture'), 'A cake on a table');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));
    await within(dialog).findByRole('img', { name: /Created with AI/ });
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/image`).init.body)
        .aspectRatio,
    ).toBe('1:1');
  });

  it('lets AI write the idea out in detail, shows what it wrote and the model, and can be switched off', async () => {
    const user = userEvent.setup();
    const detailed =
      'A close-up product photo of a chocolate cake on a marble counter, soft window light.';
    const { mock } = renderButton({
      images: { available: true, provider: 'CLOUDFLARE', free: true, aspectRatios: ['1:1'] },
      answer: {
        provider: 'CLOUDFLARE',
        model: '@cf/black-forest-labs/flux-2-klein-4b',
        enhancedDescription: detailed,
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    const improve = within(dialog).getByRole('checkbox', { name: /Let AI improve my description/ });
    expect(improve).toBeChecked();
    expect(dialog).toHaveTextContent('Google Gemini writes your idea out in detail');
    expect(dialog).toHaveTextContent('Sent to Google Gemini and Cloudflare Workers AI');
    await user.type(within(dialog).getByLabelText('Describe the picture'), 'cake');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));
    await within(dialog).findByRole('img', { name: /Created with AI/ });
    expect(within(dialog).getByText('AI improved your description')).toBeInTheDocument();
    expect(within(dialog).getByText(detailed)).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Made with FLUX.2');
    await user.click(within(dialog).getByRole('button', { name: 'Edit this description' }));
    expect(within(dialog).getByLabelText('Describe the picture')).toHaveValue(detailed);

    await user.click(improve);
    expect(dialog).toHaveTextContent('Sent to Cloudflare Workers AI: your description');
    await user.click(within(dialog).getByRole('button', { name: /Create another/ }));
    await waitFor(() => expect(mock.count(`POST ${BASE}/ai/assist/image`)).toBe(2));
    const bodies = mock.calls
      .filter((c) => c.key === `POST ${BASE}/ai/assist/image`)
      .map((c) => JSON.parse(c.init.body));
    expect(bodies.map((b) => b.enhance)).toEqual([true, false]);
  });

  it('offers no description help when no AI writer is ready', async () => {
    const user = userEvent.setup();
    const { mock } = renderButton({
      providers: [{ ...gemini, defaultModel: null }],
      images: { available: true, provider: 'CLOUDFLARE', free: true, aspectRatios: ['1:1'] },
    });
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    expect(within(dialog).queryByRole('checkbox', { name: /Let AI improve/ })).toBeNull();
    await user.type(within(dialog).getByLabelText('Describe the picture'), 'A cake');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));
    await within(dialog).findByRole('img', { name: /Created with AI/ });
    expect(within(dialog).queryByText('AI improved your description')).toBeNull();
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/image`).init.body)
        .enhance,
    ).toBe(false);
  });

  it('uses the brand style by default, and can leave it out for one image', async () => {
    const user = userEvent.setup();
    const { mock } = renderButton({
      brandKit: { imageStyle: 'Plain cream background', colors: ['#F5E6D3'] },
    });
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    const box = within(dialog).getByRole('checkbox', { name: /Use my brand style/ });
    expect(box).toBeChecked();
    expect(dialog).toHaveTextContent('Plain cream background · #F5E6D3');
    await user.type(within(dialog).getByLabelText('Describe the picture'), 'A cake on a plate');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));
    await within(dialog).findByRole('img', { name: /Created with AI/ });
    const bodies = () =>
      mock.calls
        .filter((c) => c.key === `POST ${BASE}/ai/assist/image`)
        .map((c) => JSON.parse(c.init.body));
    expect(bodies()[0].useBrandStyle).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'Create image with AI' }));
    const again = await screen.findByRole('dialog', { name: 'Create image with AI' });
    await user.click(within(again).getByRole('checkbox', { name: /Use my brand style/ }));
    await user.type(within(again).getByLabelText('Describe the picture'), 'A cake on a plate');
    await user.click(within(again).getByRole('button', { name: /Create image/ }));
    await within(again).findByRole('img', { name: /Created with AI/ });
    expect(bodies()[1].useBrandStyle).toBe(false);
  });

  it('adds the image with my logo stamped on, as a new upload', async () => {
    const user = userEvent.setup();
    const { dispatch, onAddFiles } = renderButton({
      brandKit: { logo: 'data:image/png;base64,iVBORw0KGgo=', frame: false },
    });
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    expect(within(dialog).getByRole('checkbox', { name: /Add my logo/ })).toBeChecked();
    await user.click(within(dialog).getByRole('checkbox', { name: /Put text on the picture/ }));
    await user.type(within(dialog).getByLabelText('Describe the picture'), 'A cake on a plate');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));
    await within(dialog).findByRole('img', { name: /Created with AI/ });
    await user.click(within(dialog).getByRole('button', { name: /Add to post/ }));
    await waitFor(() => expect(onAddFiles).toHaveBeenCalled());
    expect(onAddFiles.mock.calls[0][0][0].name).toBe('ai-branded.jpg');
    // The unstamped server copy is not added as well.
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('puts the AI’s text on the picture: every word can be changed, in the chosen look', async () => {
    const user = userEvent.setup();
    const brandKit = { logo: 'data:image/png;base64,iVBORw0KGgo=', colors: ['#C8102E'] };
    const { mock, dispatch, onAddFiles } = renderButton({
      brandKit,
      answer: {
        poster: {
          headline: 'Fresh Croissants Daily',
          subline: 'Baked every morning',
          badge: 'NEW',
          cta: 'Order now',
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    const box = within(dialog).getByRole('checkbox', { name: /Put text on the picture/ });
    expect(box).toBeChecked();
    expect(box.closest('label')).toHaveTextContent('written by Google Gemini');
    await user.type(within(dialog).getByLabelText('Describe the picture'), 'croissants');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));

    const headline = await within(dialog).findByLabelText('Headline');
    expect(headline).toHaveValue('Fresh Croissants Daily');
    expect(within(dialog).getByLabelText('Second line')).toHaveValue('Baked every morning');
    expect(within(dialog).getByLabelText('Label')).toHaveValue('NEW');
    expect(within(dialog).getByLabelText('Button text')).toHaveValue('Order now');
    expect(within(dialog).getByRole('img', { name: /Created with AI/ })).toBeInTheDocument();
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/image`).init.body).poster,
    ).toBe(true);

    await user.clear(headline);
    await user.type(headline, 'Hot croissants');
    await user.click(within(dialog).getByRole('radio', { name: /Card/ }));
    await user.click(within(dialog).getByRole('button', { name: /Add to post/ }));
    await waitFor(() => expect(onAddFiles).toHaveBeenCalled());
    expect(posterFile).toHaveBeenLastCalledWith(
      'https://cdn.example.test/ai.jpg',
      {
        text: {
          headline: 'Hot croissants',
          subline: 'Baked every morning',
          badge: 'NEW',
          cta: 'Order now',
        },
        style: 'card',
        kit: brandKit,
        withLogo: true,
        // Only the luxury look draws these.
        details: { registration: '', contact: '' },
      },
      'ai-image-2026-12-04.jpg',
    );
    expect(onAddFiles.mock.calls[0][0][0].name).toBe('ai-poster.jpg');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('starts from the caption without the AI’s text, and adds the plain picture without a headline', async () => {
    const user = userEvent.setup();
    posterFile.mockClear();
    const { mock, dispatch, onAddFiles } = renderButton({
      providers: [{ ...gemini, defaultModel: null }],
      images: { available: true, provider: 'CLOUDFLARE', free: true, aspectRatios: ['1:1'] },
    });
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    expect(
      within(dialog)
        .getByRole('checkbox', { name: /Put text on the picture/ })
        .closest('label'),
    ).toHaveTextContent('made from your caption');
    await user.type(within(dialog).getByLabelText('Describe the picture'), 'croissants');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));
    const headline = await within(dialog).findByLabelText('Headline');
    expect(headline).toHaveValue('Fresh croissants today');
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/image`).init.body),
    ).toMatchObject({ enhance: false, poster: true });

    await user.clear(headline);
    expect(within(dialog).getByText('Write a headline to put text on the picture.')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: /Add to post/ }));
    await waitFor(() => expect(dispatch).toHaveBeenCalled());
    expect(posterFile).not.toHaveBeenCalled();
    expect(onAddFiles).not.toHaveBeenCalled();
  });

  it('luxury look: chosen before the picture is made, remembered, with the saved property details', async () => {
    const user = userEvent.setup();
    posterFile.mockClear();
    const { mock, onAddFiles } = renderButton({
      extra: {
        brandKit: { location: 'Manpura, Kota' },
        propertyPoster: { registration: 'RAJ/P/2026/0001', phone: '+91 90000 00000', address: '' },
      },
      answer: {
        poster: { headline: 'Your Royal Home', subline: '', badge: '', cta: 'Book a site visit' },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Create image with AI' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create image with AI' });
    const look = within(dialog).getByLabelText('Look of the text');
    expect(look).toHaveValue('bold');
    await user.selectOptions(look, 'luxury');
    await user.type(within(dialog).getByLabelText('Describe the picture'), 'modern villa');
    await user.click(within(dialog).getByRole('button', { name: /Create image/ }));
    await within(dialog).findByLabelText('Headline', { exact: true });
    expect(
      JSON.parse(mock.calls.find((c) => c.key === `POST ${BASE}/ai/assist/image`).init.body),
    ).toMatchObject({ poster: true, posterStyle: 'luxury' });
    // Picked once: the editor shows it, with the details from the Property poster and brand kit.
    expect(within(dialog).getByRole('radio', { name: /Luxury/ })).toBeChecked();
    expect(within(dialog).getByLabelText('Registration number (top right)')).toHaveValue(
      'RAJ/P/2026/0001',
    );
    const contact = within(dialog).getByLabelText('Phone and address (bottom)');
    expect(contact).toHaveValue('+91 90000 00000 | Manpura, Kota');
    await user.clear(contact);
    await user.type(contact, 'Call 90000 00000');
    await user.click(within(dialog).getByRole('button', { name: /Add to post/ }));
    await waitFor(() => expect(onAddFiles).toHaveBeenCalled());
    expect(posterFile.mock.calls[0][1]).toMatchObject({
      style: 'luxury',
      details: { registration: 'RAJ/P/2026/0001', contact: 'Call 90000 00000' },
    });

    // Next time the same look is offered first.
    await user.click(screen.getByRole('button', { name: 'Create image with AI' }));
    const again = await screen.findByRole('dialog', { name: 'Create image with AI' });
    expect(within(again).getByLabelText('Look of the text')).toHaveValue('luxury');
  });
});
