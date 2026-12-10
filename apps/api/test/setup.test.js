import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { setMetaSettingsForTests } from '../src/integrations/meta/settings.js';
import { PublishDestination, User, Workspace } from '../src/models/index.js';
import { setPublishingSettingsForTests } from '../src/modules/publishing/publishing.settings.js';
import { setPublishQueueForTests } from '../src/queue/publishQueue.js';
import { as, seedSocialAccounts, seedTeam } from './helpers.js';
import { createTestQueue } from './publishFixtures.js';

/** GET /workspaces/:id/setup: the setup checklist. */
let team;
let ws;
const checklist = async (token = team.owner.token) =>
  as(token).get(`/api/v1/workspaces/${ws}/setup`);
const byId = (body) => Object.fromEntries(body.checks.map((c) => [c.id, c]));

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
});

afterEach(() => {
  setPublishQueueForTests(undefined);
  setPublishingSettingsForTests(undefined);
  setAiSettingsForTests(undefined);
  setMetaSettingsForTests(undefined);
});

describe('setup checklist', () => {
  it('says what is missing in a new workspace, with what to do', async () => {
    setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
    setAiSettingsForTests({ mode: 'DISABLED' });
    const res = await checklist();
    expect(res.status).toBe(200);
    const checks = byId(res.body);
    expect(checks.facebook).toMatchObject({
      status: 'ERROR',
      title: 'Connect a Facebook Page',
      action: { label: 'Connect a Page', to: '/w/acme-social/accounts' },
    });
    // No queue in tests unless one is set: scheduling cannot work.
    expect(checks.scheduling.status).toBe('ERROR');
    expect(checks.scheduling.detail).toMatch(/REDIS_URL/);
    expect(checks.live.status).toBe('INFO');
    expect(checks.schedule).toMatchObject({
      status: 'WARNING',
      action: { to: '/w/acme-social/schedule' },
    });
    expect(checks.ai).toMatchObject({ status: 'INFO', title: 'AI is switched off on this server' });
    expect(checks.brand.status).toBe('INFO');
    expect(checks.email.status).toBe('WARNING');
    expect(res.body.counts.ERROR).toBeGreaterThanOrEqual(2);
    expect(res.body.operator).toBeNull();
    // Server internals (driver names, queue counts, uptime) are for the operator's System page.
    expect(Object.keys(res.body)).toEqual(['checks', 'counts', 'operator']);
  });

  it('turns green as things are set up, and warns about held-back posts', async () => {
    setPublishingSettingsForTests({ mode: 'SIMULATED', maxAttempts: 3 });
    setPublishQueueForTests(createTestQueue());
    const { accounts } = await seedSocialAccounts(ws, team.owner.user.id, {
      pages: 2,
      instagram: 0,
    });
    await Workspace.updateOne(
      { _id: ws },
      {
        $set: {
          postingSlots: [{ weekday: 0, time: '10:00' }],
          brandKit: { description: 'Family bakery' },
        },
      },
    );
    let checks = byId((await checklist()).body);
    expect(checks.facebook).toMatchObject({ status: 'OK', title: '2 Facebook Pages are ready' });
    expect(checks.scheduling.status).toBe('OK');
    expect(checks.schedule).toMatchObject({ status: 'OK', title: '1 posting time a week' });
    expect(checks.brand.status).toBe('OK');
    expect(checks.onTime.status).toBe('OK');

    await PublishDestination.collection.insertOne({
      workspace: accounts[0].workspace,
      job: accounts[0]._id,
      socialAccount: accounts[0]._id,
      state: 'FAILED',
      error: { code: 'TOO_LATE', message: 'Held back' },
      completedAt: new Date(),
    });
    checks = byId((await checklist()).body);
    expect(checks.onTime).toMatchObject({
      status: 'WARNING',
      title: '1 post was held back this week',
      action: { to: '/w/acme-social/publishing?tab=failed' },
    });
  });

  it('is for owners and admins, and points operators to the System page', async () => {
    expect((await checklist(team.editor.token)).status).toBe(403);
    expect((await checklist(team.viewer.token)).status).toBe(403);
    expect((await checklist(team.admin.token)).status).toBe(200);
    await User.updateOne({ _id: team.owner.user.id }, { $set: { platformRole: 'PLATFORM_ADMIN' } });
    expect((await checklist()).body.operator).toEqual({ to: '/admin/system' });
  });
});
