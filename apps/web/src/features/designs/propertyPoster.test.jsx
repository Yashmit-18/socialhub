// "Property poster": the details form maths, the layout, and the dialog in the composer.
// Drawing needs a real canvas (not in jsdom), so the dialog test uses a stand-in for it.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { workspace } from '../ai/fixtures.js';
import { DesignPostButton } from './DesignPostButton.jsx';
import { DESIGN_SIZES } from './designTemplates.js';
import {
  PROPERTY_EXAMPLE,
  benefitIcon,
  canDrawPoster,
  detailsOfForm,
  extraLines,
  factIcon,
  formOfDetails,
  propertyLayout,
  sameDetails,
  savedPropertyDetails,
  startingDetails,
} from './propertyPoster.js';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./propertyPoster.js', async (importOriginal) => ({
  ...(await importOriginal()),
  propertyPosterBlob: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' })),
  propertyPosterFile: vi.fn(
    async () => new File(['x'], 'design-property.jpg', { type: 'image/jpeg' }),
  ),
}));
vi.mock('../ai/stamp.js', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchImage: vi.fn(async () => new Blob(['p'], { type: 'image/jpeg' })),
}));

const ROYAL = Object.freeze({
  headline: 'More than a Home,',
  headlineAccent: 'A Luxury Villa Lifestyle',
  tagline: 'Premium villa township',
  projectName: 'Royal Prime',
  projectTagline: 'Luxury 3 BHK villas',
  registration: 'RAJ/P/2026/5141',
  facts: [
    { label: 'Luxury Villas', value: '3 BHK' },
    { label: 'Plot Size', value: '30 ft × 40 ft' },
    { label: 'Built-up Area', value: '1,900 sq. ft.' },
  ],
  amenitiesTitle: 'Premium Amenities',
  amenities: [
    'Gated Community',
    'Landscaped Green Areas',
    'Open Gym',
    'Kids Play Area',
    'Yoga Space',
    'Temple',
    'CCTV Security',
  ],
  badge: 'Limited Villas Available',
  benefits: [
    'Up to 90% Home Loan Available',
    'Easy & Flexible Payment Plan',
    'RERA Registered Project',
  ],
  marketedBy: 'Example Marketing Private Limited',
  phone: '+91 90000 00000',
  address: 'Near the Ring Road, Kota, Rajasthan – 324001',
  cta: 'Book your site visit today!',
});

// About half the font size per character (bolder is wider), plus the letter spacing.
const measureAt = (text, size, font) => {
  const n = [...text].length;
  return n * size * (font.weight >= 800 ? 0.6 : 0.55) + (font.spacing ?? 0) * size * (n - 1);
};

/** Every box of the layout as { name, x, y, w, h }. */
function boxes(L) {
  const list = [];
  if (L.crest) list.push({ name: 'crest', x: L.crest.x, y: 0, w: L.crest.w, h: L.crest.tip });
  if (L.registration) list.push({ name: 'registration', ...L.registration });
  if (L.amenities) list.push({ name: 'amenities', ...L.amenities });
  if (L.seal) {
    const { cx, cy, r } = L.seal;
    list.push({ name: 'seal', x: cx - r, y: cy - r, w: 2 * r, h: 2 * r });
  }
  if (L.benefits) list.push({ name: 'benefits', ...L.benefits });
  if (L.footer) list.push({ name: 'footer', x: 0, y: L.footer.y, w: L.width, h: L.footer.h });
  return list;
}
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

afterEach(() => vi.clearAllMocks());

