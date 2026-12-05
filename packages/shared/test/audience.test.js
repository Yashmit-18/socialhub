import { describe, expect, it } from 'vitest';
import {
  AUDIENCE_MODES,
  audiencePlaceCount,
  audienceSchema,
  audienceSearchQuerySchema,
  contentPackageInputSchema,
  hasAudience,
  toGeoLocations,
} from '../src/index.js';

const pune = { key: '1035921', name: 'Pune', detail: 'Maharashtra, India' };

describe('audienceSchema', () => {
  it('is null (everyone) unless set', () => {
    expect(audienceSchema.parse(undefined)).toBeNull();
    expect(contentPackageInputSchema.parse({}).audience).toBeNull();
  });

  it('fills in the mode and empty lists', () => {
    expect(audienceSchema.parse({ countries: ['IN'] })).toEqual({
      mode: AUDIENCE_MODES.PREFER,
      countries: ['IN'],
      regions: [],
      cities: [],
    });
    expect(audienceSchema.parse({ mode: 'ONLY', cities: [pune] }).cities).toEqual([pune]);
  });

  it('refuses an audience with no place, bad codes, unknown fields and repeats', () => {
    expect(audienceSchema.safeParse({ mode: 'PREFER' }).success).toBe(false);
    expect(audienceSchema.safeParse({ countries: ['india'] }).success).toBe(false);
    expect(audienceSchema.safeParse({ countries: ['IN', 'IN'] }).success).toBe(false);
    expect(audienceSchema.safeParse({ cities: [pune, pune] }).success).toBe(false);
    expect(audienceSchema.safeParse({ cities: [{ ...pune, key: 'abc' }] }).success).toBe(false);
    expect(audienceSchema.safeParse({ countries: ['IN'], radius: 5 }).success).toBe(false);
    expect(audienceSchema.safeParse({ mode: 'SOME', countries: ['IN'] }).success).toBe(false);
  });

  it('keeps to Meta limits', () => {
    const many = Array.from({ length: 26 }, (_, i) =>
      String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
    );
    expect(audienceSchema.safeParse({ countries: many }).success).toBe(false);
    expect(audienceSchema.safeParse({ countries: many.slice(0, 25) }).success).toBe(true);
  });
});

describe('audience helpers', () => {
  it('builds geo_locations with keys only', () => {
    const audience = audienceSchema.parse({ countries: ['IN'], cities: [pune] });
    expect(hasAudience(audience)).toBe(true);
    expect(audiencePlaceCount(audience)).toBe(2);
    expect(toGeoLocations(audience)).toEqual({ countries: ['IN'], cities: [{ key: '1035921' }] });
    expect(toGeoLocations(null)).toBeNull();
    expect(hasAudience({ countries: [], regions: [], cities: [] })).toBe(false);
  });

  it('checks the search query', () => {
    expect(audienceSearchQuerySchema.parse({ q: ' Pu ' })).toEqual({ q: 'Pu', type: 'city' });
    expect(audienceSearchQuerySchema.safeParse({ q: 'P' }).success).toBe(false);
    expect(audienceSearchQuerySchema.safeParse({ q: 'Pune', type: 'zip' }).success).toBe(false);
    expect(audienceSearchQuerySchema.parse({ q: 'Ma', type: 'region', country: 'IN' })).toEqual({
      q: 'Ma',
      type: 'region',
      country: 'IN',
    });
  });
});
