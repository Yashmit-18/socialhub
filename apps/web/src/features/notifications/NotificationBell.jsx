import { NOTIFICATION_TYPES } from '@socialhub/shared';
import {
  Bell,
  CheckCheck,
  CircleAlert,
  ClipboardCheck,
  MessageSquareText,
  MessagesSquare,
  UserCheck,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { Menu } from '../../components/ui/Menu.jsx';
import { cn, timeAgo } from '../../lib/utils.js';
import {
  notificationHref,
  notificationText,
  unreadLabel,
  useMarkNotificationsRead,
  useNotifications,
} from './api.js';

const T = NOTIFICATION_TYPES;
const ICONS = {
  [T.REVIEW_REQUESTED]: { icon: ClipboardCheck, tone: 'text-amber-600 dark:text-amber-400' },
  [T.REVIEW_APPROVED]: { icon: CheckCheck, tone: 'text-emerald-600 dark:text-emerald-400' },
  [T.REVIEW_CHANGES_REQUESTED]: {
    icon: MessageSquareText,
    tone: 'text-violet-600 dark:text-violet-400',
  },
  [T.POST_FAILED]: { icon: CircleAlert, tone: 'text-rose-600 dark:text-rose-400' },
  [T.COMMENT_ADDED]: { icon: MessagesSquare, tone: 'text-sky-600 dark:text-sky-400' },
  [T.CLIENT_FEEDBACK]: { icon: UserCheck, tone: 'text-teal-600 dark:text-teal-400' },
};

function Item({ notification: n, onOpen }) {
  const { icon: Icon, tone } = ICONS[n.type] ?? ICONS[T.REVIEW_REQUESTED];
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onOpen}
      data-testid={`notification-${n.id}`}
      className={cn(
        'flex w-full gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-slate-100 focus-visible:-outline-offset-2 focus-visible:bg-slate-100 dark:hover:bg-white/[0.06] dark:focus-visible:bg-white/[0.06]',
        !n.read && 'bg-brand-50/60 dark:bg-brand-500/[0.07]',
      )}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', tone)} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block text-sm',
            n.read
              ? 'text-slate-700 dark:text-slate-300'
              : 'font-medium text-slate-900 dark:text-white',
          )}
        >
          {notificationText(n)}
        </span>
        {n.preview && (
          <span className="mt-0.5 block truncate text-xs text-muted">“{n.preview}”</span>
        )}
        {n.message && (
          <span className="mt-0.5 line-clamp-2 block text-xs text-slate-600 dark:text-slate-400">
            {n.type === T.REVIEW_REQUESTED
              ? 'Note: '
              : n.type === T.COMMENT_ADDED
                ? ''
                : 'Comment: '}
            {n.message}
          </span>
        )}
        <span className="mt-1 block text-[11px] text-muted">{timeAgo(n.createdAt)}</span>
      </span>
      {!n.read && (
        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500">
          <span className="sr-only">Unread</span>
        </span>
      )}
    </button>
  );
}

/**
 * The bell in the top bar: reviews to do, review decisions, and posts that failed. Opening one
 * marks it read and goes to the draft or post.
 */
export function NotificationBell({ workspace }) {
  const navigate = useNavigate();
  const list = useNotifications(workspace.id);
  const mark = useMarkNotificationsRead(workspace.id);
  const items = list.data?.items ?? [];
  const unread = list.data?.unreadCount ?? 0;

  return (
    <Menu
      className="w-[min(22rem,calc(100vw-1.5rem))] p-1.5"
      trigger={({ toggle, props }) => (
        <button
          type="button"
          onClick={toggle}
          {...props}
          aria-label={unread ? `Notifications, ${unreadLabel(unread)} unread` : 'Notifications'}
          className="relative flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-white/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
        >
          <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
          {unread > 0 && (
            <span
              className="absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] leading-none font-semibold text-white ring-2 ring-white dark:ring-canvas-dark"
              aria-hidden="true"
            >
              {unreadLabel(unread)}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div>
          <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-2">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Notifications</p>
            {unread > 0 && (
              <button
                type="button"
                className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                onClick={() => mark.mutate({ all: true })}
              >
                Mark all as read
              </button>
            )}
          </div>
          {list.isPending ? (
            <p className="px-2.5 py-6 text-center text-sm text-muted">Loading…</p>
          ) : list.isError ? (
            <p className="px-2.5 py-6 text-center text-sm text-muted">
              Notifications could not be loaded.
            </p>
          ) : items.length === 0 ? (
            <p className="px-2.5 py-6 text-center text-sm text-muted">
              Nothing new. Reviews, comments and posts that fail show up here.
            </p>
          ) : (
            <div className="max-h-[min(26rem,calc(100dvh-7rem))] space-y-0.5 overflow-y-auto">
              {items.map((n) => (
                <Item
                  key={n.id}
                  notification={n}
                  onOpen={() => {
                    close();
                    if (!n.read) mark.mutate({ ids: [n.id] });
                    navigate(notificationHref(n, workspace.slug));
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </Menu>
  );
}
