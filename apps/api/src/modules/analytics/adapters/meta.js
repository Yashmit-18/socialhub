import { SOCIAL_PLATFORMS, SOCIAL_PROVIDERS } from '@socialhub/shared';
import {
  META_ERROR_KINDS,
  META_HOSTS,
  MetaApiError,
  metaRequest,
} from '../../../integrations/meta/http.js';
import { facebookSettings, metaSettings } from '../../../integrations/meta/settings.js';
import { AnalyticsError, ANALYTICS_ERROR_CODES, fromMetaError } from '../analyticsError.js';

/**
 * Meta insights through the official Graph API (docs/ANALYTICS.md, "Meta insights"). Runs
 * only with ANALYTICS_MODE=live (off by default), GET requests only.
 *
 * Facebook Pages are read in layers, each with the permission it needs. A permission the login
 * has not granted costs only the numbers it unlocks: they stay unavailable (never 0), the
 * permission is reported back (`missingPermissions`), and everything else is still read.
 *
 *   pages_read_engagement    required. Followers of the Page (followers_count, today only), and
 *                            for a video post its views, likes and comments, read from the Video
 *                            itself. Checked against real Pages on 2026-11-30.
 *   pages_read_user_content  likes, comments and shares of a feed post (text, photo, album).
 *                            Without it Meta refuses those fields (error 10), as seen on
 *                            2026-11-30.
 *   read_insights            Page insights per day and a post's views and unique viewers.
 *                            Tested against a simulated Meta only; Meta reports them only for
 *                            Pages with 100 or more likes.
 *
 * Metric names follow Meta's documentation as checked on 2026-11-23 (impressions and
 * page_fans are retired; views and unique viewers replace them):
 *  - Facebook Page, GET /{page-id}/insights, period=day, at most 90 days per request:
 *      page_media_view → views, page_total_media_view_unique → reach,
 *      page_post_engagements → engagement, page_follows → followers, page_views_total → profileVisits
 *  - Instagram account, GET /{ig-user-id}/insights, period=day, metric_type=total_value (one
 *    total per request, so one request per day): reach, views, total_interactions → engagement,
 *    likes, comments, shares, saves; followers from the followers_count field (today only).
 *    Needs instagram_manage_insights (Facebook Login) or instagram_business_manage_insights.
 *    Instagram is all or nothing: without its permissions the sync stops before calling Meta.
 *  - Posts: Facebook post_media_view, post_total_media_view_unique and the post's like,
 *    comment and share counts; Instagram media reach, views, likes, comments, saved, shares,
 *    total_interactions.
 * A metric Meta does not return is left out (unavailable). Nothing is ever estimated.
 */
const E = ANALYTICS_ERROR_CODES;
const DAY_S = 86_400;

/** What a login must have granted before anything is asked of Meta. */
export const INSIGHT_SCOPES = Object.freeze({
  FACEBOOK_PAGE: Object.freeze(['pages_read_engagement']),
  INSTAGRAM_VIA_FACEBOOK: Object.freeze([
    'instagram_basic',
    'instagram_manage_insights',
    'pages_read_engagement',
  ]),
  INSTAGRAM_LOGIN: Object.freeze([
    'instagram_business_basic',
    'instagram_business_manage_insights',
  ]),
  /** Unified Login: no Page involved, so pages_read_engagement is not needed. */
  INSTAGRAM_UNIFIED_LOGIN: Object.freeze(['instagram_basic', 'instagram_manage_insights']),
});

/** Facebook permissions that unlock more numbers; a sync runs without them. */
export const FACEBOOK_OPTIONAL_SCOPES = Object.freeze({
  INSIGHTS: 'read_insights',
  USER_CONTENT: 'pages_read_user_content',
});

const FACEBOOK_DAILY = Object.freeze({
  page_media_view: 'views',
  page_total_media_view_unique: 'reach',
  page_post_engagements: 'engagement',
  page_follows: 'followers',
  page_views_total: 'profileVisits',
});
const INSTAGRAM_DAILY = Object.freeze({
  reach: 'reach',
  views: 'views',
  total_interactions: 'engagement',
  likes: 'likes',
  comments: 'comments',
  shares: 'shares',
  saves: 'saves',
});
const FACEBOOK_POST = Object.freeze({
  post_media_view: 'views',
  post_total_media_view_unique: 'reach',
});
const INSTAGRAM_MEDIA = Object.freeze({
  reach: 'reach',
  views: 'views',
  likes: 'likes',
  comments: 'comments',
  saved: 'saves',
  shares: 'shares',
  total_interactions: 'engagement',
});

const viaInstagramLogin = (connection) => connection?.provider === SOCIAL_PROVIDERS.INSTAGRAM_LOGIN;
const platformName = (account) =>
  account.platform === SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT ? 'Instagram' : 'Facebook';

