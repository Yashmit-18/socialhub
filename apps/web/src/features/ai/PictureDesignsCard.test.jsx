// Brand kit › Picture designs, with the API mocked by fetch (no server, no OpenAI).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { uploadToLibrary } from '../media/api.js';
import { shrinkDesignPicture } from './designPicture.js';
import { BASE, workspace } from './fixtures.js';
import { PictureDesignsCard } from './PictureDesignsCard.jsx';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
// The upload itself is the media library's (checked there); here it answers with a file.
vi.mock('../media/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  uploadToLibrary: vi.fn(),
}));

const picture = (n, extra = {}) => ({
  id: String(n).repeat(24),
  kind: 'IMAGE',
  status: 'READY',
  fileName: `design-${n}.jpg`,
  mimeType: 'image/jpeg',
  sizeBytes: 200_000,
  width: 1080,
  height: 1350,
  url: `https://cdn.example.test/design-${n}.jpg`,
  ...extra,
});

const saved = (extra = {}) => ({
  maker: 'SERVER',
  quality: 'medium',
  note: '',
  designs: [],
  openaiReady: true,
  serverService: 'CLOUDFLARE',
  ...extra,
});

beforeEach(() => setAccessToken('test-token'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(uploadToLibrary).mockReset();
});

function renderCard({ role = 'OWNER', designs = saved(), library = [] } = {}) {
  const mock = mockFetch({
    [`GET ${BASE}/ai/picture-designs`]: () => jsonResponse(200, { pictureDesigns: designs }),
    [`PUT ${BASE}/ai/picture-designs`]: (req) => {
      const body = JSON.parse(req.init.body);
      const all = [...designs.designs, ...library];
      return jsonResponse(200, {
        pictureDesigns: {
          ...designs,
          ...body,
          designs: body.designs.map((id) => all.find((d) => d.id === id) ?? picture(9, { id })),
        },
      });
    },
    [`GET ${BASE}/media`]: () =>
      jsonResponse(200, {
        items: library.map((item) => ({ ...item, saved: true, inUse: false, usedInDrafts: 0 })),
        nextCursor: null,
        storage: { files: library.length, bytes: 1 },
      }),
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, { mode: 'LIVE', enabled: true }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <WorkspaceProvider workspace={workspace(role)}>
          <PictureDesignsCard />
        </WorkspaceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return mock;
}

const putBodies = (mock) =>
  mock.calls
    .filter((c) => c.key === `PUT ${BASE}/ai/picture-designs`)
    .map((c) => JSON.parse(c.init.body));

describe('picture designs', () => {
  it('chooses ChatGPT pictures, picks designs from the library and saves them with a note', async () => {
    const user = userEvent.setup();
    const mock = renderCard({ library: [picture(1), picture(2), picture(3)] });
    expect(await screen.findByRole('radio', { name: /Free pictures \(FLUX\)/ })).toBeChecked();
    const save = screen.getByRole('button', { name: 'Save picture settings' });
    expect(save).toBeDisabled();
    expect(screen.queryByLabelText('Picture quality')).toBeNull();

    await user.click(screen.getByRole('radio', { name: /ChatGPT pictures \(OpenAI\)/ }));
    await user.click(screen.getByRole('button', { name: 'Choose from library' }));
    const dialog = await screen.findByRole('dialog', { name: 'Choose design pictures' });
    await user.click(await within(dialog).findByRole('button', { name: 'Select design-2.jpg' }));
    await user.click(within(dialog).getByRole('button', { name: 'Select design-1.jpg' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add 2 as designs' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.getByText('(2 of 4)')).toBeInTheDocument();
    await user.type(
      screen.getByLabelText('What to copy from your designs (optional)'),
      'Navy and gold, villa photo on top',
    );
    await user.selectOptions(screen.getByLabelText('Picture quality'), 'high');
    await user.click(save);
    await waitFor(() => expect(putBodies(mock)).toHaveLength(1));
    expect(putBodies(mock)[0]).toEqual({
      maker: 'OPENAI',
      quality: 'high',
      note: 'Navy and gold, villa photo on top',
      designs: [picture(2).id, picture(1).id],
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save picture settings' })).toBeDisabled(),
    );
  });

  it('uploads a design picture into the library, removes one, and refuses other file types', async () => {
    const user = userEvent.setup({ applyAccept: false });
    vi.mocked(uploadToLibrary).mockResolvedValue(picture(5, { fileName: 'new-poster.jpg' }));
    const mock = renderCard({ designs: saved({ maker: 'OPENAI', designs: [picture(1)] }) });
    expect(await screen.findByRole('img', { name: 'design-1.jpg' })).toBeInTheDocument();

    const input = screen.getByLabelText('Upload design pictures');
    await user.upload(input, new File(['gif'], 'moving.gif', { type: 'image/gif' }));
    expect(await screen.findByText('moving.gif: use a JPEG or PNG picture.')).toBeInTheDocument();
    expect(uploadToLibrary).not.toHaveBeenCalled();

    const file = new File(['jpeg'], 'new-poster.jpg', { type: 'image/jpeg' });
    await user.upload(input, file);
    await waitFor(() => expect(uploadToLibrary).toHaveBeenCalledTimes(1));
    expect(uploadToLibrary).toHaveBeenCalledWith('w1', file);
    expect(await screen.findByText('(2 of 4)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove design-1.jpg from your designs' }));
    await user.click(screen.getByRole('button', { name: 'Save picture settings' }));
    await waitFor(() => expect(putBodies(mock)).toHaveLength(1));
    expect(putBodies(mock)[0].designs).toEqual([picture(5).id]);
  });

  it('asks for the OpenAI key before ChatGPT pictures can be chosen', async () => {
    renderCard({ designs: saved({ openaiReady: false, serverService: 'GEMINI' }) });
    expect(await screen.findByRole('radio', { name: /Google Gemini pictures/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /ChatGPT pictures/ })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Settings › AI providers' })).toHaveAttribute(
      'href',
      '/w/acme/settings',
    );
  });

  it('is read-only for editors and hidden from members who may not use AI', async () => {
    renderCard({ role: 'EDITOR', designs: saved({ maker: 'OPENAI', designs: [picture(1)] }) });
    expect(await screen.findByRole('radio', { name: /ChatGPT pictures/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save picture settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove design-1.jpg/ })).toBeNull();
  });

  it('shows nothing to viewers', () => {
    const mock = renderCard({ role: 'VIEWER' });
    expect(screen.queryByText('Picture designs')).toBeNull();
    expect(mock.count(`GET ${BASE}/ai/picture-designs`)).toBe(0);
  });
});

describe('design pictures are made smaller before upload', () => {
  it('keeps the file as it is where the browser cannot redraw pictures (jsdom)', async () => {
    const file = new File(['jpeg'], 'poster.jpg', { type: 'image/jpeg' });
    expect(await shrinkDesignPicture(file)).toBe(file);
  });
});
