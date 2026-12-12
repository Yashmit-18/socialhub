import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { normalizeAccounts } from '../../model/accounts.js';
import {
  INSPECTION_STATUS,
  MEDIA_KINDS,
  composerActions,
  createInitialComposerState,
  createMediaItem,
} from '../../model/composerState.js';
import { fbPage, igAccount } from '../../test/fixtures.js';
import { StoryChoice } from './StoryChoice.jsx';

const [FB_PAGE, IG_ACCOUNT] = normalizeAccounts([fbPage(), igAccount()]);

const file = (id, kind, patch = {}) => ({
  ...createMediaItem({
    id,
    kind,
    fileName: `${id}.${kind === MEDIA_KINDS.VIDEO ? 'mp4' : 'jpg'}`,
    mimeType: kind === MEDIA_KINDS.VIDEO ? 'video/mp4' : 'image/jpeg',
    sizeBytes: 1000,
  }),
  width: 1080,
  height: 1920,
  durationSec: 15,
  inspection: INSPECTION_STATUS.DONE,
  ...patch,
});
const photo = (id, patch) => file(id, MEDIA_KINDS.IMAGE, patch);
const video = (id, patch) => file(id, MEDIA_KINDS.VIDEO, patch);

function renderChoice({ accounts = [FB_PAGE, IG_ACCOUNT], ...patch } = {}) {
  const dispatch = vi.fn();
  const state = { ...createInitialComposerState(), media: [photo('villa')], ...patch };
  render(<StoryChoice state={state} dispatch={dispatch} accounts={accounts} />);
  return dispatch;
}

const box = () => screen.queryByRole('checkbox', { name: /Post as a story on/ });

describe('StoryChoice', () => {
  it('is offered for one photo going to a Page and Instagram, and turns the choice on', async () => {
    const dispatch = renderChoice();
    expect(screen.getByText('Post as a story on Facebook and Instagram')).toBeInTheDocument();
    expect(box()).not.toBeChecked();
    expect(screen.getByText(/disappears after 24 hours/)).toHaveTextContent(
      /It shows only the photo: the caption is not posted/,
    );
    await userEvent.click(box());
    expect(dispatch).toHaveBeenCalledWith(composerActions.setStory(true));
  });

  it('names only the platforms chosen, and the video rules for a video', () => {
    renderChoice({ accounts: [IG_ACCOUNT], media: [video('tour')] });
    expect(screen.getByText('Post as a story on Instagram')).toBeInTheDocument();
    expect(
      screen.getByText(/must be 3 to 60 seconds long, and tall \(9:16\) for Facebook/),
    ).toBeInTheDocument();
  });

  it('is not offered without a file, with several, or without a Page or Instagram account', () => {
    renderChoice({ media: [] });
    expect(box()).toBeNull();
    renderChoice({ media: [photo('a'), photo('b')] });
    expect(box()).toBeNull();
    renderChoice({ accounts: [] });
    expect(box()).toBeNull();
  });

  it('shows what is wrong with the file once chosen, per platform', () => {
    renderChoice({
      story: true,
      media: [video('long', { durationSec: 75, width: 1080, height: 1350 })],
    });
    expect(box()).toBeChecked();
    const problems = screen.getByRole('alert');
    expect(problems).toHaveTextContent(
      /Facebook: The video is 1080×1350; A Facebook story must be tall/,
    );
    expect(problems).toHaveTextContent(/Instagram: The video is longer than 60 seconds/);
  });

  it('shows nothing wrong while the choice is off', () => {
    renderChoice({ media: [video('long', { durationSec: 75 })] });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