function requiredScopes(account, connection) {
  if (account.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE) return INSIGHT_SCOPES.FACEBOOK_PAGE;
  if (viaInstagramLogin(connection)) return INSIGHT_SCOPES.INSTAGRAM_LOGIN;
  return connection?.provider === SOCIAL_PROVIDERS.INSTAGRAM_UNIFIED_LOGIN
    ? INSIGHT_SCOPES.INSTAGRAM_UNIFIED_LOGIN
    : INSIGHT_SCOPES.INSTAGRAM_VIA_FACEBOOK;
}

/** Refuses before calling Meta when the login lacks what reading this account needs at all. */
export function assertInsightScopes(account, connection) {
  const granted = new Set(connection?.grantedScopes ?? []);
  const missing = requiredScopes(account, connection).filter((scope) => !granted.has(scope));
  if (missing.length) {
    throw new AnalyticsError(
      E.PERMISSION_MISSING,
      `This login has not granted the permissions needed to read insights: ${missing.join(', ')}. Reconnect it with these permissions to read insights.`,
    );
  }
}

function client(account, connection, accessToken) {
  const instagramLogin = viaInstagramLogin(connection);
  const host = instagramLogin ? META_HOSTS.instagramGraph : META_HOSTS.facebookGraph;
  const root = `${host}/${metaSettings().graphVersion}`;
  const appSecret = instagramLogin ? undefined : facebookSettings()?.appSecret;
  return {
    root,
    get: (path, query) =>
      metaRequest(`${root}/${path}`, { query, accessToken, appSecret }).catch((err) => {
        throw fromMetaError(err, platformName(account));
      }),
  };
}

const isInvalidMetric = (err) =>
  err instanceof AnalyticsError &&
  err.code === E.PLATFORM_REJECTED &&
  err.cause instanceof MetaApiError &&
  err.cause.kind === META_ERROR_KINDS.INVALID_REQUEST;

/**
 * Asks for several metrics at once; if Meta refuses the request because of one metric name
 * (retired or not available for this account), asks for each metric on its own and keeps those
 * that work. Returns { data, refused: [names] }.
 */
async function insightsWithFallback(api, path, names, query) {
  try {
    const body = await api.get(path, { ...query, metric: names.join(',') });
    return { data: body?.data ?? [], refused: [] };
  } catch (err) {
    if (!isInvalidMetric(err) || names.length === 1) throw err;
  }
  const data = [];
  const refused = [];
  for (const name of names) {
    try {
      const body = await api.get(path, { ...query, metric: name });
      data.push(...(body?.data ?? []));
    } catch (err) {
      if (!isInvalidMetric(err)) throw err;
      refused.push(name);
    }
  }
  return { data, refused };
}

const numberOrNull = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

/** Page insights report a day by the end of its period: the reported day is end_time − 1 day. */
const reportedDay = (endTime) =>
  new Date(Date.parse(endTime) - DAY_S * 1000).toISOString().slice(0, 10);

const unixStart = (day) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);

async function facebookDays(api, account, days) {
  const names = Object.keys(FACEBOOK_DAILY);
  const since = days[0];
  const until = new Date(Date.parse(`${days.at(-1)}T00:00:00Z`) + DAY_S * 1000)
    .toISOString()
    .slice(0, 10);
  const { data, refused } = await insightsWithFallback(
    api,
    `${encodeURIComponent(account.externalId)}/insights`,
    names,
    { period: 'day', since, until },
  );
  const byDay = new Map(days.map((day) => [day, {}]));
  const reported = new Set();
  for (const series of data) {
    const key = FACEBOOK_DAILY[series?.name];
    if (!key || series.period !== 'day') continue;
    for (const point of series.values ?? []) {
      const day = point?.end_time ? reportedDay(point.end_time) : null;
      const value = numberOrNull(point?.value);
      if (!day || !byDay.has(day) || value === null) continue;
      byDay.get(day)[key] = value;
      reported.add(key);
    }
  }
  return { byDay, reported, refused };
}

async function instagramDays(api, account, days) {
  const names = Object.keys(INSTAGRAM_DAILY);
  const path = `${encodeURIComponent(account.externalId)}/insights`;
  const byDay = new Map(days.map((day) => [day, {}]));
  const reported = new Set();
  let refused = [];
  // metric_type=total_value returns one total for the range asked, so ask one day at a time.
  for (const day of days) {
    const result = await insightsWithFallback(api, path, names, {
      period: 'day',
      metric_type: 'total_value',
      since: unixStart(day),
      until: unixStart(day) + DAY_S,
    });
    refused = [...new Set([...refused, ...result.refused])];
    for (const metric of result.data) {
      const key = INSTAGRAM_DAILY[metric?.name];
      const value = numberOrNull(metric?.total_value?.value);
      if (!key || value === null) continue;
      byDay.get(day)[key] = value;
      reported.add(key);
    }
  }
  return { byDay, reported, refused };
}

