import {
  ACTIVE_DESTINATION_STATES,
  DESTINATION_STATES as D,
  MONTHLY_REPORT_LIMITS as L,
  composeCaption,
} from '@socialhub/shared';
import { validationError } from '../../lib/errors.js';
import { PublishDestination, PublishJob } from '../../models/index.js';
import { analyticsScope } from './analytics.service.js';
import { dayIn, dayStart } from './analytics.time.js';

/**
 * The monthly report (docs/ANALYTICS.md, "Monthly report"): one calendar month in the
 * workspace's time zone, from SocialHub's own publishing records, made to be printed or saved
 * as a PDF and sent to a client. A post counts in the month it was published (or failed). Same
 * rules as every analytics read: analytics:read, only the accounts the member may use, and
 * never a post hidden from them. Likes and reach are not part of it.
 */

const validZone = (timeZone) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
};

/** `YYYY-MM` moved by `n` months. */
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const daysIn = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** `{ from, to }`: the instants the month starts and ends (exclusive) in `timeZone`. */
const monthRange = (month, timeZone) => ({
  from: dayStart(`${month}-01`, timeZone),
  to: dayStart(`${addMonths(month, 1)}-01`, timeZone),
});

const clip = (text, n) => [...String(text ?? '').trim()].slice(0, n).join('');

const accountOf = (d) => ({
  id: String(d.socialAccount),
  name: d.accountName,
  platform: d.platform,
});

/** A scheduled post that went out within ON_TIME_MINUTES of its time. */
const ON_TIME_MS = L.ON_TIME_MINUTES * 60 * 1000;

