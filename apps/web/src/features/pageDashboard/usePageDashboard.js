/**
 * Data for the Page dashboard (/w/:slug/p/:accountId). It reads the same API as the Analytics
 * screen and the group directory, narrowed to one account: nothing here is made up, and Meta
 * (the default source) is the only source shown. Demo data never appears on this screen.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';
import { apiParams, readFilters } from '../analytics/filters.js';
import { groupKeys } from '../groups/api.js';

/** The ranges the dashboard offers: `[key, label, days]`. */
export const DASHBOARD_RANGES = Object.freeze([
  ['7d', '7 days', 7],
  ['30d', '30 days', 30],
  ['90d', '90 days', 90],
]);
export const DEFAULT_DASHBOARD_RANGE = '30d';

/** The range key from the page address, or the default one. */
export const rangeFromParam = (value) =>
  DASHBOARD_RANGES.some(([key]) => key === value) ? value : DEFAULT_DASHBOARD_RANGE;

export const rangeDays = (key) => DASHBOARD_RANGES.find(([k]) => k === key)?.[2] ?? 30;

/**
 * The analytics query for one account over the chosen range, in the workspace time zone. The
 * source is always META (the API default): demo data is never asked for here.
 */
export function dashboardParams(accountId, range, timeZone, now = new Date()) {
  const filters = readFilters(new URLSearchParams({ range, account: accountId }), timeZone, now);
  return apiParams(filters);
}

/** The Page ids to save on a group so it also lists `pageId` (PATCH replaces the list). */
export function pageIdsWith(group, pageId) {
  return [...new Set([...(group.pages ?? []).map((page) => page.id), pageId])];
}

/**
 * Adds one Page to several directory groups: one PATCH per group, each with the group's full
 * Page list plus this Page. Resolves `{ added: [group], failed: [{ group, error }] }`; the
 * directory and the activity feed are read again either way.
 */
export function useAddPageToGroups(workspaceId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ groups, pageId }) => {
      const results = await Promise.allSettled(
        groups.map((group) =>
          api.patch(`/workspaces/${workspaceId}/facebook-groups/${group.id}`, {
            pageIds: pageIdsWith(group, pageId),
          }),
        ),
      );
      const added = [];
      const failed = [];
      results.forEach((result, i) => {
        if (result.status === 'fulfilled') added.push(groups[i]);
        else failed.push({ group: groups[i], error: result.reason });
      });
      return { added, failed };
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: groupKeys.all(workspaceId) }),
        queryClient.invalidateQueries({ queryKey: keys.activity(workspaceId) }),
      ]),
  });
}
