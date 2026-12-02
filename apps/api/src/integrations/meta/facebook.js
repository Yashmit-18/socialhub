/**
 * Facebook Login + Graph API calls used to connect Facebook identities and discover the
 * Pages (and Page-linked Instagram professional accounts) they manage.
 * Official endpoints only; every call is server-side.
 */
import { facebookSettings, metaSettings } from './settings.js';
import {
  META_ERROR_KINDS,
  META_HOSTS,
  countFrom,
  dateFromEpoch,
  expiryFromSeconds,
  metaRequest,
  scopesFrom,
} from './http.js';

const MAX_PAGE_REQUESTS = 50;

function settings() {
  const fb = facebookSettings();
  if (!fb) throw new Error('Facebook Login is not configured');
  return fb;
}

const graphUrl = (path) => `${META_HOSTS.facebookGraph}/${metaSettings().graphVersion}${path}`;

export function isFacebookConfigured() {
  return Boolean(facebookSettings());
}

export function facebookAuthorizationUrl({ state, rerequest = false }) {
  const fb = settings();
  const url = new URL(`${META_HOSTS.facebookDialog}/${metaSettings().graphVersion}/dialog/oauth`);
  url.searchParams.set('client_id', fb.appId);
  url.searchParams.set('redirect_uri', fb.redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('response_type', 'code');
  if (fb.loginConfigId) {
    // Facebook Login for Business: the configuration defines the permissions.
    url.searchParams.set('config_id', fb.loginConfigId);
  } else {
    url.searchParams.set('scope', fb.scopes.join(','));
  }
  // Re-prompt for permissions the person previously declined.
  if (rerequest) url.searchParams.set('auth_type', 'rerequest');
  return url.toString();
}

/** Authorization code -> short-lived user token. */
export async function exchangeCode(code) {
  const fb = settings();
  const body = await metaRequest(graphUrl('/oauth/access_token'), {
    query: {
      client_id: fb.appId,
      client_secret: fb.appSecret,
      redirect_uri: fb.redirectUri,
      code,
    },
  });
  return { accessToken: body.access_token, expiresAt: expiryFromSeconds(body.expires_in) };
}

/** Short-lived -> long-lived (~60 day) user token. Page tokens derived from it do not expire. */
export async function exchangeForLongLivedToken(shortLivedToken) {
  const fb = settings();
  const body = await metaRequest(graphUrl('/oauth/access_token'), {
    query: {
      grant_type: 'fb_exchange_token',
      client_id: fb.appId,
      client_secret: fb.appSecret,
      fb_exchange_token: shortLivedToken,
    },
  });
  return { accessToken: body.access_token, expiresAt: expiryFromSeconds(body.expires_in) };
}

export async function fetchProfile(accessToken) {
  const fb = settings();
  const body = await metaRequest(graphUrl('/me'), {
    query: { fields: 'id,name,picture.width(200).height(200)' },
    accessToken,
    appSecret: fb.appSecret,
  });
  return {
    id: String(body.id),
    name: body.name ?? null,
    pictureUrl: body.picture?.data?.url ?? null,
  };
}

export async function fetchPermissions(accessToken) {
  const fb = settings();
  const body = await metaRequest(graphUrl('/me/permissions'), {
    accessToken,
    appSecret: fb.appSecret,
  });
  const granted = [];
  const declined = [];
  for (const row of body.data ?? []) {
    if (row.status === 'granted') granted.push(row.permission);
    else declined.push(row.permission);
  }
  return { granted, declined };
}

/**
 * debug_token's granular_scopes: for each permission, the object ids (Page ids for pages_*)
 * the person granted it for. Absent target_ids means the permission is not limited to objects.
 */
function granularScopesFrom(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => typeof row?.scope === 'string')
    .map((row) => ({
      scope: row.scope,
      targetIds: Array.isArray(row.target_ids) ? row.target_ids.map(String) : null,
    }));
}

/** Token introspection with the app access token: validity, expiry and data-access expiry. */
export async function debugToken(inputToken) {
  const fb = settings();
  const body = await metaRequest(graphUrl('/debug_token'), {
    query: { input_token: inputToken },
    accessToken: `${fb.appId}|${fb.appSecret}`,
  });
  const data = body.data ?? {};
  return {
    isValid: data.is_valid === true,
    appId: data.app_id ? String(data.app_id) : null,
    /** Token type as Meta reports it (e.g. USER, PAGE, SYSTEM_USER), null when absent. */
    type: typeof data.type === 'string' ? data.type : null,
    userId: data.user_id ? String(data.user_id) : null,
    expiresAt: dateFromEpoch(data.expires_at),
    dataAccessExpiresAt: dateFromEpoch(data.data_access_expires_at),
    scopes: scopesFrom(data.scopes),
    granularScopes: granularScopesFrom(data.granular_scopes),
    error: data.error
      ? {
          code: Number(data.error.code),
          subcode: Number(data.error.subcode),
          message: data.error.message,
        }
      : null,
  };
}

