// "Design a picture": the layout maths, and the dialog in the composer. Drawing needs a real
// canvas (not in jsdom), so the dialog test uses a stand-in for it.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { workspace } from '../ai/fixtures.js';
import { DesignPostButton } from './DesignPostButton.jsx';
import {
  DESIGN_SIZES,
  DESIGN_TEMPLATES,
  designFileName,
  designLayout,
  fitText,
  shade,
  templateById,
} from './designTemplates.js';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./designTemplates.js', async (importOriginal) => ({
  ...(await importOriginal()),
  designBlob: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
  designFile: vi.fn(
    async ({ template }) => new File(['x'], `design-${template.id}.jpg`, { type: 'image/jpeg' }),
  ),
}));
vi.mock('../ai/stamp.js', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchImage: vi.fn(async () => new Blob(['p'], { type: 'image/jpeg' })),
}));

// About half the font size per character, like a real sans-serif font (bolder is wider).
const measureAt = (text, size, weight = 700) => text.length * size * (weight >= 800 ? 0.6 : 0.55);

afterEach(() => vi.clearAllMocks());

describe('design layout', () => {
  it('fits text at the biggest size that keeps it to the allowed lines, and cuts what never fits', () => {
    const short = fitText('SALE', {
      maxWidth: 900,
      maxLines: 3,
      largest: 180,
      smallest: 60,
      measureAt,
    });
    expect(short).toEqual({ fontSize: 180, lines: ['SALE'] });

    const long = fitText('A very long headline that needs a smaller size to fit', {
      maxWidth: 900,
      maxLines: 3,
      largest: 130,
      smallest: 60,
      measureAt,
    });
    expect(long.lines.length).toBeLessThanOrEqual(3);
    expect(long.fontSize).toBeLessThan(130);
    expect(long.lines.every((l) => measureAt(l, long.fontSize) <= 900)).toBe(true);

    const cut = fitText('word '.repeat(60), {
      maxWidth: 300,
      maxLines: 2,
      largest: 40,
      smallest: 30,
      measureAt,
    });
    expect(cut.fontSize).toBe(30);
    expect(cut.lines).toHaveLength(2);
    expect(cut.lines[1].endsWith('…')).toBe(true);
    expect(measureAt(cut.lines[1], 30)).toBeLessThanOrEqual(300);

    expect(
      fitText('   ', { maxWidth: 1, maxLines: 1, largest: 9, smallest: 5, measureAt }),
    ).toEqual({ fontSize: 5, lines: [] });
  });

  it('puts the badge on top, the bottom line at the bottom and the rest in the middle', () => {
    const { width, height } = DESIGN_SIZES.square;
    const spot = designLayout({
      width,
      height,
      template: templateById('offer'),
      headline: '20% OFF',
      details: 'On everything in store this weekend',
      footer: 'Valid till Sunday',
      measureAt,
    });
    expect(spot.badge.text).toBe('SPECIAL OFFER');
    expect(spot.badge.y).toBe(spot.margin);
    expect(spot.badge.x + spot.badge.w / 2).toBeCloseTo(width / 2, 0);
    // An offer's headline is larger than other templates' headlines.
    expect(spot.headline.fontSize).toBeGreaterThan(Math.round(width * 0.12));
    expect(spot.headline.top).toBeGreaterThan(spot.badge.y + spot.badge.h);
    expect(spot.details.top).toBeGreaterThan(spot.headline.top);
    const blockEnd = spot.details.top + spot.details.lines.length * spot.details.lineHeight;
    expect(blockEnd).toBeLessThan(spot.rule.y);
    expect(spot.footer.top + spot.footer.lines.length * spot.footer.lineHeight).toBe(
      height - spot.margin,
    );

    // No bottom line: no rule, and the block centres in the space down to the margin.
    const portrait = designLayout({
      ...DESIGN_SIZES.portrait,
      template: templateById('thanks'),
      headline: 'Thank you!',
      details: '',
      footer: '',
      measureAt,
    });
    expect(portrait.rule).toBeNull();
    expect(portrait.details.lines).toEqual([]);
    expect(portrait.headline.fontSize).toBeLessThanOrEqual(Math.round(1080 * 0.12));
  });

  it('shrinks a long offer headline so the text never runs into the rule or the bottom line', () => {
    // At an offer's large size this headline takes three lines, and with the details it was
    // taller than the room above the rule: the details were drawn across the rule.
    const { width, height } = DESIGN_SIZES.square;
    const spot = designLayout({
      width,
      height,
      template: templateById('offer'),
      headline: 'Diwali offer: 10% off',
      details: 'Book a site visit this week',
      footer: 'Royal Prime · Kota',
      measureAt,
    });
    const gap = Math.round(width * 0.04);
    expect(spot.headline.fontSize).toBeLessThan(Math.round(width * 0.17));
    expect(spot.headline.fontSize).toBeGreaterThanOrEqual(Math.round(width * 0.06));
    expect(spot.headline.top).toBeGreaterThanOrEqual(spot.badge.y + spot.badge.h + gap);
    const blockEnd = spot.details.top + spot.details.lines.length * spot.details.lineHeight;
    expect(blockEnd).toBeLessThanOrEqual(spot.rule.y - gap);
    expect(spot.details.lines).toEqual(['Book a site visit this week']);

    // Short text keeps the full size: only text that would not fit is made smaller.
    const short = designLayout({
      width,
      height,
      template: templateById('offer'),
      headline: '20% OFF',
      details: 'This weekend',
      footer: 'Royal Prime · Kota',
      measureAt,
    });
    expect(short.headline.fontSize).toBe(Math.round(width * 0.17));
  });

  it('shades colours and names files', () => {
    expect(shade('#ffffff', -0.5)).toBe('#808080');
    expect(shade('#000000', 0.5)).toBe('#808080');
    expect(shade('#2263d7', 0)).toBe('#2263d7');
    expect(shade('not a colour', -0.3)).toBe('not a colour');
    expect(designFileName(templateById('event'))).toBe('design-event.jpg');
    expect(templateById('nope')).toBe(DESIGN_TEMPLATES[0]);
    expect(new Set(DESIGN_TEMPLATES.map((t) => t.id)).size).toBe(DESIGN_TEMPLATES.length);
  });
});

