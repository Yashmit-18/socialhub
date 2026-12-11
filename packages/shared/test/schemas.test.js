import { describe, expect, it } from 'vitest';
import {
  accountAccessSchema,
  changePasswordSchema,
  createInvitationSchema,
  createWorkspaceSchema,
  fieldErrorsFromIssues,
  loginSchema,
  registerSchema,
  updateWorkspaceSchema,
} from '../src/index.js';

describe('auth schemas', () => {
  it('normalises email and accepts a valid registration', () => {
    const result = registerSchema.parse({
      name: '  Ada Lovelace ',
      email: '  Ada@Example.COM ',
      password: 'analytical1',
    });
    expect(result).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      password: 'analytical1',
    });
  });

  it('enforces the password policy', () => {
    const short = registerSchema.safeParse({ name: 'A', email: 'a@b.co', password: 'a1' });
    const noDigit = registerSchema.safeParse({
      name: 'A',
      email: 'a@b.co',
      password: 'abcdefghij',
    });
    const tooLong = registerSchema.safeParse({
      name: 'A',
      email: 'a@b.co',
      password: `a1${'é'.repeat(40)}`,
    });
    expect(short.success).toBe(false);
    expect(noDigit.success).toBe(false);
    expect(tooLong.success).toBe(false);
  });

  it('rejects unknown keys (operator injection guard)', () => {
    const result = loginSchema.safeParse({ email: 'a@b.co', password: 'x', $where: '1' });
    expect(result.success).toBe(false);
  });

  it('rejects non-string credentials', () => {
    const result = loginSchema.safeParse({ email: { $gt: '' }, password: 'x' });
    expect(result.success).toBe(false);
  });

  it('requires a new password that differs from the current one', () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: 'same1234',
      newPassword: 'same1234',
    });
    expect(result.success).toBe(false);
    expect(fieldErrorsFromIssues(result.error.issues)).toHaveProperty('newPassword');
  });
});

describe('workspace schemas', () => {
  it('validates slugs and time zones', () => {
    expect(
      createWorkspaceSchema.safeParse({
        name: 'Acme',
        slug: 'acme-social',
        timezone: 'Asia/Kolkata',
      }).success,
    ).toBe(true);
    expect(createWorkspaceSchema.safeParse({ name: 'Acme', slug: 'Bad Slug' }).success).toBe(false);
    expect(createWorkspaceSchema.safeParse({ name: 'Acme', slug: 'api' }).success).toBe(false);
    expect(
      createWorkspaceSchema.safeParse({ name: 'Acme', timezone: 'Mars/Olympus' }).success,
    ).toBe(false);
  });

  it('requires at least one field on update', () => {
    expect(updateWorkspaceSchema.safeParse({}).success).toBe(false);
    expect(updateWorkspaceSchema.safeParse({ name: 'New name' }).success).toBe(true);
  });
});

describe('membership schemas', () => {
  it('never accepts OWNER as an invitation role', () => {
    expect(createInvitationSchema.safeParse({ email: 'a@b.co', role: 'OWNER' }).success).toBe(
      false,
    );
    expect(createInvitationSchema.safeParse({ email: 'a@b.co', role: 'EDITOR' }).success).toBe(
      true,
    );
  });

  it('only allows an account list in SELECTED mode', () => {
    const id = '507f1f77bcf86cd799439011';
    expect(accountAccessSchema.safeParse({ mode: 'ALL', socialAccountIds: [id] }).success).toBe(
      false,
    );
    expect(
      accountAccessSchema.safeParse({ mode: 'SELECTED', socialAccountIds: [id] }).success,
    ).toBe(true);
    expect(accountAccessSchema.parse({ mode: 'ALL' })).toEqual({
      mode: 'ALL',
      socialAccountIds: [],
    });
    expect(
      accountAccessSchema.safeParse({ mode: 'SELECTED', socialAccountIds: ['nope'] }).success,
    ).toBe(false);
  });
});