const PAGE_FIELDS = [
  'id',
  'name',
  'category',
  'tasks',
  'access_token',
  'picture.width(200).height(200)',
];
const INSTAGRAM_FIELD = 'instagram_business_account{id,username,name,profile_picture_url}';

/**
 * Whether this server's Facebook Login asks for Instagram access (`instagram_basic`). With a
 * login configuration the configuration decides, so the linked Instagram account is requested.
 */
export function facebookLoginIncludesInstagram(fb = facebookSettings()) {
  if (!fb) return false;
  return Boolean(fb.loginConfigId) || fb.scopes.includes('instagram_basic');
}

function pageFromGraph(page, tasks) {
  const ig = page.instagram_business_account;
  return {
    id: String(page.id),
    name: page.name,
    category: page.category ?? null,
    tasks,
    accessToken: page.access_token ?? null,
    pictureUrl: page.picture?.data?.url ?? null,
    instagram: ig?.id
      ? {
          id: String(ig.id),
          username: ig.username ?? null,
          name: ig.name ?? null,
          pictureUrl: ig.profile_picture_url ?? null,
        }
      : null,
  };
}

/** The Page fields read from /me/accounts: the linked Instagram account only when asked for. */
export function managedPageFields(fb = facebookSettings()) {
  return [...PAGE_FIELDS, ...(facebookLoginIncludesInstagram(fb) ? [INSTAGRAM_FIELD] : [])].join(
    ',',
  );
}

/**
 * Every Page the identity has a role on, following cursor pagination. One identity commonly
 * manages many Pages — never assume one.
 */
export async function fetchManagedPages(accessToken) {
  const fb = settings();
  const pages = [];
  let after;
  for (let i = 0; i < MAX_PAGE_REQUESTS; i += 1) {
    const body = await metaRequest(graphUrl('/me/accounts'), {
      query: { fields: managedPageFields(fb), limit: 100, after },
      accessToken,
      appSecret: fb.appSecret,
    });
    for (const page of body.data ?? []) {
      pages.push(pageFromGraph(page, Array.isArray(page.tasks) ? page.tasks : []));
    }
    after = body.paging?.next ? body.paging?.cursors?.after : undefined;
    if (!after) break;
  }
  return pages;
}

/**
 * Pages read one by one by id with the user token. Used for Pages the person granted to the
 * app (debug_token granular_scopes) that /me/accounts does not list, which is what Meta does
 * when the access comes through a business portfolio rather than a Page role. Meta has no
 * `tasks` field on this read, so tasks is null (unknown). A Page Meta refuses to read
 * (permission or invalid request), or returns without a Page token, is skipped.
 */
export async function fetchPagesByIds(accessToken, pageIds) {
  const fb = settings();
  const fields = managedPageFields(fb)
    .split(',')
    .filter((f) => f !== 'tasks')
    .join(',');
  const pages = [];
  for (const id of pageIds) {
    let body;
    try {
      body = await metaRequest(graphUrl(`/${encodeURIComponent(id)}`), {
        query: { fields },
        accessToken,
        appSecret: fb.appSecret,
      });
    } catch (error) {
      // Only "this Page cannot be read" skips the Page. A login, rate-limit or outage error
      // must surface, or a sync would treat the Page as lost.
      if (
        error?.kind === META_ERROR_KINDS.PERMISSION_DENIED ||
        error?.kind === META_ERROR_KINDS.INVALID_REQUEST
      ) {
        continue;
      }
      throw error;
    }
    if (!body?.id || !body.access_token) continue;
    pages.push(pageFromGraph(body, null));
  }
  return pages;
}

/**
 * Follower count of one Page or Page-linked Instagram professional account
 * (GET /{id}?fields=followers_count). Page: "Number of page followers", read with the Page
 * token (needs pages_read_engagement). IG User: "Total number of Instagram users following
 * the user" (needs instagram_basic + pages_read_engagement). Requested separately from
 * /me/accounts so that a refused follower read can never break Page discovery.
 * Returns null when Meta answers without the field.
 */
export async function fetchFollowersCount(nodeId, accessToken) {
  const fb = settings();
  const body = await metaRequest(graphUrl(`/${encodeURIComponent(nodeId)}`), {
    query: { fields: 'followers_count' },
    accessToken,
    appSecret: fb.appSecret,
  });
  return countFrom(body?.followers_count);
}

/** Removes this app's authorization for the identity (all workspaces!). Callers must check. */
export async function revokeAppAuthorization(accessToken) {
  const fb = settings();
  await metaRequest(graphUrl('/me/permissions'), {
    method: 'DELETE',
    accessToken,
    appSecret: fb.appSecret,
  });
}
