import { z } from 'zod';

/**
 * Audience location for Facebook Page posts: the places whose people a post is meant for.
 *
 * Meta's Page publishing endpoints (/feed, /photos, /videos) take two location options:
 * - PREFER (`feed_targeting`): people in these places are more likely to see the post in
 *   their feed; others are less likely, but may still see it. Reach is not guaranteed.
 * - ONLY (`targeting`): only people in these places can see the post at all.
 *
 * Places are countries (ISO 3166-1 alpha-2 codes) and regions and cities named by the keys
 * Meta's location search returns. Instagram has no such option and ignores it.
 */
export const AUDIENCE_MODES = Object.freeze({ PREFER: 'PREFER', ONLY: 'ONLY' });

/** Meta's documented maximums for geo_locations. */
export const AUDIENCE_LIMITS = Object.freeze({
  COUNTRIES_MAX: 25,
  REGIONS_MAX: 200,
  CITIES_MAX: 250,
  PLACE_NAME_MAX: 200,
  SEARCH_MIN: 2,
  SEARCH_MAX: 100,
});

/** Why a place search could not be answered (error `code` of GET /meta/locations). */
export const AUDIENCE_SEARCH_ERRORS = Object.freeze({
  /** No Meta app on this server, or no connected Facebook Page the person can use. */
  SEARCH_UNAVAILABLE: 'LOCATION_SEARCH_UNAVAILABLE',
  /** Facebook refused or failed the search. */
  SEARCH_FAILED: 'LOCATION_SEARCH_FAILED',
});

/** Kinds of place a person can search Meta for (countries are picked from a fixed list). */
export const AUDIENCE_PLACE_TYPES = Object.freeze({ CITY: 'city', REGION: 'region' });

const A = AUDIENCE_LIMITS;
const countryCodeSchema = z
  .string()
  .regex(/^[A-Z]{2}$/, { error: 'Countries are two-letter codes, like IN or US' });

/** A region or city as Meta's search named it. `detail` is shown only ("Maharashtra, India"). */
const placeSchema = z.strictObject({
  key: z.string().regex(/^\d{1,20}$/, { error: 'Pick places from the search results' }),
  name: z.string().trim().min(1).max(A.PLACE_NAME_MAX),
  detail: z.string().trim().max(A.PLACE_NAME_MAX).default(''),
});

const uniqueBy = (key) => (list) => new Set(list.map(key)).size === list.length;
const placeList = (max, label) =>
  z
    .array(placeSchema)
    .max(max, { error: `Choose at most ${max} ${label}` })
    .refine(
      uniqueBy((p) => p.key),
      { error: `Each of the ${label} can only be listed once` },
    )
    .default([]);

/** A draft's audience: `null` (the default) means everyone, as before. */
export const audienceSchema = z
  .strictObject({
    mode: z.enum(Object.values(AUDIENCE_MODES)).default(AUDIENCE_MODES.PREFER),
    countries: z
      .array(countryCodeSchema)
      .max(A.COUNTRIES_MAX, { error: `Choose at most ${A.COUNTRIES_MAX} countries` })
      .refine(
        uniqueBy((c) => c),
        { error: 'Each country can only be listed once' },
      )
      .default([]),
    regions: placeList(A.REGIONS_MAX, 'states or regions'),
    cities: placeList(A.CITIES_MAX, 'cities'),
  })
  .refine((a) => a.countries.length + a.regions.length + a.cities.length > 0, {
    error: 'Choose at least one place, or remove the audience location',
  })
  .nullable()
  .default(null);

/** True when an audience names at least one place. */
export function hasAudience(audience) {
  return Boolean(
    audience && (audience.countries?.length || audience.regions?.length || audience.cities?.length),
  );
}

/** How many places an audience names. */
export function audiencePlaceCount(audience) {
  if (!audience) return 0;
  return (
    (audience.countries?.length ?? 0) +
    (audience.regions?.length ?? 0) +
    (audience.cities?.length ?? 0)
  );
}

/** Meta's `geo_locations` object for an audience, or null when it names no place. */
export function toGeoLocations(audience) {
  if (!hasAudience(audience)) return null;
  const geo = {};
  if (audience.countries?.length) geo.countries = [...audience.countries];
  if (audience.regions?.length) geo.regions = audience.regions.map((r) => ({ key: r.key }));
  if (audience.cities?.length) geo.cities = audience.cities.map((c) => ({ key: c.key }));
  return geo;
}

/** GET /workspaces/:id/meta/locations: search Meta for regions or cities by name. */
export const audienceSearchQuerySchema = z.strictObject({
  q: z
    .string()
    .trim()
    .min(A.SEARCH_MIN, { error: `Type at least ${A.SEARCH_MIN} letters` })
    .max(A.SEARCH_MAX),
  type: z.enum(Object.values(AUDIENCE_PLACE_TYPES)).default(AUDIENCE_PLACE_TYPES.CITY),
  country: countryCodeSchema.optional(),
});
