// "Text on a picture": the layout maths, and the dialog in the composer. Drawing needs a real
// canvas (not in jsdom), so the dialog test uses a stand-in for it.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { workspace } from './fixtures.js';
import { TextOnPictureButton } from './TextOnPictureButton.jsx';
import { overlayLayout, overlayName, textColorFor, wrapText } from './textOverlay.js';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./textOverlay.js', async (importOriginal) => ({
  ...(await importOriginal()),
  textOverlayImage: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
  textOverlayFile: vi.fn(
    async (_src, _opts, name) => new File(['x'], `${name}-text.jpg`, { type: 'image/jpeg' }),
  ),
}));

// About half the font size per character, like a real sans-serif font.
const measureAt = (text, size) => text.length * size * 0.55;

afterEach(() => vi.clearAllMocks());

describe('text layout', () => {
  it('wraps words into lines that fit', () => {
    expect(wrapText('50% OFF this weekend only', 100, (s) => s.length * 10)).toEqual([
      '50% OFF',
      'this',
      'weekend',
      'only',
    ]);
    expect(wrapText('  ', 100, () => 1)).toEqual([]);
  });

  it('uses the biggest size that fits in two lines, on a bar or a centred badge', () => {
    const short = overlayLayout({
      width: 1000,
      height: 1000,
      text: 'SALE',
      layout: 'bottom',
      measureAt,
    });
    expect(short.fontSize).toBe(85);
    expect(short.lines).toEqual(['SALE']);
    expect(short.box).toEqual({ x: 0, y: 1000 - short.box.h, w: 1000, h: short.box.h });

    const long = overlayLayout({
      width: 1000,
      height: 1000,
      text: '50% OFF on all cakes this weekend in our Pune shop',
      layout: 'top',
      measureAt,
    });
    expect(long.lines).toHaveLength(2);
    expect(long.fontSize).toBeLessThan(85);
    expect(long.box.y).toBe(0);
    expect(long.lines.every((l) => measureAt(l, long.fontSize) <= 1000 - 2 * 45)).toBe(true);

    const badge = overlayLayout({
      width: 1000,
      height: 800,
      text: 'New!',
      layout: 'center',
      measureAt,
    });
    expect(badge.radius).toBeGreaterThan(0);
    expect(badge.box.x + badge.box.w / 2).toBeCloseTo(500, 0);
    expect(badge.box.y + badge.box.h / 2).toBeCloseTo(400, 0);
  });

  it('names files and picks readable text colours', () => {
    expect(overlayName('cake.png')).toBe('cake-text.jpg');
    expect(textColorFor('#111827')).toBe('#ffffff');
    expect(textColorFor('#ffffff')).toBe('#111827');
    expect(textColorFor('#fde047')).toBe('#111827');
  });
});

describe('Add text to a picture', () => {
  it('puts the text on the chosen picture and replaces it in the post', async () => {
    const user = userEvent.setup();
    const media = {
      getFile: vi.fn(() => new File(['p'], 'a.jpg', { type: 'image/jpeg' })),
      removeMedia: vi.fn(),
    };
    const onAddFiles = vi.fn();
    const items = [
      { id: 'm1', kind: 'IMAGE', fileName: 'cake.jpg', previewUrl: 'blob:1' },
      { id: 'm2', kind: 'IMAGE', fileName: 'shop.jpg', previewUrl: 'blob:2' },
      { id: 'v1', kind: 'VIDEO', fileName: 'clip.mp4', previewUrl: 'blob:3' },
    ];
    render(
      <WorkspaceProvider workspace={{ ...workspace('EDITOR'), brandKit: { colors: ['#E11D48'] } }}>
        <TextOnPictureButton items={items} media={media} onAddFiles={onAddFiles} />
      </WorkspaceProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Add text to a picture' }));
    const dialog = await screen.findByRole('dialog', { name: 'Text on a picture' });
    // Videos are not offered.
    expect(within(dialog).getAllByRole('button', { name: /^Picture \d/ })).toHaveLength(2);
    await user.click(within(dialog).getByRole('button', { name: 'Picture 2: shop.jpg' }));
    const put = within(dialog).getByRole('button', { name: 'Put the text on the picture' });
    expect(put).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Text'), '50% OFF');
    await user.click(within(dialog).getByRole('radio', { name: 'Top bar' }));
    // The brand colour comes first and is chosen.
    expect(within(dialog).getByRole('button', { name: 'Colour #E11D48' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      await within(dialog).findByAltText('Preview with the text: 50% OFF'),
    ).toBeInTheDocument();
    await user.click(put);
    await waitFor(() => expect(onAddFiles).toHaveBeenCalledOnce());
    expect(media.removeMedia).toHaveBeenCalledWith('m2');
    const { textOverlayFile } = await import('./textOverlay.js');
    expect(textOverlayFile.mock.calls[0][1]).toEqual({
      text: '50% OFF',
      layout: 'top',
      background: '#E11D48',
      color: '#ffffff',
    });
  });

  it('is not shown without pictures or uploads', () => {
    const { container } = render(
      <WorkspaceProvider workspace={workspace('EDITOR')}>
        <TextOnPictureButton items={[]} media={{}} onAddFiles={vi.fn()} />
      </WorkspaceProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
