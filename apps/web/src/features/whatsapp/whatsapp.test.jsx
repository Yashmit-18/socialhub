// "Add WhatsApp link" in the composer and the WhatsApp card of the Brand kit (API mocked by fetch).
import { SOCIAL_PLATFORMS } from '@socialhub/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReducer } from 'react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import BrandKitPage from '../ai/BrandKitPage.jsx';
import { workspace } from '../ai/fixtures.js';
import {
  composerActions,
  composerReducer,
  createInitialComposerState,
} from '../composer/model/composerState.js';
import { startingWhatsapp } from './whatsapp.js';
import { WhatsAppButton } from './WhatsAppButton.jsx';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

beforeEach(() => {
  setAccessToken('test-token');
  vi.mocked(toast.success).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

const SAVED = {
  number: '+91 98290 12345',
  message: 'Hi, I want to visit Royal Prime.',
  label: 'Book your site visit on WhatsApp',
};
const SAVED_LINE =
  'Book your site visit on WhatsApp: https://wa.me/919829012345?text=Hi%2C%20I%20want%20to%20visit%20Royal%20Prime.';
const FB = SOCIAL_PLATFORMS.FACEBOOK_PAGE;
const IG = SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT;

/** The composer's caption state with the button, and the captions shown for checking. */
function Harness({ caption, facebookCaption, platforms }) {
  const [state, dispatch] = useReducer(composerReducer, null, () => {
    let s = composerReducer(createInitialComposerState(), composerActions.setCaption(caption));
    if (facebookCaption !== undefined) {
      s = composerReducer(s, composerActions.customizePlatformCaption(FB));
      s = composerReducer(s, composerActions.setPlatformCaption(FB, facebookCaption));
    }
    return s;
  });
  return (
    <>
      <pre data-testid="caption">{state.caption}</pre>
      <pre data-testid="facebook">{String(state.platformCaptions[FB])}</pre>
      <WhatsAppButton state={state} dispatch={dispatch} platforms={platforms} />
    </>
  );
}

function renderButton({
  role = 'EDITOR',
  whatsapp,
  propertyPoster,
  caption = 'New villas in Kota.',
  facebookCaption,
  platforms = [FB],
} = {}) {
  const ws = { ...workspace(role), whatsapp, propertyPoster };
  render(
    <WorkspaceProvider workspace={ws}>
      <Harness caption={caption} facebookCaption={facebookCaption} platforms={platforms} />
    </WorkspaceProvider>,
  );
}

const shown = (id) => screen.getByTestId(id).textContent;

describe('Add WhatsApp link (composer)', () => {
  it('adds the saved line with one click, with an Undo, and removes it again', async () => {
    const user = userEvent.setup();
    renderButton({ whatsapp: SAVED, facebookCaption: 'Facebook only text' });
    await user.click(screen.getByRole('button', { name: 'Add WhatsApp link' }));
    expect(shown('caption')).toBe(`New villas in Kota.\n\n${SAVED_LINE}`);
    // A caption written for Facebook only gets it too.
    expect(shown('facebook')).toBe(`Facebook only text\n\n${SAVED_LINE}`);
    expect(screen.getByText('Your post has a WhatsApp link')).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith(
      'WhatsApp link added to your post',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
    );

    // Undo puts both captions back.
    const undo = vi.mocked(toast.success).mock.calls[0][1].action.onClick;
    act(() => undo());
    expect(shown('caption')).toBe('New villas in Kota.');
    expect(shown('facebook')).toBe('Facebook only text');

    await user.click(screen.getByRole('button', { name: 'Add WhatsApp link' }));
    await user.click(screen.getByRole('button', { name: 'Remove it' }));
    expect(shown('caption')).toBe('New villas in Kota.');
    expect(shown('facebook')).toBe('Facebook only text');
    expect(screen.getByRole('button', { name: 'Add WhatsApp link' })).toBeInTheDocument();
  });

  it('changes the message for one post before adding it', async () => {
    const user = userEvent.setup();
    renderButton({ whatsapp: SAVED });
    await user.click(screen.getByRole('button', { name: 'Change the message first' }));
    const message = screen.getByLabelText('Message already typed for them');
    expect(message).toHaveValue(SAVED.message);
    await user.clear(message);
    await user.type(message, 'Price list please');
    expect(screen.getByTestId('whatsapp-line')).toHaveTextContent(
      'Book your site visit on WhatsApp: https://wa.me/919829012345?text=Price%20list%20please',
    );
    expect(screen.getByRole('link', { name: /Try the link/ })).toHaveAttribute(
      'href',
      'https://wa.me/919829012345?text=Price%20list%20please',
    );
    await user.click(screen.getByRole('button', { name: 'Add to post' }));
    expect(shown('caption')).toBe(
      'New villas in Kota.\n\nBook your site visit on WhatsApp: https://wa.me/919829012345?text=Price%20list%20please',
    );
  });

  it('without a saved number, asks for one with its country code', async () => {
    const user = userEvent.setup();
    renderButton({ caption: '', platforms: [FB, IG] });
    await user.click(screen.getByRole('button', { name: 'Add WhatsApp link' }));
    const form = screen.getByRole('form', { name: 'WhatsApp link for this post' });
    expect(within(form).getByLabelText('Message already typed for them')).toHaveValue(
      'Hi, please share the details.',
    );
    expect(within(form).getByText(/An owner or admin can save it in Brand kit/)).toBeVisible();
    expect(within(form).getByText(/On Instagram the link shows as text/)).toBeVisible();
    const add = within(form).getByRole('button', { name: 'Add to post' });
    expect(add).toBeDisabled();

    await user.type(within(form).getByLabelText('WhatsApp number'), '98290 12345');
    expect(within(form).getByRole('alert')).toHaveTextContent(/country code/);
    expect(add).toBeDisabled();

    await user.clear(within(form).getByLabelText('WhatsApp number'));
    await user.type(within(form).getByLabelText('WhatsApp number'), '+91 98290 12345');
    await user.click(add);
    expect(shown('caption')).toBe(
      'Message us on WhatsApp: https://wa.me/919829012345?text=Hi%2C%20please%20share%20the%20details.',
    );
    expect(toast.success).toHaveBeenCalledWith(
      'WhatsApp link added to your post',
      expect.objectContaining({ description: expect.stringMatching(/Instagram/) }),
    );
  });

  it('starts from the Property poster phone number when nothing is saved', () => {
    const base = workspace('OWNER');
    expect(startingWhatsapp({ ...base, propertyPoster: { phone: '+91 95000 00000' } }).number).toBe(
      '+91 95000 00000',
    );
    // Not a full international number: not offered.
    expect(startingWhatsapp({ ...base, propertyPoster: { phone: '95000 00000' } }).number).toBe('');
    expect(startingWhatsapp({ ...base, whatsapp: SAVED })).toEqual(SAVED);
  });
});

function renderBrandKit({ role = 'OWNER', whatsapp, propertyPoster } = {}) {
  const ws = { ...workspace(role), whatsapp, propertyPoster };
  const mock = mockFetch({
    'PATCH /workspaces/w1': (req) =>
      jsonResponse(200, { workspace: { ...ws, ...JSON.parse(req.init.body) } }),
    // The Brand kit page's Picture designs card (PictureDesignsCard.test.jsx checks it).
    'GET /workspaces/w1/ai/picture-designs': () =>
      jsonResponse(200, {
        pictureDesigns: {
          maker: 'SERVER',
          quality: 'medium',
          note: '',
          designs: [],
          openaiReady: true,
          serverService: 'CLOUDFLARE',
        },
      }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WorkspaceProvider workspace={ws}>
        <BrandKitPage />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return mock;
}

describe('WhatsApp enquiries (Brand kit)', () => {
  it('saves the number, words and message on their own, with a preview of the line', async () => {
    const user = userEvent.setup();
    const mock = renderBrandKit({ propertyPoster: { phone: '+91 95000 00000' } });
    const save = screen.getByRole('button', { name: 'Save brand kit' });
    await user.type(screen.getByLabelText('WhatsApp number'), '98290');
    expect(screen.getByText(/Start with \+ and the country code/)).toBeVisible();
    expect(save).toBeDisabled();

    await user.clear(screen.getByLabelText('WhatsApp number'));
    // The poster's phone number is offered while the box is empty.
    await user.click(screen.getByRole('button', { name: 'Use +91 95000 00000' }));
    expect(screen.getByLabelText('WhatsApp number')).toHaveValue('+91 95000 00000');
    await user.type(screen.getByLabelText('Words before the link'), '📲 Chat with us');
    await user.click(screen.getByRole('button', { name: 'Use the example' }));
    expect(screen.getByTestId('whatsapp-preview')).toHaveTextContent(
      '📲 Chat with us: https://wa.me/919500000000?text=Hi%2C%20please%20share%20the%20details.',
    );
    await user.click(save);
    await waitFor(() => expect(mock.count('PATCH /workspaces/w1')).toBe(1));
    const patch = mock.calls.find((c) => c.key === 'PATCH /workspaces/w1');
    expect(JSON.parse(patch.init.body)).toEqual({
      whatsapp: {
        number: '+91 95000 00000',
        message: 'Hi, please share the details.',
        label: '📲 Chat with us',
      },
    });
    expect(toast.success).toHaveBeenCalledWith('WhatsApp link saved', expect.anything());
  });

  it('shows the saved details read-only to editors', () => {
    renderBrandKit({ role: 'EDITOR', whatsapp: SAVED });
    expect(screen.getByLabelText('WhatsApp number')).toHaveValue(SAVED.number);
    expect(screen.getByLabelText('WhatsApp number')).toBeDisabled();
    expect(screen.getByLabelText('Message already typed for them')).toBeDisabled();
    expect(screen.getByTestId('whatsapp-preview')).toHaveTextContent(SAVED_LINE);
    expect(screen.queryByRole('button', { name: 'Save brand kit' })).toBeNull();
  });
});
