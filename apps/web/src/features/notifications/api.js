import { NOTIFICATION_TYPES, NOTIFICATION_UNREAD_MAX } from '@socialhub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

export const notificationKeys = {
  list: (workspaceId) => ['notifications', workspaceId],
};

/** The bell's list and unread count, checked every minute and when the tab is focused. */
export function useNotifications(workspaceId, { enabled = true } = {}) {
  return useQuery({
    queryKey: notificationKeys.list(workspaceId),
    queryFn: () => api.get(`/workspaces/${workspaceId}/notifications`, { query: { limit: 20 } }),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function useMarkNotificationsRead(workspaceId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspaceId}/notifications/read`, body),
    onMutate: async (body) => {
      // Show it read straight away; the refetch below confirms it.
      const key = notificationKeys.list(workspaceId);
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData(key);
      if (before) {
        const ids = new Set(body.ids ?? []);
        const hit = (n) => !n.read && (body.all || ids.has(n.id));
        const marked = before.items.filter(hit).length;
        queryClient.setQueryData(key, {
          ...before,
          items: before.items.map((n) => (hit(n) ? { ...n, read: true } : n)),
          unreadCount: body.all ? 0 : Math.max(0, before.unreadCount - marked),
        });
      }
      return { before };
    },
    onError: (_err, _body, ctx) => {
      if (ctx?.before) queryClient.setQueryData(notificationKeys.list(workspaceId), ctx.before);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: notificationKeys.list(workspaceId) }),
  });
}

export const unreadLabel = (count) =>
  count > NOTIFICATION_UNREAD_MAX ? `${NOTIFICATION_UNREAD_MAX}+` : String(count);

const T = NOTIFICATION_TYPES;
const who = (n, fallback) => n.actorName || fallback;

/** One line saying what happened, in plain words. */
export function notificationText(n) {
  switch (n.type) {
    case T.REVIEW_REQUESTED:
      return `${who(n, 'A teammate')} sent a post for your review`;
    case T.REVIEW_APPROVED:
      return n.viaPublish
        ? `${who(n, 'A reviewer')} approved and published your post`
        : `${who(n, 'A reviewer')} approved your post`;
    case T.REVIEW_CHANGES_REQUESTED:
      return `${who(n, 'A reviewer')} asked for changes to your post`;
    case T.COMMENT_ADDED:
      return `${who(n, 'A teammate')} commented on a post`;
    case T.CLIENT_FEEDBACK:
      return n.decision === 'APPROVED'
        ? `${who(n, 'Your client')} approved a post`
        : `${who(n, 'Your client')} asked for changes to a post`;
    case T.POST_FAILED: {
      const accounts = n.failed === 1 ? '1 account' : `${n.failed} accounts`;
      const base = n.published
        ? `Your post could not be posted to ${accounts}`
        : `Your post could not be posted`;
      return n.simulated ? `${base} (simulation)` : base;
    }
    default:
      return 'Something changed';
  }
}

/** Where clicking the notification goes. */
export function notificationHref(n, slug) {
  if (n.draftId) return `/w/${slug}/compose?draft=${n.draftId}`;
  if (n.jobId) {
    const tab = n.type === T.CLIENT_FEEDBACK ? 'scheduled' : n.published ? 'partial' : 'failed';
    return `/w/${slug}/publishing?tab=${tab}&post=${n.jobId}`;
  }
  return `/w/${slug}`;
}