function renderButton({ items = [], brandKit, onAddFiles = vi.fn(), mediaMax = 20 } = {}) {
  const media = { getFile: vi.fn(() => null) };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkspaceProvider workspace={{ ...workspace('EDITOR'), ...(brandKit ? { brandKit } : {}) }}>
        <DesignPostButton items={items} media={media} onAddFiles={onAddFiles} mediaMax={mediaMax} />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { media, onAddFiles };
}

describe('Design a picture', () => {
  it('starts from an example, follows the chosen design until edited, and adds the picture', async () => {
    const user = userEvent.setup();
    const { onAddFiles } = renderButton({ brandKit: { colors: ['#E11D48'] } });
    await user.click(screen.getByRole('button', { name: 'Design a picture' }));
    const dialog = await screen.findByRole('dialog', { name: 'Design a picture' });
    expect(within(dialog).getByLabelText('Headline')).toHaveValue('20% OFF');
    expect(dialog).toHaveTextContent('This is example text');
    // The brand colour comes first and is chosen.
    expect(within(dialog).getByRole('button', { name: 'Colour #E11D48' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await within(dialog).findByAltText('Preview: 20% OFF')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /^Event/ }));
    expect(within(dialog).getByLabelText('Headline')).toHaveValue('Grand opening');
    await user.clear(within(dialog).getByLabelText('Headline'));
    await user.type(within(dialog).getByLabelText('Headline'), 'Diwali mela');
    expect(dialog).not.toHaveTextContent('This is example text');
    // Once edited, another design keeps the person's text.
    await user.click(within(dialog).getByRole('button', { name: /^Notice/ }));
    expect(within(dialog).getByLabelText('Headline')).toHaveValue('Diwali mela');
    await user.click(within(dialog).getByRole('radio', { name: /Portrait/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add to post' }));

    await waitFor(() => expect(onAddFiles).toHaveBeenCalledOnce());
    expect(onAddFiles.mock.calls[0][0][0].name).toBe('design-notice.jpg');
    const { designFile } = await import('./designTemplates.js');
    expect(designFile.mock.calls[0][0]).toMatchObject({
      template: { id: 'notice' },
      headline: 'Diwali mela',
      details: 'Saturday · 11 am to 6 pm',
      size: { id: 'portrait', width: 1080, height: 1350 },
      color: '#E11D48',
      photo: null,
      stamp: false,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('can use a photo of the post as the background, and adds the logo from the brand kit', async () => {
    const user = userEvent.setup();
    const items = [
      { id: 'm1', kind: 'IMAGE', fileName: 'shop.jpg', previewUrl: 'blob:1' },
      { id: 'v1', kind: 'VIDEO', fileName: 'clip.mp4', previewUrl: 'blob:2' },
    ];
    const { onAddFiles } = renderButton({
      items,
      brandKit: { colors: ['#0F766E'], logo: 'data:image/png;base64,iVBORw0KGgo=' },
    });
    await user.click(screen.getByRole('button', { name: 'Design a picture' }));
    const dialog = await screen.findByRole('dialog', { name: 'Design a picture' });
    // Videos are not offered as a background.
    expect(within(dialog).getAllByRole('button', { name: /^Photo \d/ })).toHaveLength(1);
    await user.click(within(dialog).getByRole('button', { name: 'Photo 1: shop.jpg' }));
    expect(within(dialog).getByRole('checkbox', { name: /Add my logo/ })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Add to post' }));
    await waitFor(() => expect(onAddFiles).toHaveBeenCalledOnce());
    const { designFile } = await import('./designTemplates.js');
    const used = designFile.mock.calls[0][0];
    expect(used.stamp).toBe(true);
    expect(used.photo).toBeInstanceOf(Blob);
  });

  it('is off when the post is full, and not shown without uploads', () => {
    renderButton({ items: Array.from({ length: 3 }, (_, i) => ({ id: `m${i}` })), mediaMax: 3 });
    expect(screen.getByRole('button', { name: 'Design a picture' })).toBeDisabled();
  });

  it('is not shown when files cannot be uploaded', () => {
    const { container } = render(
      <WorkspaceProvider workspace={workspace('EDITOR')}>
        <DesignPostButton items={[]} media={{}} onAddFiles={null} mediaMax={20} />
      </WorkspaceProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
