import {
  AI_MODES,
  AI_PROVIDERS,
  CONNECTION_STATUS,
  DEFAULT_LATE_POST_LIMIT_MINUTES,
  PUBLISHING_MODES,
  PUBLISHING_STATUS,
  PUBLISH_ERROR_CODES,
  SOCIAL_PLATFORMS,
  WORKSPACE_PUBLISHING_MODES,
  isPlatformAdmin,
} from '@socialhub/shared';
import { aiSettings } from '../../integrations/ai/settings.js';
import { facebookSettings } from '../../integrations/meta/settings.js';
import { isEmailDeliveryConfigured } from '../../lib/mailer.js';
import { AIProviderConfig, PublishDestination, SocialAccount } from '../../models/index.js';
import { cloudflareAiSettings } from '../../integrations/ai/cloudflare.js';
import { getStatus as publishingStatus } from '../publishing/publishing.service.js';

/**
 * The setup checklist (GET /workspaces/:id/setup, owners and admins): everything SocialHub needs
 * to run by itself for this workspace, each as OK, WARNING, ERROR or INFO with what to do. Only
 * server facts members may already see are used (publishing status, AI status, whether email
 * is sent); the operator's own view of the server is the admin console's System page.
 */
export const SETUP_STATUS = Object.freeze({
  OK: 'OK',
  WARNING: 'WARNING',
  ERROR: 'ERROR',
  INFO: 'INFO',
});
const S = SETUP_STATUS;
const WEEK_MS = 7 * 86_400_000;

const check = (id, status, title, detail, action = null) => ({ id, status, title, detail, action });