describe('property poster details', () => {
  it('turns the form into valid details: one line each, lists cut to their size', () => {
    const form = formOfDetails(ROYAL);
    expect(form.facts).toHaveLength(3);
    expect(form.amenities.split('\n')).toHaveLength(7);
    expect(detailsOfForm(form)).toEqual(ROYAL);

    const messy = {
      ...form,
      headline: '  More\nthan a   home ',
      phone: '9'.repeat(40),
      facts: [
        { label: '', value: '' },
        { label: 'Plot', value: '30 × 40' },
        { label: '', value: '' },
      ],
      amenities: 'Gym\n\n  Temple  \n' + 'Pool\n'.repeat(10),
      benefits: '',
    };
    const details = detailsOfForm(messy);
    expect(details.headline).toBe('More than a home');
    expect(details.phone).toHaveLength(24);
    expect(details.facts).toEqual([{ label: 'Plot', value: '30 × 40' }]);
    expect(details.amenities).toEqual(['Gym', 'Temple', 'Pool', 'Pool', 'Pool', 'Pool', 'Pool']);
    expect(details.benefits).toEqual([]);
    expect(extraLines(messy.amenities, 7)).toBe(5);
    expect(extraLines('a\nb', 7)).toBe(0);

    expect(canDrawPoster(details)).toBe(true);
    expect(canDrawPoster({ ...details, headline: '', headlineAccent: '' })).toBe(false);
    expect(sameDetails(detailsOfForm(formOfDetails(ROYAL)), ROYAL)).toBe(true);
    expect(sameDetails(details, ROYAL)).toBe(false);
  });

  it('starts from the saved details, else from the example with the workspace name', () => {
    expect(savedPropertyDetails({ propertyPoster: ROYAL })).toEqual(ROYAL);
    expect(savedPropertyDetails({})).toBeNull();
    expect(savedPropertyDetails({ propertyPoster: { nonsense: 1 } })).toBeNull();
    expect(startingDetails({ name: 'Royal Prime', propertyPoster: ROYAL })).toEqual(ROYAL);
    const example = startingDetails({ name: 'Green Acres' });
    expect(example).toMatchObject({ ...PROPERTY_EXAMPLE, projectName: 'Green Acres' });
    // Nothing that could be wrong on a real poster is made up.
    expect(example).toMatchObject({ phone: '', address: '', registration: '', marketedBy: '' });
  });

  it('picks icons from the words', () => {
    expect(ROYAL.facts.map(factIcon)).toEqual(['house', 'expand', 'layers']);
    expect(factIcon({ label: 'Possession', value: 'Dec 2027' })).toBe('star');
    expect(ROYAL.benefits.map(benefitIcon)).toEqual(['percent', 'rupee', 'shield']);
    expect(benefitIcon('Near the highway')).toBe('check');
  });
});

