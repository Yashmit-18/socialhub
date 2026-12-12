// Share run: the guided pass through open sharing tasks. The SocialHub API is mocked with
// fetch; Facebook is never involved (window.open is stubbed).
import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { renderApp } from '../../test/renderApp.jsx';
import { bundlesByText, repeatCounts, runShortcut, taskMessage, textKey } from './shareRun.js';

configure({ asyncUtilTimeout: 5000 });

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const EDITOR = { id: 'u3', name: 'Eddie Editor', email: 'eddie@example.com' };
const share = { id: 's1', title: 'Autumn menu', message: 'Our autumn menu is here', link: '' };
const ids = ['c1', 'c2', 'c3', 'c4'].map((p) => p.padEnd(24, '0'));
const names = ['London Bakers', 'Vegan Eats', 'Bread Lovers', 'Private Club'];
const task = (i, overrides = {}) => ({
  id: ids[i],
  status: 'OPEN',
  share,
  group: {
    id: `g${i}`.padEnd(24, '0'),
    name: names[i],
    url: `https://www.facebook.com/groups/group${i}/`,
    notes: i === 0 ? 'Promotions on Fridays only' : '',
  },
  page: { id: 'p1', name: 'Acme Store' },
  pagePost: { state: 'PUBLISHED', url: 'https://www.facebook.com/acme/posts/1' },
  assignee: null,
  dueAt: null,
  message: null,
  ...overrides,
});
// The fourth task is someone else's: an editor's run leaves it out.
const items = [task(0), task(1), task(2), task(3, { assignee: { id: 'u9', name: 'Other' } })];

function setup(routes = {}) {
  return mockFetch({
    'POST /auth/refresh': () => jsonResponse(200, { user: EDITOR, accessToken: 'access' }),
    'GET /workspaces': () =>
      jsonResponse(200, {
        items: [
          {
            id: 'w1',
            name: 'Acme Social',
            slug: 'acme',
            timezone: 'UTC',
            membership: {
              id: 'm3',
              role: 'EDITOR',
              permissions: [],
              accountAccess: { mode: 'ALL', socialAccountIds: [] },
            },
          },
        ],
      }),
    'GET /workspaces/w1/sharing-tasks': () =>
      jsonResponse(200, {
        items,
        total: items.length,
        page: 1,
        limit: 100,
        pages: 1,
        counts: { open: 4, done: 0, skipped: 0, total: 4 },
      }),
    'GET /workspaces/w1/ai/status': () =>
      jsonResponse(200, { mode: 'DISABLED', enabled: false, providers: [] }),
    ...routes,
  });
}

const bodies = (mock, key) =>
  mock.calls.filter((c) => c.key === key).map((c) => JSON.parse(c.init.body));