export async function setupChecklist(workspace, membership, user, { now = new Date() } = {}) {
  const base = `/w/${workspace.slug}`;
  const [pages, publishing, aiConfigs, heldBack] = await Promise.all([
    SocialAccount.find({ workspace: workspace._id, platform: SOCIAL_PLATFORMS.FACEBOOK_PAGE })
      .select('connectionStatus publishingStatus')
      .lean(),
    publishingStatus(workspace),
    AIProviderConfig.find({ workspace: workspace._id })
      .select('provider enabled defaultModel')
      .lean(),
    PublishDestination.countDocuments({
      workspace: workspace._id,
      'error.code': PUBLISH_ERROR_CODES.TOO_LATE,
      completedAt: { $gte: new Date(now.getTime() - WEEK_MS) },
    }),
  ]);
  const checks = [];

  // 1. Facebook Pages.
  const ready = pages.filter(
    (p) =>
      p.connectionStatus === CONNECTION_STATUS.ACTIVE &&
      p.publishingStatus === PUBLISHING_STATUS.READY,
  );
  const broken = pages.length - ready.length;
  if (!facebookSettings()) {
    checks.push(
      check(
        'facebook',
        S.ERROR,
        'Facebook is not set up on this server',
        'The Facebook app ID and secret are missing on the server (META_APP_ID, META_APP_SECRET), so no Page can be connected.',
      ),
    );
  } else if (pages.length === 0) {
    checks.push(
      check('facebook', S.ERROR, 'Connect a Facebook Page', 'No Facebook Page is connected yet.', {
        label: 'Connect a Page',
        to: `${base}/accounts`,
      }),
    );
  } else if (broken > 0) {
    checks.push(
      check(
        'facebook',
        ready.length ? S.WARNING : S.ERROR,
        `${broken} ${broken === 1 ? 'Page needs' : 'Pages need'} attention`,
        `${ready.length} of ${pages.length} Facebook Pages can be posted to. Reconnect the others.`,
        { label: 'Open Social accounts', to: `${base}/accounts` },
      ),
    );
  } else {
    checks.push(
      check(
        'facebook',
        S.OK,
        `${ready.length} Facebook ${ready.length === 1 ? 'Page is' : 'Pages are'} ready`,
        'Posts can be sent to every connected Page.',
      ),
    );
  }

  // 2. Scheduling (the queue) and the worker that sends posts.
  if (publishing.mode === PUBLISHING_MODES.DISABLED) {
    checks.push(
      check(
        'scheduling',
        S.ERROR,
        'Publishing is switched off on this server',
        'Set PUBLISHING_MODE=live on the server (Render › Environment) and redeploy.',
      ),
    );
  } else if (!publishing.canPublish) {
    checks.push(
      check(
        'scheduling',
        S.ERROR,
        'Scheduling does not work yet',
        'The server has no working Redis queue, so posts cannot be scheduled or sent. On Render: create a free Key Value instance and set its Internal URL as REDIS_URL, then redeploy.',
      ),
    );
  } else if (publishing.worker.status === 'NOT_RUNNING') {
    checks.push(
      check(
        'scheduling',
        S.ERROR,
        'Nothing is sending posts',
        'The queue works, but no publishing worker is running, so scheduled posts wait. Check that PUBLISHING_WORKER_INLINE is not set to false, or start the worker.',
      ),
    );
  } else {
    checks.push(
      check(
        'scheduling',
        S.OK,
        'Scheduling works',
        'Posts can be scheduled and are sent at their time.',
      ),
    );
  }

  // 3. Real posts or simulations.
  if (workspace.publishingMode !== WORKSPACE_PUBLISHING_MODES.LIVE) {
    checks.push(
      check(
        'live',
        S.INFO,
        'Posts are simulations',
        publishing.liveAvailable
          ? 'This workspace only simulates posts: nothing reaches Facebook. Switch on real publishing in Settings when you are ready.'
          : 'This server only simulates posts: nothing reaches Facebook.',
        publishing.liveAvailable ? { label: 'Open Settings', to: `${base}/settings` } : null,
      ),
    );
  } else {
    checks.push(check('live', S.OK, 'Real publishing is on', 'Confirmed posts go to Facebook.'));
  }

  // 4. Pictures Facebook can fetch.
  checks.push(
    publishing.storage.publicUrls
      ? check(
          'media',
          S.OK,
          'Facebook can fetch your pictures',
          'Photos and videos are stored where Facebook can download them.',
        )
      : check(
          'media',
          S.ERROR,
          'Facebook cannot fetch your pictures',
          'Files are stored where Facebook cannot reach them, so posts with photos or videos fail. Use STORAGE_DRIVER=database (free) with a public https API_PUBLIC_URL, then redeploy.',
        ),
  );

  // 5. Posts on time: held-back posts mean the server was asleep at their time.
  const limit =
    workspace.latePostLimitMinutes === undefined
      ? DEFAULT_LATE_POST_LIMIT_MINUTES
      : workspace.latePostLimitMinutes;
  if (heldBack > 0) {
    checks.push(
      check(
        'onTime',
        S.WARNING,
        `${heldBack} ${heldBack === 1 ? 'post was' : 'posts were'} held back this week`,
        'They would have gone out late because the server was not running at their time (a free Render server sleeps after 15 minutes without visitors). A paid plan that stays awake fixes this.',
        { label: 'See failed posts', to: `${base}/publishing?tab=failed` },
      ),
    );
  } else {
    checks.push(
      check(
        'onTime',
        S.OK,
        'Posts went out on time',
        limit === null
          ? 'No post was late this week. Late posts are always posted (Posting schedule › Late posts).'
          : `No post was held back this week. Posts more than ${limit >= 60 ? `${limit / 60} ${limit === 60 ? 'hour' : 'hours'}` : `${limit} minutes`} late are held back.`,
      ),
    );
  }

  // 6. Posting times.
  const slots = workspace.postingSlots?.length ?? 0;
  checks.push(
    slots
      ? check(
          'schedule',
          S.OK,
          `${slots} posting ${slots === 1 ? 'time' : 'times'} a week`,
          'Plan my week and “Next free posting time” use them.',
        )
      : check(
          'schedule',
          S.WARNING,
          'Set your posting times',
          'Plan my week fills your weekly posting times; without them it has nothing to plan.',
          { label: 'Set posting times', to: `${base}/schedule` },
        ),
  );

  // 7. AI.
  const ai = aiSettings();
  const writer = aiConfigs.some((c) => c.enabled !== false && c.defaultModel);
  if (ai.mode === AI_MODES.DISABLED) {
    checks.push(
      check(
        'ai',
        S.INFO,
        'AI is switched off on this server',
        'Writing help, Plan my week and AI pictures need AI_MODE=live on the server.',
      ),
    );
  } else if (!writer) {
    checks.push(
      check(
        'ai',
        S.WARNING,
        'Add an AI key',
        'Plan my week and writing help need an AI provider with a default model (Google Gemini has a free tier).',
        { label: 'Open AI providers', to: `${base}/settings` },
      ),
    );
  } else {
    // Free pictures need Cloudflare on the server; otherwise a Google key makes them.
    const images =
      Boolean(cloudflareAiSettings()) ||
      aiConfigs.some((c) => c.provider === AI_PROVIDERS.GEMINI && c.enabled !== false);
    checks.push(
      check(
        'ai',
        S.OK,
        'AI writing is ready',
        images
          ? 'Writing help, Plan my week and AI pictures can be used.'
          : 'Writing help and Plan my week can be used.',
      ),
    );
  }

  // 8. Brand kit.
  const kit = workspace.brandKit ?? {};
  const branded = Boolean(kit.description || kit.voice || kit.imageStyle || kit.logo);
  checks.push(
    branded
      ? check('brand', S.OK, 'Brand kit is set', 'AI texts and pictures follow your brand.')
      : check(
          'brand',
          S.INFO,
          'Add your brand kit',
          'Describe your business, tone of voice and picture style, and add your logo, so AI posts sound and look like you.',
          { label: 'Open Brand kit', to: `${base}/brand` },
        ),
  );

  // 9. Emails.
  checks.push(
    isEmailDeliveryConfigured()
      ? check(
          'email',
          S.OK,
          'Emails are sent',
          'Invitations, password resets and notification emails go out.',
        )
      : check(
          'email',
          S.WARNING,
          'Emails are not sent',
          'No email server is set (SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM), so invitations, password resets and notification emails are not delivered. The bell still works.',
        ),
  );

  const counts = Object.fromEntries(Object.values(S).map((s) => [s, 0]));
  for (const c of checks) counts[c.status] += 1;
  return {
    checks,
    counts,
    // Operators can see the server itself in the admin console.
    operator: isPlatformAdmin(user) ? { to: '/admin/system' } : null,
  };
}
