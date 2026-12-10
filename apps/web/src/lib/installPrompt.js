/**
 * "Install SocialHub" (Add to Home Screen). Browsers that can install the site fire
 * `beforeinstallprompt` once, early, so it is caught here when the app starts and kept until a
 * button asks for it. iPhones and iPads never fire it: they install from Share › Add to Home
 * Screen, so the page shows those steps instead.
 */
let deferred = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

export function startInstallPrompt(target = typeof window === 'undefined' ? null : window) {
  if (!target) return;
  target.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event;
    notify();
  });
  target.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

export const canPromptInstall = () => deferred !== null;

/** Opens the browser's install dialog. Resolves to 'accepted', 'dismissed' or 'unavailable'. */
export async function promptInstall() {
  if (!deferred) return 'unavailable';
  const event = deferred;
  deferred = null;
  notify();
  await event.prompt();
  const choice = await event.userChoice.catch(() => null);
  return choice?.outcome ?? 'dismissed';
}

export function subscribeInstallPrompt(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Already opened as an installed app. */
export function isInstalled(win = window) {
  return Boolean(
    win.matchMedia?.('(display-mode: standalone)').matches || win.navigator?.standalone,
  );
}

/** iPhone or iPad (iPadOS reports itself as a Mac with touch). */
export function isAppleMobile(nav = navigator) {
  return (
    /iphone|ipad|ipod/i.test(nav.userAgent ?? '') ||
    (/macintosh/i.test(nav.userAgent ?? '') && (nav.maxTouchPoints ?? 0) > 1)
  );
}

/** For tests: forget a kept prompt. */
export function resetInstallPromptForTests() {
  deferred = null;
  listeners.clear();
}
