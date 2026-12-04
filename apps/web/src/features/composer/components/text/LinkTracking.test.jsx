import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import { composerActions } from '../../model/composerState.js';
import { LinkTracking } from './LinkTracking.jsx';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

describe('Track clicks on your link', () => {
  it('is offered only while the caption has an untracked link, and adds the tags with an undo', async () => {
    const dispatch = vi.fn();
    const caption = 'Menu: https://acme.example/menu';
    const { rerender } = render(
      <LinkTracking state={{ caption: 'No link here' }} dispatch={dispatch} campaign="acme" />,
    );
    expect(screen.queryByRole('button')).toBeNull();

    rerender(<LinkTracking state={{ caption }} dispatch={dispatch} campaign="acme" />);
    await userEvent.click(screen.getByRole('button', { name: 'Track clicks on your link' }));
    expect(dispatch).toHaveBeenCalledWith(
      composerActions.setCaption(
        'Menu: https://acme.example/menu?utm_source=facebook&utm_medium=social&utm_campaign=acme',
      ),
    );
    const [message, options] = toast.success.mock.calls.at(-1);
    expect(message).toBe('Click tracking added to 1 link');
    options.action.onClick();
    expect(dispatch).toHaveBeenLastCalledWith(composerActions.setCaption(caption));
  });
});
