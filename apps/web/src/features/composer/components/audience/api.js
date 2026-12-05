import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AUDIENCE_LIMITS } from '@socialhub/shared';
import { api } from '../../../../lib/api.js';

/** `value`, once it stopped changing for `delayMs`. */
export function useDebounced(value, delayMs = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/** Regions or cities from Meta's location search (GET /meta/locations). */
export function useLocationSearch(workspaceId, { q, type }) {
  const query = q.trim();
  return useQuery({
    queryKey: ['meta-locations', workspaceId, type, query.toLowerCase()],
    queryFn: () =>
      api.get(
        `/workspaces/${workspaceId}/meta/locations?${new URLSearchParams({ q: query, type })}`,
      ),
    enabled: Boolean(workspaceId) && query.length >= AUDIENCE_LIMITS.SEARCH_MIN,
    staleTime: 5 * 60_000,
    retry: false,
  });
}
