# Analytics & Publishing Intelligence

How SocialHub reports on publishing and on Facebook and Instagram performance, the API the
Analytics screen (`/w/:slug/analytics`) uses, and what is still needed before Meta insights
can be read for real. Briefed as "Phase 6"; recorded as Phase 7 in the project history
because Phase 6 is the Facebook Group distribution workflow.

> **Status (2026-11-30).** Implemented and covered by automated tests; the sync queue was run
> end to end on a real Redis (Memurai) with demo data. Reading from Meta is **off by default**
> (`ANALYTICS_MODE=disabled`) and is switched on with `ANALYTICS_MODE=live`. With the
> permissions SocialHub already asks for, the follower count of a Page and the views, likes and
> comments of video posts were read from real Pages on 2026-11-30 (read-only check, nothing
> stored). Numbers that need `pages_read_user_content` or `read_insights`, and everything on
> Instagram, have only met a simulated Meta. See [Post insights](#7-post-insights-and-growth),
> [Meta insights](#6-meta-insights) and [Verification](#verification).

## 1. Two kinds of numbers, never mixed

| Kind                   | Comes from                                                  | Shown as                                                                                                                    |
| ---------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Publishing figures** | SocialHub's own `PublishJob` / `PublishDestination` records | Always available. Split by publishing mode: **simulated** and **live** never add up. A 0 is a real 0                        |
| **Insights**           | One source per request: `META` or `SIMULATED`               | `META`: read from Meta's Graph API. `SIMULATED`: demo values made by the development adapter, always labelled **DEMO DATA** |

Rules:

- A metric that was not reported is stored as **absent** and returned as `null`; the web app
  shows **Unavailable**. It is never 0.
- Every total says how many accounts reported it (`accountsReporting` of `accountsInScope`).
- Demo data is written only in `simulated` mode (refused in production), stored with source
  `SIMULATED`, and shown only when the person picks "Demo data". It never appears in Meta
  figures, and a sync run keeps the source it was created with.
- Only posts published through SocialHub are listed. A simulated post has no link and no Meta
  metrics; Meta metrics exist only for posts with a real Meta post id.

## 2. Formulas

| Figure                     | Definition                                                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publishing success rate    | deliveries PUBLISHED ÷ (PUBLISHED + FAILED) × 100. Cancelled, scheduled and in-progress deliveries are not in the denominator; null when nothing finished         |
| Average publishing time    | for PUBLISHED deliveries: completion time − start of the first recorded attempt, averaged                                                                         |
| Retries                    | `extraAttempts` = Σ (attempts − 1); `destinationsRetried` = deliveries with more than one attempt                                                                 |
| Reach over a range         | **daily reach added up** ("Daily reach, added up"): a person reached on two days counts twice. Not a count of unique people                                       |
| Followers over a range     | the latest reported value per account, added up across accounts                                                                                                   |
| Follower growth            | per account: last reported followers − first reported followers in the range; added up across accounts that reported both ends                                    |
| Engagement                 | the platform's own total of interactions (Instagram `total_interactions`, Facebook `page_post_engagements`). Never summed by SocialHub from likes + comments      |
| Engagement rate (per post) | engagement ÷ reach × 100 of that post, where reach = unique accounts that saw it. Null unless both are reported and reach > 0. Not computed per account or period |

Meta does not define an engagement rate; this one is SocialHub's own definition. Publishing
figures are attributed to the day the job was created; per-day results to the day each
delivery finished, both in the workspace time zone.

## 3. Data model

| Model              | Holds                                                                                             | Indexes                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AccountInsight`   | one day (`YYYY-MM-DD`) of metrics for one account, from one source                                | unique (`socialAccount`, `source`, `day`); (`workspace`, `source`, `day`)                                                                                             |
| `PostInsight`      | lifetime metrics of one SocialHub post (`publishDestination`), from one source, as of `fetchedAt` | unique (`publishDestination`, `source`); (`workspace`, `source`, `socialAccount`)                                                                                     |
| `PostInsightDay`   | the same reading kept under the day it was made: the history a post's growth is read from         | unique (`publishDestination`, `source`, `day`); (`workspace`, `socialAccount`)                                                                                        |
| `AnalyticsSyncRun` | one sync of one account: status, days read, attempts, safe error, result                          | unique partial (`socialAccount`, `source`) where `active: true`; (`workspace`, `socialAccount`, `createdAt`); recovery (`status`, `lockedUntil`), (`status`, `dueAt`) |

Metrics are normalized (`packages/shared/src/analytics.js`): `reach`, `impressions`,
`views`, `likes`, `comments`, `shares`, `saves`, `engagement`, `followers`, `profileVisits`,
`watchTimeSec`, `avgWatchTimeSec`. Values are non-negative numbers or absent. No token is ever
stored in these collections. No caching: the reads are indexed aggregations over a workspace's
own rows, and nothing measured so far needs a cache. Sync status reads, per account, the last run and the last
successful run with one index lookup each, so it does not slow down as the sync history grows;
the posts CSV is one aggregation of at most 5,000 rows.

## 4. API

All under `/api/v1/workspaces/:workspaceId/analytics`, standard error shape.

| Method | Path                      | Permission       | Notes                                                                                                                         |
| ------ | ------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/overview`               | `analytics:read` | publishing per mode, insight totals with coverage, server status                                                              |
| GET    | `/trends`                 | `analytics:read` | per-day publishing results per mode; per-day insight series (gaps = null)                                                     |
| GET    | `/accounts`               | `analytics:read` | per account: publishing per mode, insight totals, last sync                                                                   |
| GET    | `/posts`                  | `analytics:read` | published posts with metrics, `mediaKind` and `change`; `page`, `limit` ≤ 100, `sortBy`, `sortOrder`, `postId`                |
| GET    | `/post-insights`          | `analytics:read` | the posts of the range: how many, totals per metric, total per day, permissions not granted (section 7)                       |
| GET    | `/posts/:postId/history`  | `analytics:read` | every daily reading of one post, oldest first; query `source` only; `404` when the member may not see the post                |
| GET    | `/top-posts`              | `analytics:read` | best posts by `metric` (only posts that have it); `limit` ≤ 20                                                                |
| GET    | `/publishing-performance` | `analytics:read` | publishing per mode plus per-day results                                                                                      |
| GET    | `/sync-status`            | `analytics:read` | per account: last run, last successful run, whether one is active                                                             |
| GET    | `/best-times`             | `analytics:read` | the range's published posts by weekday and 3-hour slot (workspace time zone): average of one metric, the best slot (below)    |
| GET    | `/monthly-report?month=`  | `analytics:read` | one calendar month to print or send to a client (section 8); `month` `YYYY-MM`, optional `accountId`                          |
| GET    | `/export?type=`           | `analytics:read` | CSV: `accounts`, `posts` or `publishing` (≤ 5,000 rows)                                                                       |
| POST   | `/sync`                   | `analytics:sync` | body `{ accountIds? }`; `202` when something was queued, else `200`; `{ source, simulated, queued, alreadyRunning, skipped }` |

Common query: `startDate` and `endDate` (calendar days in the workspace time zone, both or
neither; default last 30 days; at most 366 days; ending no later than tomorrow, a day of leeway
for clocks and time zones), `platform`, `accountId`, `source` (`META` default, or
`SIMULATED`). Every value is validated (`422`). CSV files start with a UTF-8 byte order mark.

**Best time to post** (`/best-times`, added 2026-12-02): only posts of the asked source (real
posts for `META`, simulated ones for `SIMULATED`) with a reported number count. The metric is
the first of engagement, views, reach that at least 6 posts report. Nothing is suggested below 6
posts; a weekday or slot needs 2 posts to be suggested, and at least two such slots must exist.
`liftPercent` compares the best slot with the average of all eligible posts. It describes the
workspace's own past posts, and the screen says it is not a guarantee. When scheduling a post, the
publish dialogs offer **Use my best time**, which fills in the next matching day and time
(`apps/web/src/features/publishing/bestTime.js`, last 90 days, real insights only).

Permissions: every role has `analytics:read`; editors and above have `analytics:sync`. Every
query is limited to the accounts the member may use (`accessibleAccountFilter`). A job that
touches an account the member may not use is left out entirely, as on the Publishing screen.
An account outside the member's access, or of another workspace, answers `404` like an
unknown id.

## 5. Synchronization

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant M as MongoDB
  participant R as Redis (socialhub-analytics)
  participant W as Analytics worker
  participant P as Adapter (simulated / Meta)
  B->>A: POST /analytics/sync
  A->>A: mode on? queue READY? account access
  A->>M: one AnalyticsSyncRun per account (active, unique per account+source)
  A->>R: { runId } per run
  R->>W: { runId }
  W->>M: claim (QUEUED → RUNNING, lock token)
  W->>P: account insights for the days, then post insights
  W->>M: upsert AccountInsight, then PostInsight
  W->>M: SUCCEEDED / PARTIAL / RETRY_SCHEDULED / FAILED (only with the lock token)
```

- **Modes** (`ANALYTICS_MODE`): `disabled` (default: syncs answer `503 ANALYTICS_DISABLED`),
  `simulated` (development only, demo data), `live` (reads real numbers from Meta, GET only).
  In LIVE a Facebook Page needs only `pages_read_engagement`, which SocialHub already asks for;
  `pages_read_user_content` and `read_insights` add more numbers (section 6), and what a login
  has not granted stays unavailable while the rest is read. The run then lists those
  permissions in `result.missingPermissions`. An Instagram account without its insights
  permissions stops with `PERMISSION_MISSING` before calling Meta and stores nothing. A metric
  Meta does not return is left out as unavailable, never 0. Real (`META`) and demo
  (`SIMULATED`) figures are stored and shown apart.
- **Automatic sync** (LIVE only): every connected account is synced again on its own once it
  has had no run for `ANALYTICS_AUTO_SYNC_HOURS` (default 6, `0` = only on request). The
  worker's sweep looks every 5 minutes and queues at most 25 accounts at a time. Such a run has
  `trigger: AUTO` and no `requestedBy`; it reads with the account's stored login exactly as a
  run a member starts, and records no activity entry. Any run counts towards the wait, so a
  failing account is asked again after the same time, not every minute. A server that is
  asleep (a free hosting plan) syncs when it wakes up, so its history can have gaps.
- **A day's Page insights are merged**, metric by metric: a later reading of the same day that
  lacks a metric (the follower level is only known on the day itself) does not erase it.
- **Queue:** its own BullMQ queue `socialhub-analytics` on the same Redis, built with the
  publishing queue's connection code (verified on a real Redis on 2026-11-23), so syncs never
  hold up publishing. An entry carries one run id and nothing else (the shared helper stores
  it under the field name `destinationId`). Redis unreachable → `503 QUEUE_UNAVAILABLE`, nothing
  created. There is no in-memory queue.
- **No duplicates:** a partial unique index allows one active run per account and source;
  simultaneous requests get `alreadyRunning`. A worker claims a run atomically; duplicate
  deliveries are skipped.
- **Incremental:** the first sync reads 30 days; later ones start 2 days before the last
  successful day (Meta revises recent days, up to 48 hours), never more than 90 days back.
- **Partial failure:** account insights are saved before posts are read; failed posts make the
  run `PARTIAL` without losing what was read.
- **Retries:** temporary problems retry with exponential backoff (1 min base, doubling, 30 min
  cap, jitter), up to `ANALYTICS_MAX_ATTEMPTS` (4); a rate limit waits at least 15 minutes.
  Refusals, missing permissions and expired logins fail at once.
- **Recovery** (worker start and every minute): a run whose worker stopped is queued again
  (reading insights is safe to repeat), or fails as `INTERRUPTED` once its attempts are used;
  a waiting run whose queue entry was lost is queued again.
- **Worker:** inside the API process by default (`ANALYTICS_WORKER_INLINE=true`), or with
  `npm run worker` next to the publish worker (with `PUBLISHING_MODE=disabled` that process
  runs the analytics worker alone).

## 6. Meta insights

Read through the existing OAuth tokens, only in the worker, only from `graph.facebook.com` /
`graph.instagram.com`, and only with `ANALYTICS_MODE=live`.

**Facebook Pages are read in layers**, each with the permission it needs. A permission the
login has not granted costs only the numbers it unlocks:

| Permission                | Asked for        | Numbers it gives                                                                                                           | Checked against real Meta                           |
| ------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `pages_read_engagement`   | yes              | Page followers (`followers_count`, the day of the sync); a **video** post's views, likes and comments, read from the Video | **Yes, 2026-11-30** (read-only, 4 Pages, 16 videos) |
| `pages_read_user_content` | since 2026-12-02 | likes, comments and shares of a **feed** post (text, photo, album)                                                         | Only the refusal without it (error 10), 2026-11-30  |
| `read_insights`           | since 2026-12-02 | Page insights per day; a post's views and unique viewers (reach). Meta reports them only for Pages with 100 or more likes  | No: simulated Meta only                             |

How a Facebook post is read:

- A post id with an underscore (`pageid_postid`) is a feed post. Publishing stores a **video
  id** for a video post (and, rarely, a photo id): that object reports its own `views`,
  `likes` and `comments`, and names its feed post in `post_id`.
- The share count alone needs no extra permission, but Facebook leaves the field out for a
  post nobody shared, so shares stay unavailable until the first share.
- Likes are reactions of type "Like". Other reactions are not counted.
- With `read_insights`, a video keeps its own view count; the feed post's insights only add
  what the video did not report (reach).

Since 2026-12-02 SocialHub asks for both (`META_FACEBOOK_SCOPES`); a login connected before that has to be reconnected once to grant them. For people without a role on the Meta app they need Advanced Access (App Review). To get the numbers of the last two rows on a server that does not ask for them yet: add the permission to the Meta app (App Review is
needed before people without a role on the app can grant it), add it to
`META_FACEBOOK_SCOPES`, restart the API and reconnect the Facebook login under Accounts.
`npm run analytics:check-live -w @socialhub/api` shows, read-only, what each account returns.

Metric names as documented on 2026-11-23 (Meta retired `page_impressions*`, `page_fans`,
Instagram `impressions` and `profile_views` in 2025):

| Account         | Call                                                                                                      | Metrics → SocialHub                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facebook Page   | `GET /{page-id}/insights?period=day&since&until` (≤ 90 days per request)                                  | `page_media_view`→views, `page_total_media_view_unique`→reach, `page_post_engagements`→engagement, `page_follows`→followers, `page_views_total`→profileVisits |
| Instagram       | `GET /{ig-user-id}/insights?period=day&metric_type=total_value&since&until`, one request per day          | `reach`, `views`, `total_interactions`→engagement, `likes`, `comments`, `shares`, `saves`; followers from the `followers_count` field, today only             |
| Facebook post   | `GET /{post-id}/insights?period=lifetime`; `GET /{post-id}?fields=reactions.type(LIKE)…,comments…,shares` | `post_media_view`→views, `post_total_media_view_unique`→reach, likes, comments, shares                                                                        |
| Instagram media | `GET /{media-id}/insights`                                                                                | `reach`, `views`, `likes`, `comments`, `saved`→saves, `shares`, `total_interactions`→engagement                                                               |

If Meta refuses a request because one metric name is not available, each metric is asked for
on its own and the others are kept. Missing metrics stay unavailable.

**Instagram is all or nothing** (the adapter refuses before calling Meta without them):
Instagram via Facebook Login `instagram_basic` + `instagram_manage_insights` +
`pages_read_engagement`; Instagram Login `instagram_business_basic` +
`instagram_business_manage_insights`. Some Instagram metrics need 100+ followers. No Instagram
call has been run against the real Graph API.

**Switching `ANALYTICS_MODE=live` on a public server:** the server needs Redis (`REDIS_URL`)
for the sync queue. Since 2026-11-30 the privacy policy
(`apps/web/src/pages/legal/legalContent.js`) says that the view, like, comment and share
counts of posts published through SocialHub and the Page's follower count are read from Meta
a few times a day, and that Meta's detailed audience insights are not read. Change that
sentence before `read_insights` is requested or anything beyond those counts is read.

## 7. Post insights and growth

The **Post insights** section of the Analytics screen lists every post published through
SocialHub in the range with the numbers last read for it, and shows how they grow.

- **A reading per day.** Every sync stores a post's numbers twice: as its latest reading
  (`PostInsight`) and under the day of the sync in the workspace time zone (`PostInsightDay`).
  A second sync on the same day replaces that day's row. Days without a sync have no row;
  nothing is estimated for them.
- **Change of a post** (`change` on `/posts` and in the history): its latest reading minus its
  earliest reading of the last 7 days, per metric, with the day it is measured from (`since`).
  `null` for a metric either reading lacks, and `change` is `null` until the post has readings
  on two different days. A count can go down (a like taken back).
- **Totals** (`/post-insights`): the latest readings of the posts published in the range, added
  up per metric, with how many posts reported each (`postsReporting`). A metric no post
  reported is `null`.
- **Total per day** (`series`): for each day of the range, the total as known on that day:
  every post counts with its last reading up to then (carried forward to later days). `null`
  before the first reading. At most 2,000 posts per request.
- **Permissions not granted** (`missingPermissions`): from the last successful sync of each
  account in scope, so the screen can say why a number is missing and what would give it.
- **Posts of a Page that was removed and connected again.** The new connection is a new
  record, and the posts published through the old one would be left without insights. During a
  sync the real posts of the workspace whose account record no longer exists are attached to
  the Page being synced when Meta confirms they are its own: the Page id at the start of a
  feed post's id, or the `from` of a video (asked only for posts published under the same
  account name). A name alone never attaches a post. At most 50 per sync.

## 8. Monthly report

`GET /monthly-report?month=YYYY-MM[&accountId=]` (added 2026-12-10, `monthlyReport.js`) gives one
calendar month in the workspace time zone, for the **Monthly report** page (`/w/:slug/report`).
That page shows the month on one sheet and prints it, or saves it as a PDF, without the app's
menus and in light colours even in dark mode.

- **Source:** SocialHub's own publishing records. Likes, comments and reach are not part of it.
- **Which month a post belongs to:** the month it was published (or failed) in the workspace
  time zone (`completedAt`).
- **Same rules as every analytics read:** only the accounts the member may use, never a hidden
  job, and a `404` for an account outside their access.
- **Which months:** months after the current one answer `422`.
- **Totals:** real posts published, practice posts (`simulated`, counted apart and marked in the
  list), failed posts, and the Pages with at least one real post.
- **On time:** the real posts with a planned time (`scheduledAt`) and those that went out within
  15 minutes of it (`onTime`, `late`). A post published straight away has no planned time and is
  not counted here.
- **Compared with:** the previous month's real posts (`previous.published`).
- **Per account:** published, practice, failed and the last real post, for every account in
  scope, including those with no post that month.
- **Per day and per weekday:** real posts per day of the month (`byDay`) and per weekday, Monday
  first (`byWeekday`), in the workspace time zone.
- **Lists:**
  - `posts`: at most 500, oldest first, with a 160-character caption preview (the edited text
    when the post was edited on Facebook) and the link Meta gave. There is no link for a practice
    post or a deleted one.
  - `failures`: at most 100, with the error code only (never the provider's message).
- **Only for the current month:**
  - `plannedThisMonth`: posts still planned before the month ends.
  - `next.planned`: posts planned for the next month.
  - `complete` is `false`.

## Verification

What was checked on 2026-11-23, and how. "Real" means the actual component ran; "simulated"
means a stand-in was used.

| What                                                                                                                                                                             | How                                                                                                                                                                      | Result                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| Formulas, mode → source mapping, permissions, request schemas                                                                                                                    | Shared tests (`packages/shared/test/analytics.test.js`)                                                                                                                  | 14 pass                      |
| Publishing figures per mode, filters, time zone, insights with coverage, demo/Meta separation, trends, posts and paging, top posts, access per role and account, workspaces, CSV | API tests through real requests on an in-memory MongoDB (`apps/api/test/analytics.test.js`)                                                                              | 27 pass                      |
| Sync: off / Redis unreachable, payloads, duplicates, editor scope, reconnect skip, incremental range, retries and backoff, PARTIAL, mode change, recovery, no secrets            | API tests with a test-only queue (`apps/api/test/analytics.sync.test.js`)                                                                                                | 22 pass                      |
| Meta insights adapter (scopes, Page metrics with per-metric fallback, Instagram per day, posts, rate limit, expired token)                                                       | Same file, against a **fake Meta transport**. **Never run against the real Graph API**                                                                                   | Pass (simulated Meta only)   |
| Sync on a real Redis, end to end                                                                                                                                                 | `npm run analytics:verify -w @socialhub/api` on **Memurai 4.1.2** (Redis API 7.2.5): real API and worker processes, BullMQ, temporary MongoDB, **simulated Meta** (demo) | **34/34**                    |
| Analytics screen                                                                                                                                                                 | Component tests with a mocked API (`AnalyticsPage.test.jsx`)                                                                                                             | 18 pass                      |
| Analytics screen in a browser                                                                                                                                                    | Production build in headless Chrome against the real API with seeded records, at 360, 768, 1024 and 1440 px, light and dark                                              | No horizontal overflow       |
| Index use                                                                                                                                                                        | `explain()` of the main reads on seeded data                                                                                                                             | Every one uses an index scan |
| Post insights: permission layers, daily readings, change, totals per day, history, access, posts of a reconnected Page, automatic sync                                           | API tests (`analytics.test.js`, `analytics.sync.test.js`), Meta calls against a **fake Meta transport**                                                                  | Pass (2026-11-30)            |
| Reading from real Meta: Page followers; views, likes and comments of video posts                                                                                                 | `npm run analytics:check-live -w @socialhub/api` on 2026-11-30: the sync's own adapter, GET only, 4 real Pages and 16 real video posts, **nothing stored**               | **Read correctly**           |
| A whole LIVE sync against real Meta: the real processor and read endpoints' code on a **throwaway in-memory copy** of one real workspace (the real database was only read)       | One-off check on 2026-11-30: 4 Pages synced, 23 posts read, 23 daily readings stored, all 7 posts of reconnected Pages attached again, totals and history read back      | **Worked** (in the copy)     |
| A LIVE sync on a running server (Redis queue, worker, automatic sync, real database)                                                                                             | Not run: `ANALYTICS_MODE` is still `disabled` on every server. The queue path was run with demo data only (`analytics:verify`, 34/34 on 2026-11-30)                      | **Not verified**             |
| Feed-post likes and comments (`pages_read_user_content`), reach and Page insights (`read_insights`), Instagram                                                                   | Not run: the permissions are not granted on any real login                                                                                                               | **Not verified** (section 6) |

`analytics:verify` uses logical database 14 of the configured Redis (it must be empty and is
emptied at the end) and starts no publish worker. It checks: queued entries hold only the run
id; asking twice adds nothing; a worker in its own process finishes every run (success, a
retry after a temporary failure, a give-up after 3 attempts with a readable reason, PARTIAL);
every stored insight is marked `SIMULATED` and the Meta view stays empty; a request made while
no worker runs waits in Redis and a new worker process finishes it; the next sync reads only
the last few days; the recovery sweep re-queues a run whose Redis entry was lost and restarts
a run whose worker stopped mid-sync (both staged by writing to the temporary database); after
its Redis connections are closed the API reconnects and the worker runs a new sync including
a delayed retry; no token (plain or encrypted) or worker lock appears in any Redis key.

## Known limitations

- Reading from Meta is off by default. Only the numbers `pages_read_engagement` gives were
  read from real Pages; the rest is unverified (section 6).
- Only posts published through SocialHub are listed; posts made elsewhere are not imported.
- Growth starts with the first sync: there is no history for the days before it, and a day
  without a sync has no reading.
- Facebook posts have no platform "engagement" total, so their engagement and engagement rate
  stay unavailable. Shares are unavailable until a post's first share. Video insights beyond
  the view count (watch time, unique viewers of the video itself) are not read yet.
- Followers are only known for the day of a sync (Meta offers the current value), unless a
  Page's daily insights report them.
- A post whose Page was removed and never connected again stays out of analytics.
- Job visibility for members with selected accounts uses one indexed `distinct` per request;
  very large histories may need a stored account list on jobs.
- Deferred: demographics, external posts, caching, scheduled automatic syncs.
