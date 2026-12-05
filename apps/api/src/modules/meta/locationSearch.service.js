import {
  AUDIENCE_PLACE_TYPES,
  AUDIENCE_SEARCH_ERRORS,
  CONNECTION_STATUS,
  SOCIAL_PLATFORMS,
} from '@socialhub/shared';
import { AppError } from '../../lib/errors.js';
import { META_HOSTS, MetaApiError, metaRequest } from '../../integrations/meta/http.js';
import { facebookSettings, metaSettings } from '../../integrations/meta/settings.js';
import { SocialAccount } from '../../models/index.js';
import { accessibleAccountFilter } from '../socialAccounts/socialAccount.service.js';

/**
 * Finds regions and cities by name for a post's audience location, with Meta's location
 * search (GET /search?type=adgeolocation), which gives the keys Page posts take in
 * `geo_locations`. It is called with the token of a connected Facebook Page the person may
 * use. Countries need no search: they are ISO codes the website lists itself.
 */
const RESULTS_MAX = 10;
const E = AUDIENCE_SEARCH_ERRORS;

const unavailable = (message) => new AppError(503, E.SEARCH_UNAVAILABLE, message);

async function searchToken(membership) {
  const accounts = await SocialAccount.find({
    $and: [
      accessibleAccountFilter(membership),
      { platform: SOCIAL_PLATFORMS.FACEBOOK_PAGE, connectionStatus: CONNECTION_STATUS.ACTIVE },
    ],
  })
    .sort({ _id: 1 })
    .limit(20)
    .select('+accessToken');
  for (const account of accounts) {
    const token = account.getAccessToken();
    if (token) return token;
  }
  return null;
}

/** What a person sees for one place: "Pune" with "Maharashtra, India". */
function placeOf(row, type) {
  const detail =
    type === AUDIENCE_PLACE_TYPES.CITY
      ? [row.region, row.country_name ?? row.country_code]
      : [row.country_name ?? row.country_code];
  return {
    key: String(row.key),
    name: String(row.name),
    detail: detail.filter(Boolean).join(', '),
    countryCode: row.country_code ?? null,
  };
}

export async function searchLocations(membership, { q, type, country }) {
  const settings = facebookSettings();
  if (!settings) {
    throw unavailable('Searching for places needs the Facebook app to be set up on this server.');
  }
  const accessToken = await searchToken(membership);
  if (!accessToken) {
    throw unavailable(
      'Connect a Facebook Page you can post to, then search for cities and states. Countries can be chosen without it.',
    );
  }
  let body;
  try {
    body = await metaRequest(`${META_HOSTS.facebookGraph}/${metaSettings().graphVersion}/search`, {
      query: {
        type: 'adgeolocation',
        location_types: JSON.stringify([type]),
        q,
        limit: RESULTS_MAX,
        ...(country ? { country_code: country } : {}),
      },
      accessToken,
      appSecret: settings.appSecret,
    });
  } catch (err) {
    if (!(err instanceof MetaApiError)) throw err;
    throw new AppError(502, E.SEARCH_FAILED, `Facebook could not search places: ${err.message}`);
  }
  const rows = Array.isArray(body?.data) ? body.data : [];
  const items = rows
    .filter((row) => row?.type === type && /^\d{1,20}$/.test(String(row?.key)) && row?.name)
    .slice(0, RESULTS_MAX)
    .map((row) => placeOf(row, type));
  return { items };
}
