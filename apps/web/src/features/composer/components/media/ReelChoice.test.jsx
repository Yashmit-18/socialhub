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
import { ReelChoice } from './ReelChoice.jsx';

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
const video = (id, patch) => file(id, MEDIA_KINDS.VIDEO, patch);

function renderChoice({ accounts = [FB_PAGE], ...patch } = {}) {
  const dispatch = vi.fn();
  const state = { ...createInitialComposerState(), media: [video('tour')], ...patch };
  render(<ReelChoice state={state} dispatch={dispatch} accounts={accounts} />);
  return dispatch;
}

const box = () => screen.queryByRole('checkbox', { name: /Post as a Reel on Facebook/ });

describe('ReelChoice', () => {
  it('is offered for a video going to a Facebook Page, and turns the choice on', async () => {
    const dispatch = renderChoice();
    expect(box()).not.toBeChecked();
    expect(
      screen.getByText(/must be tall \(9:16\) and\s+3 to 90 seconds long/),
    ).toBeInTheDocument();
    await userEvent.click(box());
    expect(dispatch).toHaveBeenCalledWith(composerActions.setFacebookReel(true));
  });

  it('is not offered for Instagram alone, without files, or with a photo among them', () => {
    renderChoice({ accounts: [IG_ACCOUNT] });
    expect(box()).toBeNull();
    renderChoice({ media: [] });
    expect(box()).toBeNull();
    renderChoice({ media: [video('tour'), file('p', MEDIA_KINDS.IMAGE)] });
    expect(box()).toBeNull();
  });

  it('shows what is wrong with a chosen video, by file name when there are several', () => {
    renderChoice({
      facebookReel: true,
      media: [video('wide', { width: 1920, height: 1080 }), video('fine')],
    });
    expect(box()).toBeChecked();
    expect(screen.getByRole('alert')).toHaveTextContent(
      /wide\.mp4: The video is 1920×1080; a Facebook Reel must be tall, 9:16/,
    );
    expect(screen.getByText(/Each video becomes a Reel of its own/)).toBeInTheDocument();
  });

  it('shows no problems until the choice is on', () => {
    renderChoice({ media: [video('wide', { width: 1920, height: 1080 })] });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says the audience location is not used for a Reel', () => {
    renderChoice({
      facebookReel: true,
      audience: { mode: 'PREFER', countries: ['IN'], regions: [], cities: [] },
    });
    expect(screen.getByText(/audience location is not used for the Reel/)).toBeInTheDocument();
  });
});
