// "Share on Facebook" links: Facebook's own Share dialog for a task's live Page post.
import { describe, expect, it } from 'vitest';
import { facebookShareUrl, shareTarget, shareWords } from './facebookShare.js';

const POST = 'https://www.facebook.com/acme/posts/1';

describe('Facebook share links', () => {
  it('shares the live Page post first, else the share’s own link, never other schemes', () => {
    const share = { message: 'Our autumn menu', link: 'https://acme.example/menu' };
    expect(shareTarget({ share, pagePost: { url: POST } })).toBe(POST);
    expect(shareTarget({ share, pagePost: { url: null } })).toBe('https://acme.example/menu');
    expect(shareTarget({ share: { link: 'javascript:alert(1)' } })).toBeNull();
    expect(shareTarget({ share: { link: '' }, pagePost: null })).toBeNull();
    expect(shareTarget(undefined)).toBeNull();
  });

  it('copies the group’s own words when there are some, else the share’s text', () => {
    const share = { message: ' Our autumn menu ' };
    expect(shareWords({ share, message: 'Vegan friends, look' })).toBe('Vegan friends, look');
    expect(shareWords({ share, message: null })).toBe('Our autumn menu');
    expect(shareWords({ share: { message: '' } })).toBe('');
  });

  it('opens Meta’s documented Share dialog with the app id, else the plain sharer link', () => {
    const dialog = new URL(facebookShareUrl(POST, '2416406022494868'));
    expect(dialog.origin + dialog.pathname).toBe('https://www.facebook.com/dialog/share');
    expect(Object.fromEntries(dialog.searchParams)).toEqual({
      app_id: '2416406022494868',
      display: 'page',
      href: POST,
    });
    for (const appId of [null, undefined, '', 'not-an-id']) {
      const sharer = new URL(facebookShareUrl(POST, appId));
      expect(sharer.origin + sharer.pathname).toBe('https://www.facebook.com/sharer/sharer.php');
      expect(sharer.searchParams.get('u')).toBe(POST);
    }
    expect(facebookShareUrl(null, '1')).toBeNull();
    expect(facebookShareUrl('ftp://acme.example/file', '1')).toBeNull();
  });
});