const isPermissionDenied = (err) =>
  err instanceof AnalyticsError && err.code === E.PERMISSION_MISSING;

/** A login or rate problem affects every request of the run: stop and let it retry or fail. */
const stopsTheRun = (err) =>
  err instanceof AnalyticsError && (err.retryable || err.code === E.NEEDS_RECONNECT);

const total = (edge) => numberOrNull(edge?.summary?.total_count);
const LIKES = 'likes.limit(0).summary(total_count)';
const COMMENTS = 'comments.limit(0).summary(total_count)';
const LIKE_REACTIONS = 'reactions.type(LIKE).limit(0).summary(total_count)';

/**
 * Followers of a Page as of now (GET /{page-id}?fields=followers_count, pages_read_engagement).
 * Null when Meta does not say; a refusal is not an error here, the level just stays unknown.
 */
async function pageFollowersNow(api, account) {
  try {
    const body = await api.get(encodeURIComponent(account.externalId), {
      fields: 'followers_count',
    });
    return numberOrNull(body?.followers_count);
  } catch (err) {
    if (stopsTheRun(err)) throw err;
    return null;
  }
}

/** Views and unique viewers of a feed post (GET /{post-id}/insights, read_insights). */
async function facebookPostInsights(api, feedPostId) {
  const metrics = {};
  const { data } = await insightsWithFallback(
    api,
    `${encodeURIComponent(feedPostId)}/insights`,
    Object.keys(FACEBOOK_POST),
    { period: 'lifetime' },
  );
  for (const series of data) {
    const key = FACEBOOK_POST[series?.name];
    const value = numberOrNull(series?.values?.[0]?.value);
    if (key && value !== null) metrics[key] = value;
  }
  return metrics;
}

/**
 * One Facebook post. `missing` collects the optional permissions that kept numbers back.
 *
 * A post id with an underscore ("pageid_postid") is a feed post. A bare id is the object
 * SocialHub uploaded: a video (publishing stores the video id) or, rarely, a photo. Those
 * report their own views, likes and comments, and name their feed post in `post_id`.
 */
async function facebookPost(api, account, post, granted, missing) {
  const O = FACEBOOK_OPTIONAL_SCOPES;
  const id = String(post.externalPostId);
  const metrics = {};
  let feedPostId = id.includes('_') ? id : null;

  if (!feedPostId) {
    const fields = [LIKES, COMMENTS, 'post_id', ...(post.hasVideo ? ['views'] : [])];
    const body = await api.get(encodeURIComponent(id), { fields: fields.join(',') });
    const views = post.hasVideo ? numberOrNull(body?.views) : null;
    const likes = total(body?.likes);
    const comments = total(body?.comments);
    if (views !== null) metrics.views = views;
    if (likes !== null) metrics.likes = likes;
    if (comments !== null) metrics.comments = comments;
    if (typeof body?.post_id === 'string' && /^\d+$/.test(body.post_id)) {
      feedPostId = `${account.externalId}_${body.post_id}`;
    } else if (typeof body?.post_id === 'string' && /^\d+_\d+$/.test(body.post_id)) {
      feedPostId = body.post_id;
    }
  } else if (granted.has(O.USER_CONTENT)) {
    try {
      const body = await api.get(encodeURIComponent(feedPostId), {
        fields: `${LIKE_REACTIONS},${COMMENTS},shares`,
      });
      const likes = total(body?.reactions);
      const comments = total(body?.comments);
      const shares = numberOrNull(body?.shares?.count);
      if (likes !== null) metrics.likes = likes;
      if (comments !== null) metrics.comments = comments;
      if (shares !== null) metrics.shares = shares;
    } catch (err) {
      if (!isPermissionDenied(err)) throw err;
      missing.add(O.USER_CONTENT);
    }
  } else {
    missing.add(O.USER_CONTENT);
  }

  if (feedPostId && metrics.shares === undefined) {
    // The share count alone needs no extra permission. Facebook leaves the field out for a
    // post nobody shared, so it stays unavailable until the first share.
    try {
      const body = await api.get(encodeURIComponent(feedPostId), { fields: 'shares' });
      const shares = numberOrNull(body?.shares?.count);
      if (shares !== null) metrics.shares = shares;
    } catch (err) {
      if (stopsTheRun(err)) throw err;
    }
  }

  if (!granted.has(O.INSIGHTS)) {
    missing.add(O.INSIGHTS);
  } else if (feedPostId) {
    try {
      const insights = await facebookPostInsights(api, feedPostId);
      // A video's own view count is kept: the feed post's is a different measure.
      for (const [key, value] of Object.entries(insights)) metrics[key] ??= value;
    } catch (err) {
      if (!isPermissionDenied(err)) throw err;
      missing.add(O.INSIGHTS);
    }
  }
  return metrics;
}

