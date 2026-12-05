// The Brand kit page, with the API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import BrandKitPage from './BrandKitPage.jsx';
import { workspace } from './fixtures.js';

// jsdom has no canvas: the crop itself is checked in logoCrop.test.js.
vi.mock('./logoCrop.js', async (importOriginal) => ({
  ...(await importOriginal()),
  cropToDataUrl: vi.fn(() => 'data:image/png;base64,Y3JvcHBlZA=='),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

beforeEach(() => setAccessToken('test-token'));
afterEach(() => vi.unstubAllGlobals());

function renderCard({ role = 'OWNER', brandKit } = {}) {
  const ws = { ...workspace(role), ...(brandKit ? { brandKit } : {}) };
  const mock = mockFetch({
    'PATCH /workspaces/w1': (req) =>
      jsonResponse(200, { workspace: { ...ws, brandKit: JSON.parse(req.init.body).brandKit } }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={ws}>
        <BrandKitPage />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return mock;
}

describe('brand kit', () => {
  it('saves a signature style picked from the ideas, a colour and the brand voice', async () => {
    const user = userEvent.setup();
    const mock = renderCard();
    const save = screen.getByRole('button', { name: 'Save brand kit' });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Plain cream background' }));
    expect(screen.getByLabelText('Signature style and background')).toHaveValue(
      'Plain cream background, soft warm daylight, minimal and clean, lots of empty space',
    );
    await user.click(screen.getByRole('button', { name: /Add colour/ }));
    await user.type(screen.getByLabelText('Tone of voice'), 'Warm and friendly');
    await user.click(save);
    await waitFor(() => expect(mock.count('PATCH /workspaces/w1')).toBe(1));
    const sent = JSON.parse(mock.calls.find((c) => c.key === 'PATCH /workspaces/w1').init.body);
    expect(sent).toEqual({
      brandKit: {
        description: '',
        voice: 'Warm and friendly',
        avoid: '',
        imageStyle:
          'Plain cream background, soft warm daylight, minimal and clean, lots of empty space',
        colors: ['#6366F1'],
        consistentLook: true,
        logo: '',
        logoPosition: 'bottom-right',
        logoSize: 'medium',
        frame: false,
      },
    });
  });

  it('shows the saved kit, read-only for editors', () => {
    renderCard({
      role: 'EDITOR',
      brandKit: { imageStyle: 'Dark background', colors: ['#111111'], voice: 'Calm' },
    });
    expect(screen.getByLabelText('Signature style and background')).toHaveValue('Dark background');
    expect(screen.getByLabelText('Signature style and background')).toBeDisabled();
    expect(screen.getByLabelText('Brand colour 1')).toHaveValue('#111111');
    expect(screen.queryByRole('button', { name: 'Save brand kit' })).toBeNull();
  });

  it('adds and changes colours by typing their code', async () => {
    const user = userEvent.setup();
    const mock = renderCard();
    await user.type(screen.getByLabelText('New colour code'), 'zz');
    await user.click(screen.getByRole('button', { name: /Add colour/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('Type a colour like');
    await user.clear(screen.getByLabelText('New colour code'));
    await user.type(screen.getByLabelText('New colour code'), '1a2b3c{Enter}');
    expect(screen.getByLabelText('Brand colour 1')).toHaveValue('#1a2b3c');
    await user.type(screen.getByLabelText('New colour code'), 'rgb(255, 0, 0){Enter}');
    expect(screen.getByLabelText('Colour code 2')).toHaveValue('#FF0000');
    const code = screen.getByLabelText('Colour code 1');
    await user.clear(code);
    await user.type(code, '#abc');
    await user.tab();
    expect(screen.getByLabelText('Colour code 1')).toHaveValue('#AABBCC');
    await user.click(screen.getByRole('button', { name: 'Save brand kit' }));
    await waitFor(() => expect(mock.count('PATCH /workspaces/w1')).toBe(1));
    const sent = JSON.parse(mock.calls.find((c) => c.key === 'PATCH /workspaces/w1').init.body);
    expect(sent.brandKit.colors).toEqual(['#AABBCC', '#FF0000']);
  });

  it('crops a new logo in a preview before using it, and refuses a huge file', async () => {
    const user = userEvent.setup();
    const mock = renderCard();
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'logo.png', {
      type: 'image/png',
    });
    await user.upload(screen.getByLabelText('Logo file'), big);
    expect(
      screen.getByText('The picture is larger than 10 MB. Use a smaller version of it.'),
    ).toBeInTheDocument();
    const small = new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Logo file'), small);
    const dialog = await screen.findByRole('dialog', { name: 'Crop your logo' });
    expect(dialog).toBeInTheDocument();
    const use = screen.getByRole('button', { name: 'Use this logo' });
    expect(use).toBeDisabled();
    fireEvent.load(screen.getByAltText('Logo being cropped'));
    await user.click(screen.getByRole('radio', { name: 'Square' }));
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    await user.click(use);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('img', { name: 'Your logo' })).toHaveAttribute(
      'src',
      'data:image/png;base64,Y3JvcHBlZA==',
    );
    expect(screen.getByRole('button', { name: /Crop or move/ })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Logo position'), 'top-left');
    await user.click(screen.getByRole('button', { name: 'Save brand kit' }));
    await waitFor(() => expect(mock.count('PATCH /workspaces/w1')).toBe(1));
    const sent = JSON.parse(mock.calls.find((c) => c.key === 'PATCH /workspaces/w1').init.body);
    expect(sent.brandKit.logo).toBe('data:image/png;base64,Y3JvcHBlZA==');
    expect(sent.brandKit.logoPosition).toBe('top-left');
  });

  it('keeps the old logo when cropping is cancelled', async () => {
    const user = userEvent.setup();
    renderCard({ brandKit: { logo: 'data:image/png;base64,b2xk' } });
    await user.click(screen.getByRole('button', { name: /Crop or move/ }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('img', { name: 'Your logo' })).toHaveAttribute(
      'src',
      'data:image/png;base64,b2xk',
    );
    expect(screen.getByRole('button', { name: 'Save brand kit' })).toBeDisabled();
  });
});
