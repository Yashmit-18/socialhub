// READ-ONLY check of what Meta shares for the posts SocialHub really published, using the same
// code a sync uses (modules/analytics/adapters/meta.js). GET requests only. It writes nothing:
// not to MongoDB, not to Redis, not to Meta. It prints no token, secret or paging link, only
// counts, metric values and the names of permissions the login has not granted.
//
//   npm run analytics:check-live -w @socialhub/api                    every workspace
//   npm run analytics:check-live -w @socialhub/api -- my-workspace    one workspace (its slug)
//
// It works whatever ANALYTICS_MODE is set to: use it to see what a sync would read before
// switching ANALYTICS_MODE=live, or after granting a permission and reconnecting Facebook.
import { CONNECTION_STATUS, DESTINATION_STATES } from '@socialhub/shared';
import { config } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/db/mongoose.js';
import {
  PublishDestination,
  PublishJob,
  SocialAccount,
  SocialConnection,
  Workspace,
} from '../src/models/index.js';
import { metaInsightsAdapter } from '../src/modules/analytics/adapters/meta.js';
import { dayIn } from '../src/modules/analytics/analytics.time.js';

const slug = process.argv[2];
const MAX_POSTS = 25;
const show = (metrics) =>
  Object.keys(metrics).length
    ? Object.entries(metrics)
        .map(([key, value]) => `${key} ${value}`)
        .join(', ')
    : 'nothing reported';
const reason = (err) => `${err.code ?? err.name}: ${String(err.message).slice(0, 200)}`;

let failures = 0;
await connectDatabase(config.mongo.uri, { autoIndex: false });
try {
  const workspaces = await Workspace.find(slug ? { slug } : {})
    .select('name slug timezone')
    .lean();
  if (slug && workspaces.length === 0) throw new Error(`No workspace with the slug "${slug}"`);
  for (const workspace of workspaces) {
    const accounts = await SocialAccount.find({ workspace: workspace._id })
      .select('+accessToken platform name externalId connection connectionStatus')
      .sort({ name: 1 });
    if (accounts.length === 0) continue;
    const existing = accounts.map((account) => account._id);
    const orphans = await PublishDestination.countDocuments({
      workspace: workspace._id,
      state: DESTINATION_STATES.PUBLISHED,
      simulated: { $ne: true },
      externalPostId: { $exists: true },
      socialAccount: { $nin: existing },
    });
    console.log(`\nWorkspace "${workspace.name}" (${workspace.slug})`);
    if (orphans) {
      console.log(
        `  ${orphans} real post(s) belong to an account record that was removed. A sync attaches them to the same Page if it is connected again.`,
      );
    }
    const today = dayIn(new Date(), workspace.timezone ?? 'UTC');
    for (const account of accounts) {
      console.log(`  ${account.name} (${account.platform})`);
      if (account.connectionStatus !== CONNECTION_STATUS.ACTIVE) {
        console.log(`    skipped: the login is ${account.connectionStatus}; reconnect it`);
        continue;
      }
      const connection = await SocialConnection.findById(account.connection)
        .select('provider status grantedScopes')
        .lean();
      const accessToken = account.getAccessToken();
      if (!accessToken) {
        console.log('    skipped: no stored login');
        continue;
      }
      const missing = new Set();
      try {
        const result = await metaInsightsAdapter.fetchAccountInsights({
          account,
          connection,
          accessToken,
          days: [today],
          today,
        });
        for (const name of result.missingPermissions ?? []) missing.add(name);
        const day = result.days.find((entry) => entry.day === today);
        console.log(`    today (${today}): ${show(day?.metrics ?? {})}`);
      } catch (err) {
        failures += 1;
        console.log(`    account insights failed: ${reason(err)}`);
        continue;
      }
      const destinations = await PublishDestination.find({
        workspace: workspace._id,
        socialAccount: account._id,
        state: DESTINATION_STATES.PUBLISHED,
        simulated: { $ne: true },
        externalPostId: { $exists: true },
      })
        .select('platform job externalPostId completedAt')
        .sort({ completedAt: -1 })
        .limit(MAX_POSTS)
        .lean();
      if (destinations.length === 0) {
        console.log('    no real posts published through SocialHub yet');
      } else {
        const jobs = await PublishJob.find({ _id: { $in: destinations.map((d) => d.job) } })
          .select('content.media.kind')
          .lean();
        const hasVideo = new Map(
          jobs.map((job) => [
            String(job._id),
            (job.content?.media ?? []).some((media) => media.kind === 'VIDEO'),
          ]),
        );
        const posts = destinations.map((d) => ({
          _id: d._id,
          platform: d.platform,
          externalPostId: d.externalPostId,
          hasVideo: hasVideo.get(String(d.job)) ?? false,
        }));
        try {
          const result = await metaInsightsAdapter.fetchPostInsights({
            account,
            connection,
            accessToken,
            posts,
          });
          for (const name of result.missingPermissions ?? []) missing.add(name);
          const byId = new Map(result.items.map((item) => [item.postId, item.metrics]));
          for (const d of destinations) {
            const post = posts.find((p) => String(p._id) === String(d._id));
            const metrics = byId.get(String(d._id));
            console.log(
              `    ${d.completedAt.toISOString().slice(0, 16)}Z ${post.hasVideo ? 'video' : 'post '}: ${metrics ? show(metrics) : 'could not be read'}`,
            );
          }
          if (result.failed) {
            failures += 1;
            console.log(`    ${result.failed} post(s) could not be read`);
          }
        } catch (err) {
          failures += 1;
          console.log(`    post insights failed: ${reason(err)}`);
        }
      }
      if (missing.size) {
        console.log(
          `    not granted on this login, so some numbers are unavailable: ${[...missing].sort().join(', ')}`,
        );
      }
    }
  }
  console.log(
    failures
      ? `\nFinished with ${failures} problem(s). Nothing was stored.`
      : '\nFinished. Nothing was stored.',
  );
} finally {
  await disconnectDatabase();
}
process.exitCode = failures ? 1 : 0;
