// The Post score card in the composer (scored in the browser; nothing is sent anywhere).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createInitialComposerState } from '../../model/composerState.js';
import { PostScoreCard } from './PostScoreCard.jsx';

const stateWith = (patch) => ({ ...createInitialComposerState(), ...patch });
const KIT = { keywords: 'pizza in Kota', location: 'Talwandi, Kota' };

describe('PostScoreCard', () => {
  it('asks for a caption or photo before there is anything to score', () => {
    render(<PostScoreCard state={stateWith({})} />);
    expect(
      screen.getByText('Start writing to see your score out of 100, with tips.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('shows the score, the fixes first, and goes to the field a tip is about', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <PostScoreCard
        state={stateWith({
          caption: 'Fresh pizza tonight in Kota! 🍕\n\nCome and grab a slice.',
          hashtags: ['Kota'],
        })}
        platforms={['FACEBOOK_PAGE']}
        brandKit={KIT}
        onSelect={onSelect}
      />,
    );
    // Everything but the photo (15 points) passes.
    const meter = screen.getByRole('meter', { name: 'Post score' });
    expect(meter).toHaveAttribute('aria-valuenow', '85');
    expect(meter).toHaveAttribute('aria-valuetext', '85 out of 100, Great');
    const list = screen.getByRole('list', { name: 'Ways to improve' });
    expect(list).toHaveTextContent('Fix: Photo or video');
    await user.click(screen.getByRole('button', { name: /Photo or video/ }));
    expect(onSelect).toHaveBeenCalledWith('media');

    const passed = screen.getByRole('button', { name: /9 checks passed/ });
    expect(passed).toHaveAttribute('aria-expanded', 'false');
    await user.click(passed);
    expect(screen.getByText('Search words near the top')).toBeInTheDocument();
  });

  it('scores the Instagram text when only Instagram is chosen', () => {
    render(
      <PostScoreCard
        state={stateWith({
          caption: 'Facebook text',
          platformCaptions: {
            FACEBOOK_PAGE: null,
            INSTAGRAM_ACCOUNT: 'LIKE AND SHARE if you love pizza',
          },
        })}
        platforms={['INSTAGRAM_ACCOUNT']}
      />,
    );
    expect(screen.getByRole('list', { name: 'Ways to improve' })).toHaveTextContent(
      'Remove “LIKE AND SHARE”',
    );
  });

  it('says when every check passed', () => {
    render(
      <PostScoreCard
        state={stateWith({
          caption:
            'Pizza night in Kota! 🍕\n\nFresh dough every evening.\n\nCall 98290 12345 to book.',
          hashtags: ['Kota', 'Pizza'],
          media: [{ id: 'm1', kind: 'IMAGE', altText: 'A pizza' }],
        })}
        brandKit={KIT}
      />,
    );
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('Every check passed.')).toBeInTheDocument();
  });
});