describe('posting schedule', () => {
  it('keeps slots in week order without duplicates', () => {
    const result = updateWorkspaceSchema.parse({
      postingSlots: [
        { weekday: 6, time: '09:00' },
        { weekday: 0, time: '18:00' },
        { weekday: 0, time: '08:30' },
        { weekday: 6, time: '09:00' },
      ],
    });
    expect(result.postingSlots).toEqual([
      { weekday: 0, time: '08:30' },
      { weekday: 0, time: '18:00' },
      { weekday: 6, time: '09:00' },
    ]);
    expect(updateWorkspaceSchema.parse({ postingSlots: [] }).postingSlots).toEqual([]);
  });

  it('refuses impossible days and times', () => {
    for (const slot of [
      { weekday: -1, time: '10:00' },
      { weekday: 1.5, time: '10:00' },
      { weekday: 1, time: '10:60' },
      { weekday: 1, time: '10:00:00' },
      { weekday: 1 },
    ]) {
      expect(updateWorkspaceSchema.safeParse({ postingSlots: [slot] }).success).toBe(false);
    }
  });
});

describe('weekly themes', () => {
  it('keeps one theme per day, sorted by day', async () => {
    const { weeklyThemesSchema } = await import('../src/index.js');
    expect(
      weeklyThemesSchema.parse([
        { weekday: 4, theme: ' Special offer ' },
        { weekday: 0, theme: 'A practical tip' },
      ]),
    ).toEqual([
      { weekday: 0, theme: 'A practical tip' },
      { weekday: 4, theme: 'Special offer' },
    ]);
    expect(
      weeklyThemesSchema.safeParse([
        { weekday: 0, theme: 'a' },
        { weekday: 0, theme: 'b' },
      ]).success,
    ).toBe(false);
    expect(weeklyThemesSchema.safeParse([{ weekday: 7, theme: 'a' }]).success).toBe(false);
    expect(weeklyThemesSchema.safeParse([{ weekday: 1, theme: '' }]).success).toBe(false);
  });
});

describe('property poster details', () => {
  it('keeps each part on one line, leaves out empty facts and lines, and fills defaults', async () => {
    const { propertyPosterSchema, PROPERTY_POSTER_LIMITS } = await import('../src/index.js');
    const details = propertyPosterSchema.parse({
      headline: '  More than a Home,\n',
      headlineAccent: 'A Luxury   Villa Lifestyle',
      facts: [
        { label: 'Plot Size', value: '30 ft × 40 ft' },
        { label: ' ', value: '' },
      ],
      amenities: ['Gated Community', '', 'Temple'],
      benefits: ['Easy & Flexible Payment Plan'],
      phone: '+91 95495 68999',
    });
    expect(details).toMatchObject({
      headline: 'More than a Home,',
      headlineAccent: 'A Luxury Villa Lifestyle',
      facts: [{ label: 'Plot Size', value: '30 ft × 40 ft' }],
      amenities: ['Gated Community', 'Temple'],
      benefits: ['Easy & Flexible Payment Plan'],
      phone: '+91 95495 68999',
      registration: '',
      cta: '',
    });
    expect(propertyPosterSchema.parse({})).toMatchObject({ facts: [], amenities: [], badge: '' });

    const tooMany = (n, item) => Array.from({ length: n }, () => item);
    expect(
      propertyPosterSchema.safeParse({
        amenities: tooMany(PROPERTY_POSTER_LIMITS.AMENITIES_MAX + 1, 'Gym'),
      }).success,
    ).toBe(false);
    expect(
      propertyPosterSchema.safeParse({
        facts: tooMany(PROPERTY_POSTER_LIMITS.FACTS_MAX + 1, { label: 'a', value: 'b' }),
      }).success,
    ).toBe(false);
    expect(
      propertyPosterSchema.safeParse({ phone: '9'.repeat(PROPERTY_POSTER_LIMITS.PHONE_MAX + 1) })
        .success,
    ).toBe(false);
    expect(propertyPosterSchema.safeParse({ price: '₹50 lakh' }).success).toBe(false);
    expect(propertyPosterSchema.safeParse({ headline: 5 }).success).toBe(false);
    expect(
      updateWorkspaceSchema.safeParse({ propertyPoster: { headline: 'Royal Prime' } }).success,
    ).toBe(true);
  });
});
