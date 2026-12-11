import { describe, expect, it } from 'vitest';
import {
  addWhatsappLine,
  hasWhatsappLink,
  isWhatsappLink,
  removeWhatsappLines,
  updateWorkspaceSchema,
  WHATSAPP_DEFAULT_LABEL,
  whatsappDigits,
  whatsappLine,
  whatsappLink,
  whatsappSchema,
} from '../src/index.js';

describe('whatsappDigits', () => {
  it('reads a full international number written in the usual ways', () => {
    expect(whatsappDigits('+91 98290 12345')).toBe('919829012345');
    expect(whatsappDigits('0091-98290-12345')).toBe('919829012345');
    expect(whatsappDigits('+44 (0) 20 7946 0958')).toBe('442079460958');
    expect(whatsappDigits(' +1 (415) 555.2671 ')).toBe('14155552671');
  });

  it('refuses a number without its country code, with letters or of the wrong length', () => {
    for (const bad of [
      '',
      '98290 12345',
      '098290 12345',
      '+91 98290 1234x',
      '+91+98290',
      '+1234567',
      '+1234567890123456',
      '+0 98290 12345',
      null,
    ]) {
      expect(whatsappDigits(bad), String(bad)).toBe('');
    }
  });
});

describe('whatsappSchema', () => {
  it('keeps the number as written and tidies the message and label', () => {
    expect(
      whatsappSchema.parse({
        number: '  +91  98290 12345 ',
        message: '  Hi!\r\n\r\n\r\nI want to visit.  ',
        label: ' Book a visit\non WhatsApp ',
      }),
    ).toEqual({
      number: '+91 98290 12345',
      message: 'Hi!\n\nI want to visit.',
      label: 'Book a visit on WhatsApp',
    });
    expect(whatsappSchema.parse({})).toEqual({ number: '', message: '', label: '' });
  });

  it('refuses a number without its country code and text over its limit', () => {
    const bad = whatsappSchema.safeParse({ number: '98290 12345' });
    expect(bad.success).toBe(false);
    expect(bad.error.issues[0].message).toMatch(/country code/);
    expect(whatsappSchema.safeParse({ message: 'a'.repeat(301) }).success).toBe(false);
    expect(whatsappSchema.safeParse({ label: 'a'.repeat(61) }).success).toBe(false);
    expect(whatsappSchema.safeParse({ email: 'a@b.c' }).success).toBe(false);
  });

  it('is part of the workspace update', () => {
    expect(updateWorkspaceSchema.parse({ whatsapp: { number: '+91 98290 12345' } })).toEqual({
      whatsapp: { number: '+91 98290 12345', message: '', label: '' },
    });
  });
});

describe('whatsappLink and whatsappLine', () => {
  it('makes a wa.me link with the message typed in', () => {
    expect(whatsappLink({ number: '+91 98290 12345', message: 'Hi, a visit? ₹ & 🏡' })).toBe(
      'https://wa.me/919829012345?text=Hi%2C%20a%20visit%3F%20%E2%82%B9%20%26%20%F0%9F%8F%A1',
    );
    expect(whatsappLink({ number: '+91 98290 12345', message: '  ' })).toBe(
      'https://wa.me/919829012345',
    );
    expect(whatsappLink({ number: '98290 12345', message: 'Hi' })).toBe('');
    expect(whatsappLink()).toBe('');
  });

  it('puts the label before the link', () => {
    expect(whatsappLine({ number: '+91 98290 12345', label: '📲 Book a visit on WhatsApp:' })).toBe(
      '📲 Book a visit on WhatsApp: https://wa.me/919829012345',
    );
    expect(whatsappLine({ number: '+91 98290 12345' })).toBe(
      `${WHATSAPP_DEFAULT_LABEL}: https://wa.me/919829012345`,
    );
    expect(whatsappLine({ number: '', label: 'Chat' })).toBe('');
  });
});

describe('adding and removing the line', () => {
  const line = 'Message us on WhatsApp: https://wa.me/919829012345?text=Hi';

  it('adds the line once, after an empty line', () => {
    expect(addWhatsappLine('New villas in Kota.\n', line)).toBe(`New villas in Kota.\n\n${line}`);
    expect(addWhatsappLine('', line)).toBe(line);
    const once = addWhatsappLine('Villas.', line);
    expect(addWhatsappLine(once, line)).toBe(once);
    expect(addWhatsappLine('Villas.', '')).toBe('Villas.');
    expect(hasWhatsappLink(once)).toBe(true);
    expect(hasWhatsappLink('Call https://example.com/wa.me/1')).toBe(false);
  });

  it('removes only the WhatsApp lines', () => {
    const text = `Villas.\n\n${line}\n\nhttps://example.com`;
    expect(removeWhatsappLines(text)).toBe('Villas.\n\nhttps://example.com');
    expect(removeWhatsappLines(addWhatsappLine('Villas.', line))).toBe('Villas.');
    expect(removeWhatsappLines('No link here.\n')).toBe('No link here.\n');
  });

  it('tells WhatsApp links from other links', () => {
    expect(isWhatsappLink('https://wa.me/919829012345')).toBe(true);
    expect(isWhatsappLink('https://api.whatsapp.com/send?phone=91')).toBe(true);
    expect(isWhatsappLink('https://chat.whatsapp.com/AbC')).toBe(true);
    expect(isWhatsappLink('https://example.com/wa.me')).toBe(false);
    expect(isWhatsappLink('https://notwhatsapp.com')).toBe(false);
    expect(isWhatsappLink('not a link')).toBe(false);
  });
});