describe('property poster layout', () => {
  it('places every part inside the picture without overlaps, text within its space', () => {
    for (const size of [DESIGN_SIZES.square, DESIGN_SIZES.portrait]) {
      const { width, height } = size;
      const L = propertyLayout({ width, height, details: ROYAL, hasLogo: true, measureAt });
      const all = boxes(L);
      expect(all.map((b) => b.name)).toEqual([
        'crest',
        'registration',
        'amenities',
        'seal',
        'benefits',
        'footer',
      ]);
      for (const b of all) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(width);
        expect(b.y + b.h).toBeLessThanOrEqual(height);
      }
      for (const [i, a] of all.entries()) {
        for (const b of all.slice(i + 1)) expect(overlap(a, b), `${a.name}/${b.name}`).toBe(false);
      }
      expect(L.footer.y + L.footer.h).toBe(height);

      // The headline and facts sit beside the crest, under the RERA box.
      expect(L.headline.lines.map((l) => [l.text, l.accent])).toEqual([
        ['More than a Home,', false],
        ['A Luxury Villa Lifestyle', true],
      ]);
      expect(L.headline.lines[0].top).toBeGreaterThan(L.registration.y + L.registration.h);
      expect(L.facts.items[0].cx).toBeGreaterThan(L.crest.x + L.crest.w);
      expect(L.facts.items.map((f) => f.icon.kind)).toEqual(['house', 'expand', 'layers']);
      expect(L.seal.cy - L.seal.r).toBeGreaterThanOrEqual(L.facts.bottom);
      expect(L.tagline.lines).toEqual(['PREMIUM VILLA TOWNSHIP']);

      // All seven amenities are shown, each within the panel.
      expect(L.amenities.items).toHaveLength(7);
      for (const item of L.amenities.items) {
        expect(item.text.lines.length).toBeGreaterThan(0);
        for (const line of item.text.lines) {
          expect(
            item.text.x + measureAt(line, item.text.fontSize, { weight: 600 }),
          ).toBeLessThanOrEqual(L.amenities.x + L.amenities.w);
        }
      }
      expect(L.amenities.items.every((i) => !i.text.lines.at(-1).endsWith('…'))).toBe(true);
      expect(L.footer.columns.map((c) => c.key)).toEqual(['marketedBy', 'phone', 'address']);
      expect(L.footer.cta.lines).toEqual(['BOOK YOUR SITE VISIT TODAY!']);
    }
  });

  it('leaves out the parts that have no text', () => {
    const { width, height } = DESIGN_SIZES.square;
    const bare = detailsOfForm(formOfDetails({ headline: 'Plots for sale' }));
    const L = propertyLayout({ width, height, details: bare, hasLogo: false, measureAt });
    expect(L).toMatchObject({
      crest: null,
      registration: null,
      tagline: null,
      facts: null,
      amenities: null,
      seal: null,
      benefits: null,
      footer: null,
    });
    expect(L.headline.lines).toEqual([
      { text: 'Plots for sale', top: expect.any(Number), accent: false },
    ]);
    // Without a crest, the headline uses the whole width.
    expect(L.headline.cx).toBe(width / 2);

    // A logo alone makes a crest; a phone number alone makes a footer with one column.
    const some = propertyLayout({
      width,
      height,
      details: { ...bare, phone: '+91 90000 00000' },
      hasLogo: true,
      measureAt,
    });
    expect(some.crest.logo).not.toBeNull();
    expect(some.crest.name).toBeNull();
    expect(some.footer.columns.map((c) => c.key)).toEqual(['phone']);
    expect(some.footer.cta).toBeNull();
  });
});

const SAVED_KIT = {
  colors: ['#0A1F3A', '#D4A03C', '#FAF3E6'],
  logo: 'data:image/png;base64,iVBORw0KGgo=',
};

function renderButton({ role = 'OWNER', propertyPoster, items = [], onAddFiles = vi.fn() } = {}) {
  const media = { getFile: vi.fn(() => null) };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkspaceProvider
        workspace={{
          ...workspace(role),
          name: 'Royal Prime Villa',
          brandKit: SAVED_KIT,
          ...(propertyPoster ? { propertyPoster } : {}),
        }}
      >
        <DesignPostButton items={items} media={media} onAddFiles={onAddFiles} mediaMax={20} />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { onAddFiles };
}

async function openProperty(user) {
  await user.click(screen.getByRole('button', { name: 'Design a picture' }));
  const dialog = await screen.findByRole('dialog', { name: 'Design a picture' });
  await user.click(within(dialog).getByRole('button', { name: /^Property poster/ }));
  return dialog;
}

