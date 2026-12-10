// "Install SocialHub": the browser's install offer is kept and used by the Account page card.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstallAppCard } from '../pages/account/InstallAppCard.jsx';
import {
  isAppleMobile,
  promptInstall,
  resetInstallPromptForTests,
  startInstallPrompt,
} from './installPrompt.js';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  resetInstallPromptForTests();
  vi.restoreAllMocks();
});

function installOffer(outcome = 'accepted') {
  const event = new Event('beforeinstallprompt');
  event.prompt = vi.fn(async () => {});
  event.userChoice = Promise.resolve({ outcome });
  return event;
}

describe('install prompt', () => {
  it('keeps the browser offer and opens it from the card', async () => {
    const user = userEvent.setup();
    const target = new EventTarget();
    startInstallPrompt(target);
    render(<InstallAppCard />);
    // No offer yet: instructions instead of a button.
    expect(screen.queryByRole('button', { name: 'Install SocialHub' })).toBeNull();
    const offer = installOffer();
    act(() => target.dispatchEvent(offer));
    await user.click(await screen.findByRole('button', { name: 'Install SocialHub' }));
    expect(offer.prompt).toHaveBeenCalledOnce();
    // An offer can be used once.
    expect(screen.queryByRole('button', { name: 'Install SocialHub' })).toBeNull();
    expect(await promptInstall()).toBe('unavailable');
  });

  it('shows the iPhone steps on iPhones', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
    );
    render(<InstallAppCard />);
    expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
  });

  it('recognises iPads that report themselves as Macs', () => {
    expect(isAppleMobile({ userAgent: 'Macintosh; Intel Mac OS X', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: 'Macintosh; Intel Mac OS X', maxTouchPoints: 0 })).toBe(
      false,
    );
    expect(isAppleMobile({ userAgent: 'Linux; Android 15' })).toBe(false);
  });
});