async function instagramMedia(api, post) {
  const metrics = {};
  const { data } = await insightsWithFallback(
    api,
    `${encodeURIComponent(post.externalPostId)}/insights`,
    Object.keys(INSTAGRAM_MEDIA),
    {},
  );
  for (const series of data) {
    const key = INSTAGRAM_MEDIA[series?.name];
    const value = numberOrNull(series?.values?.[0]?.value ?? series?.total_value?.value);
    if (key && value !== null) metrics[key] = value;
  }
  return metrics;
}

export const metaInsightsAdapter = Object.freeze({
  simulated: false,

  /**
   * → { days: [{ day, metrics }], unavailable: [metric keys never reported],
   *     missingPermissions: [optional permissions that kept numbers back] }
   */
  async fetchAccountInsights({ account, connection, accessToken, days, today }) {
    assertInsightScopes(account, connection);
    const api = client(account, connection, accessToken);
    const isFacebook = account.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE;
    const granted = new Set(connection?.grantedScopes ?? []);
    const missing = new Set();
    let byDay = new Map(days.map((day) => [day, {}]));
    let reported = new Set();
    if (!isFacebook) {
      ({ byDay, reported } = await instagramDays(api, account, days));
    } else if (granted.has(FACEBOOK_OPTIONAL_SCOPES.INSIGHTS)) {
      try {
        ({ byDay, reported } = await facebookDays(api, account, days));
      } catch (err) {
        if (!isPermissionDenied(err)) throw err;
        missing.add(FACEBOOK_OPTIONAL_SCOPES.INSIGHTS);
      }
    } else {
      missing.add(FACEBOOK_OPTIONAL_SCOPES.INSIGHTS);
    }
    if (byDay.has(today) && (!isFacebook || byDay.get(today).followers === undefined)) {
      // The follower level is only available as "now": record it for today only. For a Page
      // it fills in when the day's insights did not report it (they lag, and small Pages get
      // none); for Instagram it is the only source.
      const followers = isFacebook
        ? await pageFollowersNow(api, account)
        : numberOrNull(
            (await api.get(encodeURIComponent(account.externalId), { fields: 'followers_count' }))
              ?.followers_count,
          );
      if (followers !== null) {
        byDay.get(today).followers = followers;
        reported.add('followers');
      }
    }
    const all = isFacebook
      ? Object.values(FACEBOOK_DAILY)
      : [...Object.values(INSTAGRAM_DAILY), 'followers'];
    return {
      days: [...byDay]
        .filter(([, metrics]) => Object.keys(metrics).length > 0)
        .map(([day, metrics]) => ({ day, metrics })),
      unavailable: all.filter((key) => !reported.has(key)),
      missingPermissions: [...missing],
    };
  },

  /**
   * posts: [{ _id, platform, externalPostId, hasVideo }]
   * → { items: [{ postId, metrics }], failed, missingPermissions }
   */
  async fetchPostInsights({ account, connection, accessToken, posts }) {
    assertInsightScopes(account, connection);
    const api = client(account, connection, accessToken);
    const granted = new Set(connection?.grantedScopes ?? []);
    const missing = new Set();
    const items = [];
    let failed = 0;
    for (const post of posts) {
      if (!post.externalPostId) continue;
      try {
        const metrics =
          post.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE
            ? await facebookPost(api, account, post, granted, missing)
            : await instagramMedia(api, post);
        items.push({ postId: String(post._id), metrics });
      } catch (err) {
        if (stopsTheRun(err)) throw err;
        failed += 1;
      }
    }
    return { items, failed, missingPermissions: [...missing] };
  },

  /**
   * The id of the Page a Facebook post belongs to, or null when it cannot be told. A feed post
   * carries it in its id; a video names it in `from`. Used to attach the posts of a Page that
   * was removed and connected again to its new record (analyticsSync.processor.js).
   */
  async fetchPostOwnerId({ account, connection, accessToken, post }) {
    if (post.platform !== SOCIAL_PLATFORMS.FACEBOOK_PAGE || !post.externalPostId) return null;
    const id = String(post.externalPostId);
    if (/^\d+_\d+$/.test(id)) return id.split('_')[0];
    const api = client(account, connection, accessToken);
    try {
      const body = await api.get(encodeURIComponent(id), { fields: 'from' });
      return typeof body?.from?.id === 'string' ? body.from.id : null;
    } catch (err) {
      if (stopsTheRun(err)) throw err;
      return null;
    }
  },
});
