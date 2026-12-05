import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { BrandStampButton } from './BrandStampButton.jsx';
import { workspace } from './fixtures.js';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock('./stamp.js', async (importOriginal) => ({
  ...(await importOriginal()),
  stampedFile: vi.fn(async (_source, _kit, name) => new File(['x'], `${name}-branded.jpg`)),
}));

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';
const item = (id, overrides = {}) => ({
  id,
  kind: 'IMAGE',
  fileName: `${id}.jpg`,
  previewUrl: `blob:${id}`,
  ...overrides,
});

function renderButton(items, brandKit = { logo: LOGO }) {
  const media = { getFile: vi.fn(() => null), removeMedia: vi.fn() };
  const onAddFiles = vi.fn();
  render(
    <WorkspaceProvider workspace={{ ...workspace('EDITOR'), brandKit }}>
      <BrandStampButton items={items} media={media} onAddFiles={onAddFiles} />
    </WorkspaceProvider>,
  );
  return { media, onAddFiles };
}

describe('Add my logo to photos', () => {
  it('stamps each photo once, replaces the originals and leaves videos alone', async () => {
    const { media, onAddFiles } = renderButton([
      item('a'),
      item('b'),
      item('v', { kind: 'VIDEO', fileName: 'v.mp4' }),
      item('done', { fileName: 'done-branded.jpg' }),
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Add my logo to 2 photos' }));
    await waitFor(() => expect(onAddFiles).toHaveBeenCalled());
    expect(media.removeMedia.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
    expect(onAddFiles.mock.calls[0][0]).toHaveLength(2);
  });

  it('is not offered without a logo or frame, or without photos to stamp', () => {
    renderButton([item('a')], {});
    expect(screen.queryByRole('button')).toBeNull();
  });
});
