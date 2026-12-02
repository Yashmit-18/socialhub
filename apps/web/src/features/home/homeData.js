/**
 * Small rules for the home screen, kept apart so the components stay plain. Nothing here
 * invents a figure: every number comes from an API answer, and unknown stays unknown.
 */
import { ACCOUNT_ATTENTION } from '@socialhub/shared';
import { ATTENTION_LABELS, RECONNECT_ATTENTION, needsReconnect } from '../../lib/meta.js';

/** The problems a reconnect (or an admin looking at the login) fixes, plus a lost Page. */
const RECONNECT_CODES = new Set([...RECONNECT_ATTENTION, ACCOUNT_ATTENTION.ACCESS_LOST]);

/**
 * The connection warning of one Page or Instagram account, or null when it is fine:
 * `{ label, message }`, from the account's computed `health`.
 */
export function connectionWarning(account) {
  const health = account?.health;
  if (!health) return null;
  const item = (health.attention ?? []).find((a) => RECONNECT_CODES.has(a.code));
  if (item)
    return { label: ATTENTION_LABELS[item.code] ?? 'Needs reconnecting', message: item.message };
  if (needsReconnect(health.connectionStatus)) {
    return { label: 'Needs reconnecting', message: health.connectionStatusReason ?? null };
  }
  return null;
}

export const plural = (count, one, many) =>
  `${new Intl.NumberFormat().format(count)} ${count === 1 ? one : many}`;
