/**
 * Sample content for the landing illustrations (LandingSocial.jsx). One fictional cast, the
 * same one LandingVisuals.jsx uses. Honesty rule for every list here: "Published" and
 * "Scheduled" are for Facebook Pages only; an Instagram entry is "Preview" or "Draft".
 */

/** The feed phone. No status: the phone itself is headed "Preview · Not published". */
export const FEED_POSTS = [
  { kind: 'facebook', name: 'Bloom Bakery', sub: 'Facebook Page', photo: 'buns' },
  { kind: 'instagram', name: 'bloom.bakes', sub: 'Instagram', photo: 'latte' },
  { kind: 'facebook', name: 'Northwind Coffee', sub: 'Facebook Page', photo: 'sunset' },
];

/**
 * Group sharing tasks for one published Page post. `by` is the teammate who shared it by hand;
 * null is still to share. `tint` colours the group's initials tile (muted, white text at AA).
 */
export const GROUP_TASKS = [
  {
    group: 'Neighbourhood Foodies',
    initials: 'NF',
    tint: 'bg-[#304fa6]',
    by: { initials: 'PR', name: 'Priya', tint: 'bg-[#b45309]' },
  },
  {
    group: 'Weekend Markets',
    initials: 'WM',
    tint: 'bg-[#0f766e]',
    by: { initials: 'DS', name: 'Dev', tint: 'bg-[#1f326f]' },
  },
  { group: 'Local Bakers', initials: 'LB', tint: 'bg-[#4c5561]', by: null },
];

/** Five recorded sync attempts; the third met a temporary Meta failure and was retried. */
export const SYNC_RUNS = ['ok', 'ok', 'retry', 'ok', 'ok'];
