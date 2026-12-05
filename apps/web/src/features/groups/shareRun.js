/**
 * Helpers for the Share run: a guided pass through the open sharing tasks, one group at a time.
 * Nothing here talks to Facebook; the person still posts in each group by hand.
 */

/** From this many groups with the same words, the run suggests giving a group its own version. */
export const REPEAT_WARNING_AT = 3;

/** The words that would be posted in the group: its own version, or the share's text. */
export const taskMessage = (task) => (task?.message || task?.share?.message || '').trim();

/** Same words, ignoring case, spacing and punctuation at the edges of words. */
export const textKey = (text) =>
  (text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}#@]+/gu, ' ')
    .trim();

/**
 * How many tasks in the run would post the same words: `{ [taskId]: count }`. Tasks without
 * text count as 0 (nothing repeats).
 */
export function repeatCounts(tasks) {
  const byKey = new Map();
  for (const task of tasks) {
    const key = textKey(taskMessage(task));
    if (!key) continue;
    byKey.set(key, (byKey.get(key) ?? 0) + 1);
  }
  return Object.fromEntries(
    tasks.map((task) => {
      const key = textKey(taskMessage(task));
      return [task.id, key ? byKey.get(key) : 0];
    }),
  );
}

/** May this person finish the task: managers any, others their own or unassigned ones. */
export const canWorkTask = (task, me, canManage) =>
  canManage || !task.assignee || task.assignee.id === me;

/** A key press the run handles, or null (typing in a field, or with Ctrl, Alt or Meta). */
export function runShortcut(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const target = event.target;
  const tag = target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable)
    return null;
  switch (event.key) {
    case 'c':
    case 'C':
      return 'open';
    case 's':
    case 'S':
      return 'done';
    case 'k':
    case 'K':
      return 'skip';
    case 'n':
    case 'N':
    case 'ArrowRight':
      return 'next';
    case 'p':
    case 'P':
    case 'ArrowLeft':
      return 'previous';
    default:
      return null;
  }
}

/** Tabs opened by one click of "open all": browsers and people both cope with this many. */
export const OPEN_ALL_BATCH = 15;

/**
 * The tasks bundled by the exact text that would be copied (`textOf(task)`), largest bundle
 * first, so one copy serves every group in a bundle: `[{ text, tasks }]`.
 */
export function bundlesByText(tasks, textOf) {
  const byText = new Map();
  for (const task of tasks) {
    const text = (textOf(task) ?? '').trim();
    if (!byText.has(text)) byText.set(text, []);
    byText.get(text).push(task);
  }
  return [...byText.entries()]
    .map(([text, list]) => ({ text, tasks: list }))
    .sort((a, b) => b.tasks.length - a.tasks.length);
}

/**
 * Opens `urls` in new tabs and returns how many the browser blocked. Without "noopener" in the
 * features `window.open` reports a blocked tab as null; the opener link is cut by hand instead.
 */
export function openTabs(urls) {
  let blocked = 0;
  for (const url of urls) {
    const tab = window.open(url, '_blank');
    if (tab) tab.opener = null;
    else blocked += 1;
  }
  return blocked;
}
