// Settings › Brand kit, with the API mocked by fetch.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BrandKitSettings } from './BrandKitSettings.jsx';
import { workspace } from './fixtures.js';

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
        <BrandKitSettings />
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

  it('takes a small PNG logo and refuses one that is too large', async () => {
    const user = userEvent.setup();
    const mock = renderCard();
    const big = new File([new Uint8Array(101 * 1024)], 'logo.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Logo file'), big);
    expect(
      screen.getByText('The logo is larger than 100 KB. Use a smaller version of it.'),
    ).toBeInTheDocument();
    const small = new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Logo file'), small);
    expect(await screen.findByRole('img', { name: 'Your logo' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Logo position'), 'top-left');
    await user.click(screen.getByRole('button', { name: 'Save brand kit' }));
    await waitFor(() => expect(mock.count('PATCH /workspaces/w1')).toBe(1));
    const sent = JSON.parse(mock.calls.find((c) => c.key === 'PATCH /workspaces/w1').init.body);
    expect(sent.brandKit.logo).toMatch(/^data:image\/png;base64,/);
    expect(sent.brandKit.logoPosition).toBe('top-left');
  });
});