describe('Property poster in Design a picture', () => {
  beforeEach(() => setAccessToken('test-token'));

  it('starts from the saved details, uses the photo and brand colours, and saves changes', async () => {
    const user = userEvent.setup();
    const saved = [];
    const fetch = mockFetch({
      'PATCH /workspaces/w1': ({ init }) => {
        saved.push(JSON.parse(init.body));
        return jsonResponse(200, { workspace: {} });
      },
    });
    const items = [{ id: 'm1', kind: 'IMAGE', fileName: 'villa.jpg', previewUrl: 'blob:1' }];
    const { onAddFiles } = renderButton({ propertyPoster: ROYAL, items });
    const dialog = await openProperty(user);

    expect(within(dialog).getByLabelText('First line')).toHaveValue('More than a Home,');
    expect(within(dialog).getByLabelText('Phone')).toHaveValue('+91 90000 00000');
    expect(within(dialog).getByLabelText('Fact 2 value')).toHaveValue('30 ft × 40 ft');
    expect(dialog).not.toHaveTextContent('This is example text');
    expect(within(dialog).getByRole('button', { name: 'Main colour #0A1F3A' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(dialog).getByRole('button', { name: 'Accent colour #D4A03C' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // The post's photo becomes the background.
    expect(within(dialog).getByRole('button', { name: 'Photo 1: villa.jpg' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await within(dialog).findByAltText('Preview: More than a Home,')).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: /Show my logo/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /Remember these details/ })).toBeChecked();

    await user.clear(within(dialog).getByLabelText('Phone'));
    await user.type(within(dialog).getByLabelText('Phone'), '+91 91111 11111');
    await user.click(within(dialog).getByRole('button', { name: 'Add to post' }));

    await waitFor(() => expect(onAddFiles).toHaveBeenCalledOnce());
    expect(onAddFiles.mock.calls[0][0][0].name).toBe('design-property.jpg');
    const { propertyPosterFile } = await import('./propertyPoster.js');
    const used = propertyPosterFile.mock.calls[0][0];
    expect(used).toMatchObject({
      details: { ...ROYAL, phone: '+91 91111 11111' },
      dark: '#0A1F3A',
      accent: '#D4A03C',
      logo: SAVED_KIT.logo,
      size: { id: 'square' },
    });
    expect(used.photo).toBeInstanceOf(Blob);
    expect(fetch.count('PATCH /workspaces/w1')).toBe(1);
    expect(saved[0]).toEqual({ propertyPoster: { ...ROYAL, phone: '+91 91111 11111' } });
  });

  it('does not save unchanged details, or when the person unticks Remember', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch({});
    const { onAddFiles } = renderButton({ propertyPoster: ROYAL });
    let dialog = await openProperty(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add to post' }));
    await waitFor(() => expect(onAddFiles).toHaveBeenCalledOnce());

    await user.click(screen.getByRole('button', { name: 'Design a picture' }));
    dialog = await screen.findByRole('dialog', { name: 'Design a picture' });
    await user.click(within(dialog).getByRole('button', { name: /^Property poster/ }));
    await user.type(within(dialog).getByLabelText('Round seal'), '!');
    await user.click(within(dialog).getByRole('checkbox', { name: /Remember these details/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add to post' }));
    await waitFor(() => expect(onAddFiles).toHaveBeenCalledTimes(2));
    expect(fetch.count('PATCH /workspaces/w1')).toBe(0);
  });

  it('starts editors from example text, and never saves for them', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch({});
    const { onAddFiles } = renderButton({ role: 'EDITOR' });
    const dialog = await openProperty(user);
    expect(within(dialog).getByLabelText('First line')).toHaveValue(PROPERTY_EXAMPLE.headline);
    expect(within(dialog).getByLabelText('Project name')).toHaveValue('Royal Prime Villa');
    expect(within(dialog).getByLabelText('Phone')).toHaveValue('');
    expect(dialog).toHaveTextContent('This is example text');
    expect(dialog).toHaveTextContent('Tip: add a photo of the property');
    expect(within(dialog).queryByRole('checkbox', { name: /Remember/ })).not.toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Phone'), '+91 90000 00000');
    expect(dialog).not.toHaveTextContent('This is example text');
    await user.click(within(dialog).getByRole('button', { name: 'Add to post' }));
    await waitFor(() => expect(onAddFiles).toHaveBeenCalledOnce());
    expect(fetch.count('PATCH /workspaces/w1')).toBe(0);
  });

  it('cannot add a poster without a headline', async () => {
    const user = userEvent.setup();
    renderButton({ propertyPoster: ROYAL });
    const dialog = await openProperty(user);
    await user.clear(within(dialog).getByLabelText('First line'));
    await user.clear(within(dialog).getByLabelText('Second line'));
    expect(within(dialog).getByRole('button', { name: 'Add to post' })).toBeDisabled();
    expect(dialog).toHaveTextContent('Write a headline to see the picture.');
  });
});
