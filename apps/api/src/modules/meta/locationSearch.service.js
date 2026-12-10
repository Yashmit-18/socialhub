import {
  AUDIENCE_PLACE_TYPES,
  AUDIENCE_SEARCH_ERRORS,
  CONNECTION_STATUS,
  SOCIAL_PLATFORMS,
  SOCIAL_PROVIDERS,
} from '@socialhub/shared';
import { AppError } from '../../lib/errors.js';
import {
  META_ERROR_KINDS,
  META_HOSTS,
  MetaApiError,
  metaRequest,
} from '../../integrations/meta/http.js';
import { facebookSettings, metaSettings } from '../../integrations/meta/settings.js';
import { SocialAccount, SocialConnection } from '../../models/index.js';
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

/**
 * The logins the search can be tried with, in order: a Page token, the Facebook login (user
 * token) behind those Pages, then the app's own token (app id | app secret). Meta does not
 * document which one its location search needs, so each is tried until one is answered.
 */
async function searchTokens(membership, settings) {
  const accounts = await SocialAccount.find({
    $and: [
      accessibleAccountFilter(membership),
      { platform: SOCIAL_PLATFORMS.FACEBOOK_PAGE, connectionStatus: CONNECTION_STATUS.ACTIVE },
    ],
  })
    .sort({ _id: 1 })
    .limit(20)
    .select('+accessToken connection');
  const tokens = [];
  const page = accounts.map((a) => a.getAccessToken()).find(Boolean);
  if (page) tokens.push({ kind: 'page', token: page, proof: true });
  const connectionIds = [...new Set(accounts.map((a) => String(a.connection)))];
  if (connectionIds.length) {
    const connections = await SocialConnection.find({
      _id: { $in: connectionIds },
      provider: SOCIAL_PROVIDERS.FACEBOOK_LOGIN,
    }).select('+accessToken');
    const user = connections.map((c) => c.getAccessToken()).find(Boolean);
    if (user) tokens.push({ kind: 'user', token: user, proof: true });
  }
  if (settings.appId && settings.appSecret) {
    tokens.push({ kind: 'app', token: `${settings.appId}|${settings.appSecret}`, proof: false });
  }
  return { tokens, hasPage: Boolean(page) };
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
  const { tokens, hasPage } = await searchTokens(membership, settings);
  if (!hasPage) {
    throw unavailable(
      'Connect a Facebook Page you can post to, then search for cities and states. Countries can be chosen without it.',
    );
  }
  let body = null;
  let refused = null;
  for (const { token, proof } of tokens) {
    try {
      body = await metaRequest(
        `${META_HOSTS.facebookGraph}/${metaSettings().graphVersion}/search`,
        {
          query: {
            type: 'adgeolocation',
            location_types: JSON.stringify([type]),
            q,
            limit: RESULTS_MAX,
            ...(country ? { country_code: country } : {}),
          },
          accessToken: token,
          ...(proof ? { appSecret: settings.appSecret } : {}),
        },
      );
      break;
    } catch (err) {
      if (!(err instanceof MetaApiError)) throw err;
      // Busy or unreachable: trying another login would not help.
      if (err.kind === META_ERROR_KINDS.TRANSIENT || err.kind === META_ERROR_KINDS.RATE_LIMITED) {
        throw new AppError(
          502,
          E.SEARCH_FAILED,
          'Facebook is busy and could not search places just now. Please try again in a minute.',
          { retryable: true },
        );
      }
      refused = err;
    }
  }
  if (!body) {
    // Every login was refused: Facebook does not let this app search places (yet).
    throw unavailable(
      `Facebook does not let SocialHub search cities and states yet${
        refused?.message ? ` (Facebook said: ${refused.message.slice(0, 160)})` : ''
      }. You can still choose countries. City and state search usually needs Facebook's approval of the app for ads features.`,
    );
  }
  const rows = Array.isArray(body?.data) ? body.data : [];
  const items = rows
    .filter((row) => row?.type === type && /^\d{1,20}$/.test(String(row?.key)) && row?.name)
    .slice(0, RESULTS_MAX)
    .map((row) => placeOf(row, type));
  return { items };
}
