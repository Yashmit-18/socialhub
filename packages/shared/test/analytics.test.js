import { describe, expect, it } from 'vitest';
import {
  ANALYTICS_METRICS,
  METRIC_KEYS,
  POST_INSIGHT_METRICS,
  analyticsExportQuerySchema,
  analyticsPostHistoryQuerySchema,
  analyticsPostParamsSchema,
  analyticsPostsQuerySchema,
  analyticsQuerySchema,
  analyticsSyncSchema,
  engagementRate,
  followerGrowth,
  hasPermission,
  metricChange,
  publishingSuccessRate,
  sourceForMode,
} from '../src/index.js';

describe('formulas', () => {
  it('engagement rate is engagement ÷ reach × 100, only when both are reported', () => {
    expect(engagementRate({ engagement: 40, reach: 400 })).toBe(10);
    expect(engagementRate({ engagement: 1, reach: 3 })).toBe(33.33);
    expect(engagementRate({ engagement: 40 })).toBeNull();
    expect(engagementRate({ reach: 400 })).toBeNull();
    expect(engagementRate({ engagement: 0, reach: 0 })).toBeNull();
    expect(engagementRate(null)).toBeNull();
  });

  it('follower growth needs both ends; a missing day is not 0 followers', () => {
    expect(followerGrowth(500, 510)).toBe(10);
    expect(followerGrowth(510, 500)).toBe(-10);
    expect(followerGrowth(null, 510)).toBeNull();
    expect(followerGrowth(500, undefined)).toBeNull();
  });

  it('a post changed by latest minus earlier, and is unknown where either reading is missing', () => {
    const change = metricChange(
      { views: 100, likes: 10, comments: 4, shares: 0 },
      { views: 160, likes: 9, shares: 0, reach: 50 },
    );
    expect(change).toEqual({
      views: 60,
      reach: null,
      likes: -1,
      comments: null,
      shares: 0,
      saves: null,
      engagement: null,
    });
    expect(Object.keys(change)).toEqual([...POST_INSIGHT_METRICS]);
    expect(Object.values(metricChange(null, { views: 5 })).every((v) => v === null)).toBe(true);
    // Every followed number is a known metric that adds up across posts.
    for (const key of POST_INSIGHT_METRICS) expect(ANALYTICS_METRICS[key].aggregate).toBe('sum');
  });

  it('success rate leaves cancelled and waiting deliveries out', () => {
    expect(publishingSuccessRate({ published: 3, failed: 1 })).toBe(75);
    expect(publishingSuccessRate({ published: 0, failed: 0 })).toBeNull();
    expect(publishingSuccessRate()).toBeNull();
  });

  it('says how each metric adds up over days', () => {
    expect(METRIC_KEYS).toHaveLength(12);
    expect(ANALYTICS_METRICS.followers.aggregate).toBe('last');
    expect(ANALYTICS_METRICS.avgWatchTimeSec.aggregate).toBe('none');
    expect(ANALYTICS_METRICS.reach.rangeLabel).toBe('Daily reach, added up');
  });

  it('maps server modes to sources: simulated is never Meta', () => {
    expect(sourceForMode('SIMULATED')).toBe('SIMULATED');
    expect(sourceForMode('LIVE')).toBe('META');
    expect(sourceForMode('DISABLED')).toBeNull();
  });

  it('lets every role read analytics and only editors and above sync', () => {
    for (const role of ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER']) {
      expect(hasPermission(role, 'analytics:read')).toBe(true);
    }
    expect(hasPermission('EDITOR', 'analytics:sync')).toBe(true);
    expect(hasPermission('VIEWER', 'analytics:sync')).toBe(false);
  });
});

describe('request schemas', () => {
  it('accepts a valid range and filters', () => {
    expect(
      analyticsQuerySchema.parse({
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        platform: 'FACEBOOK_PAGE',
        source: 'SIMULATED',
      }),
    ).toMatchObject({ startDate: '2026-11-01', endDate: '2026-11-30' });
    expect(analyticsQuerySchema.parse({})).toEqual({});
  });

  it.each([
    [{ startDate: '2026-11-30', endDate: '2026-11-01' }, 'endDate'],
    [{ startDate: '2026-11-01' }, 'endDate'],
    [{ endDate: '2026-11-01' }, 'startDate'],
    [{ startDate: '2025-01-01', endDate: '2026-11-01' }, 'endDate'],
    [{ startDate: '2026-02-30', endDate: '2026-03-01' }, 'startDate'],
  ])('refuses %j', (query, path) => {
    const result = analyticsQuerySchema.safeParse(query);
    expect(result.success).toBe(false);
    expect(result.error.issues[0].path).toEqual([path]);
  });

  it('refuses unknown fields, sorts and oversized pages', () => {
    expect(analyticsQuerySchema.safeParse({ workspaceId: 'x' }).success).toBe(false);
    expect(analyticsPostsQuerySchema.safeParse({ sortBy: 'password' }).success).toBe(false);
    expect(analyticsPostsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(analyticsPostsQuerySchema.parse({})).toMatchObject({
      page: 1,
      limit: 20,
      sortBy: 'publishedAt',
      sortOrder: 'desc',
    });
    expect(analyticsExportQuerySchema.safeParse({ type: 'tokens' }).success).toBe(false);
  });

  it('reads a post id from the address and takes only a source for its history', () => {
    const postId = 'a'.repeat(24);
    // The workspace id is in the same address: it is let through, not refused.
    expect(analyticsPostParamsSchema.parse({ postId, workspaceId: 'b'.repeat(24) })).toMatchObject({
      postId,
    });
    expect(analyticsPostParamsSchema.safeParse({ postId: 'not-an-id' }).success).toBe(false);
    expect(analyticsPostHistoryQuerySchema.parse({ source: 'SIMULATED' })).toEqual({
      source: 'SIMULATED',
    });
    expect(analyticsPostHistoryQuerySchema.parse({})).toEqual({});
    expect(analyticsPostHistoryQuerySchema.safeParse({ startDate: '2026-11-01' }).success).toBe(
      false,
    );
  });

  it('caps a sync at 100 accounts', () => {
    const ids = Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(24, '0'));
    expect(analyticsSyncSchema.safeParse({ accountIds: ids }).success).toBe(false);
    expect(analyticsSyncSchema.safeParse({ accountIds: [] }).success).toBe(false);
    expect(analyticsSyncSchema.parse({})).toEqual({});
  });
});
