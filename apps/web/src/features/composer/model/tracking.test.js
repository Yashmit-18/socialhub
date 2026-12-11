import { describe, expect, it } from 'vitest';
import { addLinkTracking, campaignName, findLinks, untrackedLinks } from './tracking.js';

describe('click tracking for links', () => {
  it('finds web links in running text, without the punctuation after them', () => {
    expect(
      findLinks('Order at https://acme.example/menu. Or (https://acme.example/shop?x=1)!').map(
        (l) => l.link,
      ),
    ).toEqual(['https://acme.example/menu', 'https://acme.example/shop?x=1']);
    expect(findLinks('no links, just acme.example and http:// alone')).toEqual([]);
  });

  it('adds UTM tags to each untracked link and leaves the rest of the text alone', () => {
    const text = 'New menu! 🍂 https://acme.example/menu?lang=en#soups\nCall us.';
    const { text: tracked, count } = addLinkTracking(text, { campaign: 'Acme Bakery' });
    expect(count).toBe(1);
    expect(tracked).toBe(
      'New menu! 🍂 https://acme.example/menu?lang=en&utm_source=facebook&utm_medium=social&utm_campaign=acme-bakery#soups\nCall us.',
    );
    // Running it again changes nothing: the link is tracked now.
    expect(addLinkTracking(tracked, { campaign: 'acme' })).toEqual({ text: tracked, count: 0 });
    expect(untrackedLinks(tracked)).toEqual([]);
  });

  it('keeps links that already carry UTM tags as they are, and tracks the others', () => {
    const text = 'A https://a.example/?utm_source=news and B https://b.example/page, see you';
    const { text: tracked, count } = addLinkTracking(text, { campaign: 'acme' });
    expect(count).toBe(1);
    expect(tracked).toBe(
      'A https://a.example/?utm_source=news and B https://b.example/page?utm_source=facebook&utm_medium=social&utm_campaign=acme, see you',
    );
  });

  it('leaves WhatsApp chat links alone: no website analytics sees them', () => {
    const text =
      'Chat: https://wa.me/919829012345?text=Hi%21 or https://chat.whatsapp.com/AbC, menu https://acme.example/menu';
    expect(untrackedLinks(text).map((l) => l.link)).toEqual(['https://acme.example/menu']);
    const { text: tracked, count } = addLinkTracking(text, { campaign: 'acme' });
    expect(count).toBe(1);
    expect(tracked).toContain('https://wa.me/919829012345?text=Hi%21 or');
    expect(untrackedLinks('Only https://wa.me/919829012345')).toEqual([]);
  });

  it('makes a campaign name that is safe in reports', () => {
    expect(campaignName('Café Délice!')).toBe('cafe-delice');
    expect(campaignName('')).toBe('socialhub');
  });
});