beforeEach(() => {
  setAccessToken(null);
  vi.clearAllMocks();
  vi.stubGlobal(
    'open',
    vi.fn(() => null),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('share run helpers', () => {
  it('counts the groups that would get the same words, ignoring case and spacing', () => {
    const counts = repeatCounts([
      { id: 'a', share: { message: 'Big SALE today!' } },
      { id: 'b', share: { message: 'big sale   today' } },
      { id: 'c', share: { message: 'Big sale today' }, message: 'Hello bakers, big sale' },
      { id: 'd', share: { message: '' } },
    ]);
    expect(counts).toEqual({ a: 2, b: 2, c: 1, d: 0 });
    expect(textKey('#Sale, now!')).toBe('#sale now');
    expect(taskMessage({ message: ' own ', share: { message: 'x' } })).toBe('own');
  });

  it('maps keys to actions and ignores typing in fields and keys with modifiers', () => {
    expect(runShortcut({ key: 'c', target: { tagName: 'BUTTON' } })).toBe('open');
    expect(runShortcut({ key: 'S', target: null })).toBe('done');
    expect(runShortcut({ key: 'ArrowRight', target: null })).toBe('next');
    expect(runShortcut({ key: 's', target: { tagName: 'TEXTAREA' } })).toBeNull();
    expect(runShortcut({ key: 'c', ctrlKey: true, target: null })).toBeNull();
    expect(runShortcut({ key: 'x', target: null })).toBeNull();
  });

  it('bundles tasks by the exact text that is copied, largest bundle first', () => {
    const bundles = bundlesByText(
      [
        { id: 'a', t: 'one' },
        { id: 'b', t: 'two' },
        { id: 'c', t: 'two ' },
      ],
      (task) => task.t,
    );
    expect(bundles.map((b) => [b.text, b.tasks.map((t) => t.id)])).toEqual([
      ['two', ['b', 'c']],
      ['one', ['a']],
    ]);
  });
});

describe('Share run', () => {
  it('walks the editor through their groups: copy and open, mark shared, skip, summary', async () => {
    const mock = setup({
      [`PATCH /workspaces/w1/sharing-tasks/${ids[0]}`]: () =>
        jsonResponse(200, { task: task(0, { status: 'DONE' }) }),
      [`PATCH /workspaces/w1/sharing-tasks/${ids[1]}`]: ({ init }) => {
        const body = JSON.parse(init.body);
        return jsonResponse(200, { task: task(1, body.message ? { message: body.message } : {}) });
      },
      [`PATCH /workspaces/w1/sharing-tasks/${ids[2]}`]: () =>
        jsonResponse(200, { task: task(2, { status: 'SKIPPED' }) }),
    });
    const ue = userEvent.setup();
    renderApp('/w/acme/groups');
    await ue.click(await screen.findByRole('button', { name: /Start share run/ }));
    const run = await screen.findByRole('dialog', { name: 'Share run' });

    // Three groups are the editor's to share; the same words go to all three.
    expect(await within(run).findByText('Group 1 of 3')).toBeInTheDocument();
    expect(within(run).getByText('Promotions on Fridays only')).toBeInTheDocument();
    expect(within(run).getByText(/3 groups in this run get exactly this text/)).toBeInTheDocument();
    expect(within(run).queryByText('Private Club')).not.toBeInTheDocument();

    await ue.click(within(run).getByRole('button', { name: /Copy & open group/ }));
    expect(await navigator.clipboard.readText()).toBe(
      'Our autumn menu is here\n\nhttps://www.facebook.com/acme/posts/1',
    );
    expect(window.open).toHaveBeenCalledWith(
      'https://www.facebook.com/groups/group0/',
      '_blank',
      'noopener,noreferrer',
    );
    await ue.click(within(run).getByRole('button', { name: /Shared, next/ }));
    await waitFor(() =>
      expect(bodies(mock, `PATCH /workspaces/w1/sharing-tasks/${ids[0]}`)).toEqual([
        { status: 'DONE' },
      ]),
    );

    // Second group: give it its own words; the repeat warning goes away.
    expect(await within(run).findByText('Group 2 of 3')).toBeInTheDocument();
    await ue.click(within(run).getByRole('button', { name: /Edit for this group/ }));
    const field = within(run).getByLabelText('Text for Vegan Eats');
    await ue.clear(field);
    await ue.type(field, 'Vegan friends, our autumn menu has plant-based options');
    await ue.click(within(run).getByRole('button', { name: 'Save for this group' }));
    await waitFor(() =>
      expect(bodies(mock, `PATCH /workspaces/w1/sharing-tasks/${ids[1]}`)).toEqual([
        { message: 'Vegan friends, our autumn menu has plant-based options' },
      ]),
    );
    expect(await within(run).findByText('Version for this group')).toBeInTheDocument();
    expect(within(run).queryByText(/get exactly this text/)).not.toBeInTheDocument();

    // "Later" moves on without changing the task; the keyboard skips the third.
    await ue.click(within(run).getByRole('button', { name: /Later/ }));
    expect(await within(run).findByText('Group 3 of 3')).toBeInTheDocument();
    await ue.keyboard('k');
    await waitFor(() =>
      expect(bodies(mock, `PATCH /workspaces/w1/sharing-tasks/${ids[2]}`)).toEqual([
        { status: 'SKIPPED' },
      ]),
    );

    // Back to the second group, then end the run.
    expect(await within(run).findByText('Group 2 of 3')).toBeInTheDocument();
    await ue.click(within(run).getByRole('button', { name: 'End run' }));
    expect(
      await within(run).findByText('Shared in 1 group, skipped 1, 1 still to share.'),
    ).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  }, 30_000);

  it('opens Facebook’s Share dialog for the Page post, copies the words, then offers Shared', async () => {
    setup({
      'GET /integrations/meta': () =>
        jsonResponse(200, { facebook: { configured: true, appId: '2416406022494868' } }),
    });
    const ue = userEvent.setup();
    renderApp('/w/acme/groups');
    await ue.click(await screen.findByRole('button', { name: /Start share run/ }));
    const run = await screen.findByRole('dialog', { name: 'Share run' });
    expect(await within(run).findByText('Group 1 of 3')).toBeInTheDocument();
    expect(within(run).queryByRole('button', { name: /Shared, next/ })).not.toBeInTheDocument();

    const dialogUrl =
      'https://www.facebook.com/dialog/share?app_id=2416406022494868&display=page&href=https%3A%2F%2Fwww.facebook.com%2Facme%2Fposts%2F1';
    await waitFor(async () => {
      await ue.click(within(run).getByRole('button', { name: /Share on Facebook/ }));
      expect(window.open).toHaveBeenLastCalledWith(dialogUrl, '_blank', 'noopener,noreferrer');
    });
    // Only the words: Facebook's window already shows the post itself.
    expect(await navigator.clipboard.readText()).toBe('Our autumn menu is here');
    expect(toast.success).toHaveBeenCalledWith(
      'Text copied. In Facebook, choose “Share to a group”, pick London Bakers, paste the text and post.',
    );
    expect(within(run).getByRole('button', { name: /Shared, next/ })).toBeInTheDocument();
  }, 30_000);

  it('opens every group at once and marks the ticked ones shared in one go', async () => {
    const routes = Object.fromEntries(
      [0, 1, 2].map((i) => [
        `PATCH /workspaces/w1/sharing-tasks/${ids[i]}`,
        () => jsonResponse(200, { task: task(i, { status: 'DONE' }) }),
      ]),
    );
    const mock = setup(routes);
    // The browser lets two tabs through and blocks the third.
    let allowed = 2;
    vi.stubGlobal(
      'open',
      vi.fn(() => (allowed-- > 0 ? {} : null)),
    );
    const ue = userEvent.setup();
    renderApp('/w/acme/groups');
    await ue.click(await screen.findByRole('button', { name: /Start share run/ }));
    const run = await screen.findByRole('dialog', { name: 'Share run' });
    await ue.click(await within(run).findByRole('radio', { name: 'Open all 3 at once' }));

    await ue.click(within(run).getByRole('button', { name: 'Copy & open 3 groups' }));
    expect(await navigator.clipboard.readText()).toBe(
      'Our autumn menu is here\n\nhttps://www.facebook.com/acme/posts/1',
    );
    expect(window.open).toHaveBeenCalledTimes(3);
    expect(window.open).toHaveBeenCalledWith('https://www.facebook.com/groups/group0/', '_blank');
    expect(await within(run).findByText(/Your browser stopped 1 tab/)).toBeInTheDocument();

    // Pressing again opens only the blocked one.
    allowed = 1;
    await ue.click(within(run).getByRole('button', { name: 'Copy & open 1 group' }));
    expect(window.open).toHaveBeenCalledTimes(4);
    expect(window.open).toHaveBeenLastCalledWith(
      'https://www.facebook.com/groups/group2/',
      '_blank',
    );

    // Not posted in Vegan Eats: untick it, mark the other two.
    await ue.click(within(run).getByRole('checkbox', { name: /Vegan Eats/ }));
    await ue.click(within(run).getByRole('button', { name: 'Mark 2 as shared' }));
    await waitFor(() => {
      expect(bodies(mock, `PATCH /workspaces/w1/sharing-tasks/${ids[0]}`)).toEqual([
        { status: 'DONE' },
      ]);
      expect(bodies(mock, `PATCH /workspaces/w1/sharing-tasks/${ids[2]}`)).toEqual([
        { status: 'DONE' },
      ]);
    });
    expect(mock.count(`PATCH /workspaces/w1/sharing-tasks/${ids[1]}`)).toBe(0);
    // Only Vegan Eats is left; it stays unticked, since nothing was posted there.
    await waitFor(() =>
      expect(within(run).queryByRole('checkbox', { name: /London Bakers/ })).toBeNull(),
    );
    expect(within(run).getByRole('checkbox', { name: /Vegan Eats/ })).not.toBeChecked();
    expect(within(run).getByRole('button', { name: 'Mark 0 as shared' })).toBeDisabled();
    // The way back to one group at a time is still there.
    await ue.click(within(run).getByRole('radio', { name: 'One at a time' }));
    expect(
      await within(run).findByRole('button', { name: /Copy & open group/ }),
    ).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  }, 30_000);
});