export async function getMonthlyReport(workspace, membership, query, { now = new Date() } = {}) {
  const timeZone = validZone(workspace.timezone);
  const thisMonth = dayIn(now, timeZone).slice(0, 7);
  if (query.month > thisMonth) {
    throw validationError({ fields: { month: 'Choose this month or an earlier one' } });
  }
  // The accounts this member may use and the posts hidden from them (the range is not used).
  const ctx = await analyticsScope(workspace, membership, { accountId: query.accountId }, now);
  const { from, to } = monthRange(query.month, timeZone);
  const scope = {
    workspace: workspace._id,
    socialAccount: { $in: ctx.accountIds },
    ...(ctx.hidden.length ? { job: { $nin: ctx.hidden } } : {}),
  };
  const done = { ...scope, completedAt: { $gte: from, $lt: to } };
  const previous = monthRange(addMonths(query.month, -1), timeZone);
  const current = query.month === thisMonth;
  const next = current ? monthRange(addMonths(query.month, 1), timeZone) : null;

  const [perAccount, perDay, published, failed, previousPublished, plannedNext, plannedLeft] =
    await Promise.all([
      PublishDestination.aggregate([
        { $match: { ...done, state: { $in: [D.PUBLISHED, D.FAILED] } } },
        {
          $group: {
            _id: { account: '$socialAccount', state: '$state', simulated: '$simulated' },
            n: { $sum: 1 },
            last: { $max: '$completedAt' },
            scheduled: {
              $sum: { $cond: [{ $ifNull: ['$scheduledAt', false] }, 1, 0] },
            },
            onTime: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ifNull: ['$scheduledAt', false] },
                      { $lte: [{ $subtract: ['$completedAt', '$scheduledAt'] }, ON_TIME_MS] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      // Real posts per day of the month and per weekday, in the workspace's time zone.
      PublishDestination.aggregate([
        { $match: { ...done, state: D.PUBLISHED, simulated: { $ne: true } } },
        {
          $group: {
            _id: {
              day: { $dayOfMonth: { date: '$completedAt', timezone: timeZone } },
              weekday: { $isoDayOfWeek: { date: '$completedAt', timezone: timeZone } },
            },
            n: { $sum: 1 },
          },
        },
      ]),
      PublishDestination.find({ ...done, state: D.PUBLISHED })
        .select(
          'job socialAccount accountName platform simulated completedAt scheduledAt externalUrl editedText postDeletedAt',
        )
        .sort({ completedAt: 1, _id: 1 })
        .limit(L.POSTS_MAX)
        .lean(),
      PublishDestination.find({ ...done, state: D.FAILED })
        .select('job socialAccount accountName platform simulated completedAt error.code')
        .sort({ completedAt: 1, _id: 1 })
        .limit(L.FAILURES_MAX)
        .lean(),
      PublishDestination.countDocuments({
        ...scope,
        state: D.PUBLISHED,
        simulated: { $ne: true },
        completedAt: { $gte: previous.from, $lt: previous.to },
      }),
      next
        ? PublishDestination.countDocuments({
            ...scope,
            state: { $in: ACTIVE_DESTINATION_STATES },
            scheduledAt: { $gte: next.from, $lt: next.to },
          })
        : null,
      current
        ? PublishDestination.countDocuments({
            ...scope,
            state: { $in: ACTIVE_DESTINATION_STATES },
            scheduledAt: { $gte: now, $lt: to },
          })
        : null,
    ]);

  const jobs = await PublishJob.find({
    _id: { $in: [...new Set([...published, ...failed].map((d) => String(d.job)))] },
  })
    .select('content')
    .lean();
  const contentOf = new Map(jobs.map((job) => [String(job._id), job.content ?? {}]));
  const captionOf = (d) =>
    clip(
      d.editedText ?? composeCaption(contentOf.get(String(d.job)) ?? {}, d.platform),
      L.CAPTION_PREVIEW,
    );

  const totals = { published: 0, simulated: 0, failed: 0, scheduled: 0, onTime: 0 };
  const byAccount = new Map(
    ctx.accounts.map((a) => [
      String(a._id),
      {
        id: String(a._id),
        name: a.name,
        platform: a.platform,
        published: 0,
        simulated: 0,
        failed: 0,
        lastPublishedAt: null,
      },
    ]),
  );
  for (const row of perAccount) {
    const account = byAccount.get(String(row._id.account));
    if (!account) continue;
    if (row._id.state === D.FAILED) {
      // A practice post that failed is listed (marked) but not counted as a failure.
      if (!row._id.simulated) {
        account.failed += row.n;
        totals.failed += row.n;
      }
    } else if (row._id.simulated) {
      account.simulated += row.n;
      totals.simulated += row.n;
    } else {
      account.published += row.n;
      totals.published += row.n;
      totals.scheduled += row.scheduled;
      totals.onTime += row.onTime;
      if (!account.lastPublishedAt || row.last > account.lastPublishedAt) {
        account.lastPublishedAt = row.last;
      }
    }
  }
  const byDay = Array(daysIn(query.month)).fill(0);
  // Monday first, as the posting schedule shows the week.
  const byWeekday = Array(7).fill(0);
  for (const row of perDay) {
    byDay[row._id.day - 1] += row.n;
    byWeekday[row._id.weekday - 1] += row.n;
  }

  return {
    month: query.month,
    timeZone,
    generatedAt: now,
    complete: !current,
    totals: {
      ...totals,
      late: totals.scheduled - totals.onTime,
      pages: [...byAccount.values()].filter((a) => a.published > 0).length,
    },
    onTimeMinutes: L.ON_TIME_MINUTES,
    previous: { month: addMonths(query.month, -1), published: previousPublished },
    next: next ? { month: addMonths(query.month, 1), planned: plannedNext } : null,
    plannedThisMonth: plannedLeft,
    accounts: [...byAccount.values()].sort(
      (a, b) =>
        b.published - a.published || b.simulated - a.simulated || a.name.localeCompare(b.name),
    ),
    byDay,
    byWeekday,
    posts: published.map((d) => ({
      id: String(d._id),
      account: accountOf(d),
      publishedAt: d.completedAt,
      captionPreview: captionOf(d),
      simulated: Boolean(d.simulated),
      // Only a real post has a link, and only the one Meta gave us.
      url: d.simulated || d.postDeletedAt ? null : (d.externalUrl ?? null),
      deleted: Boolean(d.postDeletedAt),
    })),
    postsShown: published.length,
    failures: failed.map((d) => ({
      id: String(d._id),
      account: accountOf(d),
      at: d.completedAt,
      captionPreview: captionOf(d),
      simulated: Boolean(d.simulated),
      errorCode: d.error?.code ?? null,
    })),
  };
}
