import { REPEATED_POSTS } from '@socialhub/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

/**
 * Recent posts (last 30 days) on these accounts whose caption is the same, or almost the same,
 * as each of `captions`: `{ results: [{ matches: [{ jobId, accountName, at, preview }] }] }`.
 * Asked for only while `enabled`; empty captions are not sent.
 */
export function useSimilarPosts(workspaceId, { captions = [], accountIds = [], enabled = true }) {
  const list = captions.slice(0, REPEATED_POSTS.CAPTIONS_MAX).map((c) => String(c ?? ''));
  const ask = enabled && Boolean(workspaceId) && list.some((c) => c.trim());
  return useQuery({
    queryKey: ['workspace', workspaceId, 'similar-posts', list, [...accountIds].sort()],
    queryFn: () =>
      api.post(`/workspaces/${workspaceId}/publish-jobs/similar`, {
        captions: list.map((c) => c || ' '),
        ...(accountIds.length ? { socialAccountIds: accountIds } : {}),
      }),
    enabled: ask,
    staleTime: 60_000,
    retry: false,
  });
}

/** "a post on Acme Bakery on 3 Dec" for the first match. */
export function repeatText(match) {
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(
    new Date(match.at),
  );
  return `a post on ${match.accountName} on ${day}`;
}
