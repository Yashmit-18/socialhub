# Publishing API (Phase 5)

How one prepared post is sent to many Facebook Pages and Instagram accounts, and the HTTP
API the web app uses for it.

> **Status (2026-11-23).** The engine is implemented and tested, and **verified against a
> real Redis server** (Memurai 4.1.2, Redis API 7.2.5) with the real BullMQ queue, real API
> and worker processes and MongoDB, in SIMULATED mode ([section 6](#6-redis)).
>
> **Real publishing (Phase 8, same day)** is implemented behind two deliberate switches
> ([section 7](#7-real-publishing)): the server must offer it (`PUBLISHING_MODE=live`) and an
> owner or admin must switch the workspace to live with their password. Simulation stays the
> default everywhere. The Facebook and Instagram adapters are tested against a simulated Meta
> only: **nothing has been sent to a real Facebook Page or Instagram account yet**, and the
> real-account checks in [section 7](#7-real-publishing) are still open.
>
> Added later the same day: draft and job visibility ([section 4](#4-permissions)),
> changing a scheduled time and a soonest-first list of scheduled jobs, the Scheduled tab
> and "Change time" on the Publishing screen, scheduling in "Publish a draft", and the
> composer's Publish button.

## 1. Concepts

| Thing       | What it is                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------- |
| Draft       | A saved `ContentPackage` (see [COMPOSER_API_CONTRACT.md](COMPOSER_API_CONTRACT.md))               |
| Publish job | One request to send one draft to N accounts. Holds a frozen copy of the draft's content           |
| Destination | One account of a job (one Facebook Page or one Instagram account), with its own state and history |
| Queue       | BullMQ on Redis. An entry holds one destination id and nothing else                               |
| Worker      | Takes entries from the queue and publishes one destination at a time                              |
| Adapter     | The code that talks to one platform: Facebook Page, Instagram, or the simulated adapter           |

MongoDB is the source of truth. Redis only delivers "process destination X now". If Redis
loses its data, nothing is lost: the recovery sweep queues waiting destinations again.

### Modes

Set with `PUBLISHING_MODE` in `apps/api/.env`.

| Mode        | Behaviour                                                                                                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `disabled`  | Default. Jobs cannot be created (`503 PUBLISHING_DISABLED`). No worker starts                                                                                                                         |
| `simulated` | Development only (refused when `NODE_ENV=production`). The whole engine runs; **nothing is sent to Meta**                                                                                             |
| `live`      | Real publishing is **available**. Each workspace still publishes in simulation until an owner or admin switches **that workspace** to live (with their password). See [section 7](#7-real-publishing) |

A simulated job is marked `simulated: true` everywhere, never gets an `externalPostId` or a
link, and is shown in the UI and the activity log as a simulation.

A job's mode is fixed when it is created: `LIVE` only when the server is `live` **and** the
workspace chose live (`effectivePublishingMode` in `packages/shared/src/publishing.js`),
otherwise `SIMULATED`. A simulated job can never reach Meta. A live job whose workspace or
server has since switched real publishing off is refused just before sending
(`LIVE_PUBLISHING_DISABLED`, nothing sent) and cannot be retried or rescheduled
(`409 MODE_CHANGED`); it is never quietly turned into a simulation.

### Destination states

```
SCHEDULED ─┐
QUEUED ────┼─► PROCESSING ─► PUBLISHED            (final)
RETRY_SCHEDULED ┘     │
      ▲               ├────► RETRY_SCHEDULED      (temporary failure, attempts left)
      └───────────────┘
                      └────► FAILED ──(person retries)──► QUEUED
SCHEDULED / QUEUED / RETRY_SCHEDULED ─► CANCELLED (final)
```

- Every move is one atomic database update that names the state it expects, so a move can
  happen only once. The legal moves are in `DESTINATION_TRANSITIONS`
  (`packages/shared/src/publishing.js`).
- A destination being processed cannot be cancelled.
- Only a person can move a `FAILED` destination back to `QUEUED`.

### Job status

Always derived from the destinations (`deriveJobStatus`), never set by hand.

| Status                | Meaning                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `SCHEDULED`           | Every destination still waiting is waiting for its scheduled time (others may be cancelled) |
| `QUEUED`              | Waiting for a worker; nothing has started                                                   |
| `PROCESSING`          | At least one destination has started, and at least one is not done                          |
| `PUBLISHED`           | Every destination was published                                                             |
| `PARTIALLY_PUBLISHED` | Some were published; the rest failed or were cancelled                                      |
| `FAILED`              | None was published and at least one failed                                                  |
| `CANCELLED`           | Every destination was cancelled                                                             |

`DRAFT` is the state of the content before a job exists (`ContentPackage.status`).

## 2. Guarantees

- **One destination failing never affects the others.** Each has its own record, attempts
  and error.
- **No duplicate jobs.** The client sends an `idempotencyKey` chosen once per "Publish"
  click. The same key returns the same job (`200`, `created: false`). A unique database
  index enforces it, also for requests that arrive at the same moment.
- **No duplicate destinations.** A unique partial index allows one _active_ destination per
  draft and account. A draft already published to an account is refused unless the request
  says `republish: true`.
- **No duplicate publishing.** A worker must claim a destination (waiting → `PROCESSING`,
  with a private lock token) before doing anything, and only the claimant can finish it.
  The same queue entry delivered twice, or two workers, publish once.
- **No blind repeats.** If the call that creates the post gets no answer, or a worker stops
  after handing the post over, the destination fails as `OUTCOME_UNKNOWN` / `INTERRUPTED` and
  is **not** retried automatically. A person must confirm the retry
  (`acknowledgeDuplicateRisk`). The hand-over is recorded (`sendingAt`) just before the
  platform is called: a worker that stopped _before_ it sent nothing, so that destination is
  queued again automatically. If the platform accepted the post but saving the result fails,
  saving is tried again; it is never published a second time.
- **Authorization is checked again at send time.** Just before sending, the worker checks
  that the member the send relies on (the job's creator, or whoever last retried or
  rescheduled it) is still a member, still has `content:publish` and may still use the
  account, and that the workspace still exists. Otherwise the destination fails as
  `AUTHOR_NOT_AUTHORIZED` (nothing sent, not retried automatically) and the activity log gets
  `publish_destination.blocked` with the reason. An admin's retry then relies on the admin.
- **Retries with exponential backoff** for temporary failures only: 30 s, 60 s, 120 s, …
  (`PUBLISHING_RETRY_BASE_SECONDS`, doubling, capped at 15 minutes, up to 20% jitter), at
  most `PUBLISHING_MAX_ATTEMPTS` attempts. A rate limit waits at least 10 minutes.
- **Tokens stay out of everything.** Queue entries hold a destination id only. The worker
  reads the account's encrypted token at the moment it publishes. Tokens are never stored
  on jobs or destinations, never logged, and never returned by the API.
- **Nothing is queued when Redis is down.** Creation answers `503 QUEUE_UNAVAILABLE` and
  writes nothing. There is no in-memory substitute for Redis.
- **No real post without an explicit confirmation in the request.** A job that would be real
  (the workspace's mode is LIVE) is only created when the request says
  `confirmRealPost: true`. Otherwise it answers `400 REAL_POST_CONFIRMATION_REQUIRED`,
  creates nothing and does not fall back to a simulation. The screens' checkbox is not the
  enforcement; this check is.

## 3. Endpoints

All under `/api/v1/workspaces/:workspaceId`, with the usual error shape
`{ error: { code, message, requestId, details? } }`.

| Method | Path                                                      | Permission        | Notes                                            |
| ------ | --------------------------------------------------------- | ----------------- | ------------------------------------------------ |
| GET    | `/publishing/status`                                      | `content:read`    | Mode, queue and worker health                    |
| GET    | `/publish-jobs/summary`                                   | `content:read`    | Job counts per status                            |
| GET    | `/publish-jobs/calendar?from=&to=`                        | `content:read`    | Month view: one entry per post and account       |
| GET    | `/publish-jobs?status=&order=&cursor=&limit=`             | `content:read`    | Newest first, or `order=scheduled`; `limit` ≤ 50 |
| GET    | `/publish-jobs/:jobId`                                    | `content:read`    | One job with its destinations                    |
| POST   | `/publish-jobs`                                           | `content:publish` | Create a job                                     |
| POST   | `/publish-jobs/:jobId/copy`                               | `content:create`  | "Post again": copies the post into a new draft   |
| PATCH  | `/publish-jobs/:jobId/schedule`                           | `content:publish` | Moves a scheduled job to another time            |
| POST   | `/publish-jobs/:jobId/cancel`                             | `content:publish` | Cancels every destination that is still waiting  |
| POST   | `/publish-jobs/:jobId/destinations/:destinationId/cancel` | `content:publish` | Cancels one waiting destination                  |
| POST   | `/publish-jobs/:jobId/destinations/:destinationId/retry`  | `content:publish` | Retries one failed destination                   |
| PATCH  | `/publish-jobs/:jobId/destinations/:destinationId/post`   | `content:publish` | Changes the text of a real Facebook post         |
| DELETE | `/publish-jobs/:jobId/destinations/:destinationId/post`   | `content:publish` | Deletes a real Facebook post from Facebook       |

**Calendar** (added 2026-12-02): `from` and `to` are instants (at most 45 days apart). Each
entry is one destination placed at `completedAt` (published, failed or cancelled), else its
`scheduledAt`, else when it was sent (`timeKind`: `done`, `scheduled`, `sent`), with the
account name, state, a 120-character caption preview, media count and, for real posts, the
link. Hidden jobs are left out exactly as in the list; at most 500 entries (`truncated`). The
Posts screen shows it under **Calendar**, in the workspace time zone.

**Post again** (added 2026-12-03): `POST /publish-jobs/:jobId/copy` makes a new composer
draft from a job the member can see: caption, per-platform captions, hashtags, first comment,
files, the source draft's keywords and the accounts it went to. Files deleted since, and
accounts that were removed or that the member cannot use, are left out and counted in
`omitted: { media, accounts }`. Answers `201 { contentPackage, omitted }`. Nothing is published.
The post details on the Posts screen offer it as **Post again**, which opens the copy in the
composer (`/compose?draft=<id>`).

**Posting schedule** (added 2026-12-03): the workspace's weekly posting times, saved with
`PATCH /workspaces/:workspaceId` as `postingSlots: [{ weekday, time }]` (`workspace:update`, so
owners and admins). `weekday` is 0 for Monday to 6 for Sunday, and `time` is `HH:mm` in the
workspace time zone. At most 56 slots are allowed. Duplicates are dropped and the slots are
stored in week order. Every member reads them with the workspace. When someone schedules a post,
the publish dialogs offer **Next free posting time**. It picks the first slot in the next 14 days
where none of the chosen accounts already has a post within 30 minutes. Failed and cancelled
posts don't count, and the check uses the calendar endpoint. A slot only fills in the date and
time: nothing is ever published because of one. Settings › Posting schedule edits them.

**Bulk upload** (added 2026-12-04, website only): **Bulk upload** on the Posts screen
schedules up to 50 text posts to Facebook Pages from one CSV file.

- **File format:** the columns are `date`, `time` and `caption`, in any order and any case;
  other columns are ignored.
  - Dates can be `2026-12-24`, or day first as `24/12/2026`.
  - Times can be `18:30` or `6:30 PM`, in the workspace time zone.
  - Semicolon-separated files and Excel's byte-order mark are accepted.
- **Checks first:** every row is checked and shown before anything is created. Rows with a
  problem are skipped and the reason is shown.
- **How each post is made:** each remaining row becomes a team draft (`POST /content-packages`)
  and is then scheduled (`POST /publish-jobs`), to the Pages ticked in the dialog.
- **Sending:** the posts are sent one after the other. Each has its own idempotency key and keeps
  its draft, so trying again after a refusal never creates a post twice.
- **Real workspaces:** a live workspace needs the same real-post confirmation as the composer.
- **Instagram:** Instagram is not offered, because it needs a photo or video.

**Moving a post on the calendar** (added 2026-12-04, website only): people with
`content:publish` can drag a scheduled post to another day in the Calendar view.

- **What moves:** the whole job moves (`PATCH /publish-jobs/:jobId/schedule`), keeping its time
  of day in the workspace time zone. All accounts of that post move together, as with
  **Change time**.
- **Where it can go:** only future days accept a drop, and the server checks the new time again.
- **Undo:** the confirmation offers **Undo**, which moves the post back to its old time.
- **Keyboard:** keyboard users use **Change time** in the post's details.

The public `GET /api/v1/health` only says whether the API and its database are up.
Server-wide queue counts and worker numbers are on `GET /api/v1/health/details`, which answers
only with `Authorization: Bearer <HEALTH_DETAILS_TOKEN>` (set in `apps/api/.env`; without it
the route does not exist). Its `commit` is the first 7 characters of the deployed git commit,
taken from the host (`RENDER_GIT_COMMIT` on Render, `VERCEL_GIT_COMMIT_SHA` on Vercel), or
`null` when the host gives none (for example on a PC).

### Create a job

```http
POST /api/v1/workspaces/:workspaceId/publish-jobs
```

```json
{
  "contentPackageId": "6b01…",
  "socialAccountIds": ["6b01…", "6b01…"],
  "idempotencyKey": "b0d7c1f4a9e24c0d9a3f5e6b7c8d9e0f",
  "scheduledAt": "2026-12-01T09:00:00+05:30",
  "republish": false,
  "confirmRealPost": true
}
```

| Field              | Required        | Notes                                                                                |
| ------------------ | --------------- | ------------------------------------------------------------------------------------ |
| `contentPackageId` | yes             | A draft of this workspace                                                            |
| `socialAccountIds` | no              | 1–100 accounts. Defaults to the accounts saved on the draft                          |
| `idempotencyKey`   | yes             | 16–100 characters `A–Z a–z 0–9 _ -`. One key per publish action                      |
| `scheduledAt`      | no              | A future date-time, at most 90 days ahead. Omit to publish now                       |
| `republish`        | no              | `true` to send again to an account that already received this draft                  |
| `confirmRealPost`  | for a real post | `true` (a boolean) = the person confirmed a REAL public post. Ignored when simulated |

Answers:

| Status | Code                              | When                                                                                                                      |
| ------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 201    |                                   | Created: `{ publishJob, created: true }`                                                                                  |
| 200    |                                   | Same `idempotencyKey` as an existing job: `{ publishJob, created: false }` (a real job only with `confirmRealPost: true`) |
| 400    | `REAL_POST_CONFIRMATION_REQUIRED` | The job would be real and `confirmRealPost` is not `true`. Nothing was created, nothing simulated instead                 |
| 403    | `FORBIDDEN`                       | The member's role cannot publish                                                                                          |
| 404    | `NOT_FOUND`                       | The draft does not exist in this workspace                                                                                |
| 409    | `CONFLICT`                        | `details.reason`: `IN_PROGRESS`, `ALREADY_PUBLISHED` (with `details.accounts`), `IDEMPOTENCY_KEY_REUSED`                  |
| 422    | `VALIDATION_ERROR`                | `details.fields.socialAccountIds`, `.content` or `.scheduledAt`                                                           |
| 503    | `PUBLISHING_DISABLED`             | `PUBLISHING_MODE` is `disabled`                                                                                           |
| 503    | `QUEUE_UNAVAILABLE`               | Redis is not configured or not reachable. Nothing was written                                                             |

Checks at creation: account access, account readiness (active login, ready to publish),
verified media, platform rules (Instagram needs media, at most 10 files, caption ≤ 2,200
characters, at most 30 hashtags; Facebook needs text or media, and one video or images but
not both).

### Job and destination

```json
{
  "id": "6b01…",
  "status": "PARTIALLY_PUBLISHED",
  "mode": "SIMULATED",
  "simulated": true,
  "contentPackageId": "6b01…",
  "content": { "captionPreview": "Hello", "mediaCount": 1, "hasVideo": false },
  "counts": {
    "SCHEDULED": 0,
    "QUEUED": 0,
    "PROCESSING": 0,
    "RETRY_SCHEDULED": 0,
    "PUBLISHED": 1,
    "FAILED": 1,
    "CANCELLED": 0
  },
  "destinationCount": 2,
  "hiddenDestinationCount": 0,
  "scheduledAt": null,
  "createdBy": { "id": "6b01…", "name": "Olivia Owner" },
  "createdAt": "2026-11-21T10:15:22.848Z",
  "startedAt": "2026-11-21T10:15:22.875Z",
  "completedAt": "2026-11-21T10:15:22.941Z",
  "canCancel": false,
  "destinations": [
    {
      "id": "6b01…",
      "socialAccountId": "6b01…",
      "platform": "FACEBOOK_PAGE",
      "accountName": "Page 1",
      "accountUsername": null,
      "state": "FAILED",
      "simulated": true,
      "attemptCount": 1,
      "maxAttempts": 4,
      "scheduledAt": null,
      "nextAttemptAt": null,
      "queuedAt": "…",
      "processingAt": "…",
      "completedAt": "…",
      "externalPostId": null,
      "externalUrl": null,
      "error": {
        "code": "PLATFORM_REJECTED",
        "message": "Not accepted.",
        "retryable": false,
        "uncertain": false,
        "at": "…"
      },
      "warnings": [],
      "attempts": [
        {
          "number": 1,
          "startedAt": "…",
          "finishedAt": "…",
          "outcome": "FAILED",
          "errorCode": "PLATFORM_REJECTED",
          "errorMessage": "Not accepted."
        }
      ],
      "canRetry": true,
      "canCancel": false
    }
  ]
}
```

- `externalPostId` and `externalUrl` are always `null` for simulated jobs.
- `error.message` is written for people and is safe to show. Provider text is stripped of
  anything that looks like a credential and cut to 240 characters.
- `error.uncertain` is `true` for `OUTCOME_UNKNOWN` and `INTERRUPTED`: the post may exist.
  It is `false` for a destination stopped before sending (`INTERNAL_ERROR`, "stopped before
  anything was sent") and for `AUTHOR_NOT_AUTHORIZED`.
- `warnings`: `FIRST_COMMENT_NOT_SENT`, `HASHTAGS_NOT_SENT` (see limitations).
- A job is only returned to readers who may use every account it targets (section 4), so
  `destinations` lists all of them and `hiddenDestinationCount` is `0`. The field stays for
  compatibility.
- `canCancel` and `canReschedule` say what the reader may do now (`content:publish`, and for
  `canReschedule` at least one destination still in `SCHEDULED`).

Error codes of a destination (`PUBLISH_ERROR_CODES`): `ACCOUNT_REMOVED`,
`ACCOUNT_NEEDS_RECONNECT`, `ACCOUNT_NOT_READY`, `CONTENT_NOT_PUBLISHABLE`,
`MEDIA_UNAVAILABLE`, `MEDIA_NOT_PUBLIC`, `LIVE_PUBLISHING_DISABLED`, `PERMISSION_DENIED`,
`RATE_LIMITED`, `PLATFORM_UNAVAILABLE`, `PLATFORM_REJECTED`, `OUTCOME_UNKNOWN`,
`INTERRUPTED`, `AUTHOR_NOT_AUTHORIZED`, `INTERNAL_ERROR`.

### Edit or delete a published Facebook post

```http
PATCH  /api/v1/workspaces/:workspaceId/publish-jobs/:jobId/destinations/:destinationId/post
       { "message": "New text", "confirmRealPost": true }
DELETE /api/v1/workspaces/:workspaceId/publish-jobs/:jobId/destinations/:destinationId/post
       { "confirmRealPost": true }
```

For a **real** (LIVE) destination on a **Facebook Page** that is `PUBLISHED`, has Meta's post
id and was not deleted. Meta calls, with the Page token (`pages_manage_posts`):
`POST /{post-id}` with `message`, and `DELETE /{post-id}`. Answer: `{ publishJob }`.

- Needs `confirmRealPost: true` (`400 REAL_POST_CONFIRMATION_REQUIRED`, nothing sent), real
  publishing still on for the workspace (`409` `MODE_CHANGED`), an account the member may use
  whose login works (`409` `ACCOUNT_NEEDS_RECONNECT`, `ACCOUNT_REMOVED`).
- `409` reasons: `NOT_REAL` (simulated), `NOT_FACEBOOK`, `NOT_PUBLISHED`, `POST_DELETED`,
  `EDIT_NOT_SUPPORTED` (a video's text), `IN_PROGRESS` (another change to the post is being
  sent; one at a time per post).
- Recorded only when Meta answered `success: true`: the destination gets `postEditedAt` (and
  the new text as `postText`) or `postDeletedAt`, and the activity log
  `publish_destination.post_edited` / `post_deleted`. Any other answer, or none, is
  `502` with Meta's mapped code (`OUTCOME_UNKNOWN`, `details.uncertain: true`,
  `ACCOUNT_NEEDS_RECONNECT`, `PERMISSION_DENIED`, …) and nothing is recorded or sent again by
  itself: the person checks the Page.
- The job view gives each destination `canEditPost`, `canDeletePost`, `postText`,
  `postEditedAt` and `postDeletedAt`. Tested against a simulated Meta only.

### Cancel and retry

- **Cancel job** cancels every destination in `SCHEDULED`, `QUEUED` or `RETRY_SCHEDULED`.
  It needs access to every account of the job (the job is otherwise `404` for the member).
  `409` with `details.reason: "NOT_CANCELLABLE"` when nothing is left to cancel.
- **Cancel destination** does the same for one destination.
- **Retry destination** needs state `FAILED` (`409 NOT_FAILED` otherwise) and gives the
  destination a fresh set of automatic attempts. Body: `{ "acknowledgeDuplicateRisk": true }`
  is required after an uncertain failure (`409` with `details.reason: "DUPLICATE_RISK"`
  without it). `409 ACCOUNT_REMOVED` if the account is gone; `503` if the queue is down.

All three answer `{ publishJob }`.

### Scheduled jobs

```http
GET   /api/v1/workspaces/:workspaceId/publish-jobs?status=SCHEDULED&order=scheduled&limit=20
PATCH /api/v1/workspaces/:workspaceId/publish-jobs/:jobId/schedule
```

```json
{ "scheduledAt": "2026-11-25T09:30:00+05:30" }
```

- `order=scheduled` lists only jobs that have a scheduled time, soonest first. Its
  `nextCursor` is an opaque string valid only with the same order; a malformed cursor is
  `422`.
- **Change time** moves every destination still in `SCHEDULED` to the new instant. Others
  (being sent, sent, failed, cancelled) are untouched. The rules for the time are those of
  creation: in the future and at most 90 days ahead (`422` otherwise).
- `409 NOT_RESCHEDULABLE` when no destination is waiting for its time any more (it started,
  finished or was cancelled meanwhile). `409 MODE_CHANGED` when the server's publishing mode
  is no longer the job's. `503` when the queue is down: nothing changes.
- Each destination moves in one atomic update guarded by its state, so a destination a
  worker has just claimed stays as it is. The old queue entry is removed (best effort) and a
  new delayed entry is added; an old entry that still arrives finds the destination not due
  and does nothing, so the post can neither go out at the old time nor twice.
- Answers `{ publishJob }`. Activity entry: `publish_job.rescheduled` (counts and times only).
- A scheduled job publishes the content as it was when the job was created.

### Status

```json
{
  "mode": "SIMULATED",
  "workspaceMode": "SIMULATED",
  "liveAvailable": false,
  "canPublish": false,
  "reason": "QUEUE_UNAVAILABLE",
  "message": "The publishing queue has not been set up on this server yet (REDIS_URL is not set).",
  "queue": { "status": "NOT_CONFIGURED" },
  "worker": { "status": "UNKNOWN" },
  "storage": { "publicUrls": false }
}
```

Members see only what the screen needs. Server-wide queue counts, the number of workers and
the storage driver would reveal other workspaces' activity and the setup, so they are only on
`/api/v1/health/details` (operator token). A workspace's own figures are on
`GET /publish-jobs/summary`, limited to the jobs the reader may see.

- `mode`: the mode this workspace's new posts get (`DISABLED`, `SIMULATED` or `LIVE`).
  `workspaceMode` is the workspace's own choice; `liveAvailable` says whether the server
  offers real publishing at all.
- `queue.status`: `NOT_CONFIGURED`, `CONNECTING`, `READY`, `UNAVAILABLE`.
- `worker.status`: `RUNNING` (at least one worker is connected to the queue, in any
  process), `NOT_RUNNING`, or `UNKNOWN` while the queue cannot be asked.

### Publishing mode of the workspace

`PUT /workspaces/:workspaceId/publishing/mode`, owners and admins (`workspace:update`).

```json
{ "mode": "LIVE", "password": "…", "acknowledgeRealPublishing": true }
```

- Switching to `LIVE` needs the person's password and `acknowledgeRealPublishing: true`
  (`422` otherwise), the server in `live` mode (`409 LIVE_NOT_AVAILABLE`) and a configured
  Meta app (`409 META_NOT_CONFIGURED`).
- `{ "mode": "SIMULATED" }` always works and needs no password.
- Answers with the new status (above). Every change is recorded in the activity log
  (`publishing.mode_changed`, from/to) and stored on the workspace
  (`publishingMode`, `publishingModeChangedAt`, `publishingModeChangedBy`).
- The web app shows it as **Settings › Publishing mode**.

## 4. Permissions

- Reading needs `content:read`; creating, rescheduling, cancelling and retrying need
  `content:publish`. Viewers cannot publish.
- **Visibility.** Owners, admins and members with access to all accounts see every job.
  Members with selected accounts see a job only if they may use every account it targets
  **and** every account its draft targeted when the job was made (`draftTargetAccounts`; a
  job shows the draft's caption and files). Other jobs are left out of lists, the summary
  counts and Analytics, and answer `404` to read, cancel, reschedule or retry, the same as an
  unknown id. Jobs made before `draftTargetAccounts` existed use their draft's current
  accounts. (Before 2026-11-21 hidden jobs were shown with the forbidden accounts left out,
  and until 2026-11-23 a job sent to fewer accounts than its draft could show a hidden
  draft's caption.) One rule, `contentPackages/contentAccess.js`, serves every one of these.
- **Drafts.** A job can only be created from a draft the member can see (the draft
  visibility rule in [ARCHITECTURE.md](ARCHITECTURE.md)); otherwise `404 Draft not found`,
  whichever `socialAccountIds` the request names.
- Every account is checked with `accessibleAccountFilter`, the same rule the account screens
  use. Unknown ids, accounts of another workspace and accounts not assigned to the member
  all get the same `422`, so ids cannot be probed.
- Jobs of another workspace answer `404`.
- Error messages name accounts only by the names the member may already see, never by id.

## 5. Worker, health and recovery

- By default the API process runs the worker (`PUBLISHING_WORKER_INLINE=true`). To run it
  separately, set that to `false` and start `npm run worker -w @socialhub/api`.
- `PUBLISHING_CONCURRENCY` destinations are processed at once (default 5).
- **Recovery sweep**, at worker start and every minute:
  - a destination left `PROCESSING` for more than 15 minutes: if it was never handed to the
    platform it is queued again (or fails plainly once its attempts are used up); if it was,
    it is marked `INTERRUPTED` and only a person retries it;
  - a waiting destination that is more than 2 minutes overdue gets a new queue entry
    (Redis was down when it was created, or Redis lost its data);
  - a job whose stored status lags behind its destinations (a status update failed) is
    recalculated.
- On shutdown the HTTP server and the workers stop taking work at once; each worker waits up
  to 90 seconds (`WORKER_DRAIN_MS`) for the posts it is publishing, then the process exits
  (forced 10 seconds later). Give the process that long before a process manager kills it; a
  post cut off anyway is marked `INTERRUPTED`, never sent twice. On Windows, where there is no
  `SIGTERM`, a process manager sends the IPC message `shutdown` instead (`server.js` and
  `scripts/publish-worker.js` both handle it).
- Timings: `PUBLISHING_CLAIM_SECONDS` (900), `PUBLISHING_REQUEUE_SECONDS` (120) and
  `PUBLISHING_RECOVERY_INTERVAL_SECONDS` (60), in `apps/api/.env`.
- Files of a post that is scheduled or on its way cannot be deleted and are skipped by
  `media:cleanup`, even after the draft is deleted.

Activity log entries: `publish_job.created`, `publish_job.rescheduled`,
`publish_job.cancelled`, `publish_job.finished`, `publish_destination.retried`,
`publish_destination.cancelled`, `publish_destination.blocked` (with `reason`:
`NOT_A_MEMBER`, `NO_PUBLISH_PERMISSION`, `NO_ACCOUNT_ACCESS` or `AUTHOR_SUSPENDED`; the last
one means a platform admin suspended the author's SocialHub account: the post is refused at
send time with `AUTHOR_NOT_AUTHORIZED` and nothing is sent, see `docs/ADMIN_PANEL.md`).

## 6. Redis

- Docker: `docker compose up -d redis` (the repository's `docker-compose.yml`).
- Windows without Docker: **Memurai Developer** (Redis API 7.0), see README, "Installing
  Redis", for the exact steps.
- Then set `REDIS_URL=redis://127.0.0.1:6379` in `apps/api/.env` and run, in this order:
  1. `npm run queue:verify -w @socialhub/api`: uses a temporary queue name, touches no
     MongoDB data and publishes nothing. Checks connection, version, insertion and
     retrieval, the payload, a worker, completion, a crashing job (failed, not repeated),
     a retry as a new entry, reconnecting after `CLIENT KILL`, graceful close; removes its
     own keys.
  2. `npm run publishing:verify -w @socialhub/api`: starts a real API process and a real
     worker process on Redis database 15 (which must be empty; it is flushed at the end)
     and a temporary in-memory MongoDB (never Atlas), then publishes in SIMULATED mode
     through the real queue. `--hold N` and `--info <file>` keep it running for manual
     checks.
- The scripts close only their own Redis connections to test reconnection: `queue:verify`
  those named with its process id and its temporary queue's worker; `publishing:verify` only
  database 15. A running API or worker on the same server is not disconnected (checked with a
  bystander client). Still, run one script at a time.

### Verification against a real Redis (2026-11-23)

Redis was Memurai Developer 4.1.2 (Redis API 7.2.5), run unpacked from its installer as an
ordinary process on `127.0.0.1:6379` with append-only persistence, because the Windows
installer had failed (error 1603: its setup step could not create a temporary folder). The
Developer edition is for development and testing only and stops itself after 10 days.

| Check (2026-11-23)                                     | Redis                      | Meta                        | Result                                                               |
| ------------------------------------------------------ | -------------------------- | --------------------------- | -------------------------------------------------------------------- |
| `npm run queue:verify`                                 | **real** (Memurai 4.1.2)   | none                        | 22/22                                                                |
| `npm run publishing:verify` (API and worker processes) | **real**, database 15      | simulated adapter           | 47/47, 1 skipped (Windows service restart)                           |
| Redis server restart while the API runs                | **real** (SHUTDOWN, start) | simulated adapter           | 9/9                                                                  |
| Worker across a Redis server restart                   | **real**                   | none                        | 9/9                                                                  |
| Bystander client during both scripts                   | **real**                   | none                        | never disconnected (519 pings, 0 failed)                             |
| Publishing screen, composer Publish, "Change time"     | **real** (via the API)     | simulated adapter           | viewed in headless Chrome at 360, 768, 1024, 1440 px, light and dark |
| Automated tests (shared, API, web)                     | test-only stand-in         | simulated Meta / mocked API | see Testing                                                          |

What the real runs covered: one job to several accounts, each processed on its own; a partial
failure (`PARTIALLY_PUBLISHED`, not `FAILED`); temporary failures retried through Redis with
growing waits (2.4 s, then 4.9 s) and a stop after 3 attempts; a manual retry, and a second
click refused; the same request sent 5 times at once creating one job; a post refused for an
account it is already on its way to; one destination with 6 queue entries published once;
cancellation removing the delayed entries; an uncertain outcome not retried without
confirmation; a worker that finishes its current destination on a clean stop; jobs created
while the worker was off processed after it restarts; a killed worker's destination marked
`INTERRUPTED`, never published twice; the recovery sweep re-queuing waiting destinations
after Redis lost its data; API and worker reconnecting after their connections were cut and
after a full Redis server restart (with a scheduled entry kept); `503 QUEUE_UNAVAILABLE` and
nothing written while Redis was down; no Meta token, encrypted token or Graph API request in
Redis, API answers or logs; no post id on any simulated destination.

Problems the real runs found, all fixed and re-run:

1. **The queue could break for good** (`Stream isn't writeable and enableOfflineQueue options
is false`). The Queue was created with `skipWaitingForReady`, so BullMQ sent its version
   check before the socket was open; it failed and BullMQ kept that failure. The API would
   have stayed unable to publish whenever Redis was not connected at the moment the queue was
   created. `publishQueue.js` now lets BullMQ wait (`test/publishQueue.test.js` guards it).
2. **The reconnection checks cut every client of the server** (`CLIENT KILL TYPE normal`),
   including a running API. They now close only their own connections.
3. **The token check flagged SocialHub's own sign-in token** (a field named `accessToken` in
   the sign-up answer). It now reports each pattern; the Meta token and encrypted tokens were
   absent everywhere.
4. **The check's test accounts lacked the permissions a real sync records**, so the composer
   (which reads permissions) blocked them while the API (which reads the stored
   `publishingStatus`) accepted them. The test data now matches a synced account. For real
   accounts both come from the same sync and agree.

BullMQ needs Redis 5 or newer and recommends 6.2 or newer.

## 7. Real publishing

### Switching it on (two deliberate steps)

1. **Server operator:** set `PUBLISHING_MODE=live` in `apps/api/.env` and restart the API.
   This only makes real publishing _available_; every workspace keeps publishing in simulation.
2. **Workspace owner or admin:** **Settings › Publishing mode › Switch on real publishing**,
   tick the acknowledgement and enter their password (`PUT /publishing/mode`).

Then every real post needs one more confirmation, for that post: the composer's **Publish**
dialog and **Publishing › Publish a draft** show the accounts, the files and the exact caption,
and the person ticks **This creates a REAL public post** before the button works. The request
then carries `confirmRealPost: true`, and the API refuses a real job without it
(`400 REAL_POST_CONFIRMATION_REQUIRED`), so the checkbox cannot be skipped by calling the API.
Retrying a failed destination and moving a scheduled real post to another time act on a job
that was confirmed when it was created, and need no new confirmation (a retry after an
uncertain outcome still needs `acknowledgeDuplicateRisk`).

Switching back (**Switch back to simulation**, or `PUBLISHING_MODE=simulated` on the server)
takes effect immediately: new posts are simulated, and live posts still waiting are refused
at send time with nothing sent.

Also needed: `META_APP_ID` / `META_APP_SECRET` (and the Instagram pair for Instagram Login),
connected accounts whose publishing readiness is **Ready** (permissions granted and, for Pages,
a Page role with the `CREATE_CONTENT` task), and media storage Meta can download from:

- `STORAGE_DRIVER=s3` with a public HTTPS `STORAGE_PUBLIC_BASE_URL`, or
- `STORAGE_DRIVER=local` when `API_PUBLIC_URL` is a public HTTPS address (for example a
  Cloudflare tunnel). Meta then gets a link signed for each file,
  `{API_PUBLIC_URL}/api/v1/storage/objects/…?expires=…&signature=…`, valid for 2 hours (a new
  one on every attempt); files cannot be downloaded without such a link. `isPublicHttpsUrl`
  (`apps/api/src/storage/localStorage.js`) treats
  `localhost`, private networks and plain `http` as not public. It cannot prove the address is
  reachable; if Meta cannot download a file, the post fails with Meta's message.

### What is checked before anything is sent

At job creation (`422` with the reasons) and again by the worker just before sending:

| Check                   | Rule                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Both switches           | Server `live` and workspace `LIVE`; otherwise refused, never simulated instead                                                                         |
| Author still allowed    | Still a member, still has `content:publish`, may still use the account (section 2)                                                                     |
| Account                 | Connection and account `ACTIVE`, publishing readiness `READY`; an expired Instagram Login token needs a reconnect                                      |
| Meta app                | Configured for the account's login type                                                                                                                |
| Text                    | `publishIssues`: Instagram needs media, ≤ 2,200 characters, ≤ 30 hashtags, ≤ 20 @mentions, ≤ 10 files                                                  |
| Files (`mediaIssues`)   | Facebook photos JPEG/PNG/GIF/BMP/TIFF ≤ 10 MB; Instagram images JPEG only, ≤ 8 MB, aspect 4:5 to 1.91:1; videos MP4/MOV; reels 3 s to 15 min, ≤ 300 MB |
| Files reachable         | Public HTTPS URL on the active storage driver                                                                                                          |
| Instagram 24-hour limit | `GET /{ig-id}/content_publishing_limit` before a container is made; used up → `RATE_LIMITED`, checked again in an hour                                 |

Limits come from Meta's documentation read on 2026-11-23 (Pages API photos and videos
references; Instagram Content Publishing, `ig-user/media`, `ig-container`,
`content_publishing_limit`). Codecs, bitrates and frame rates are not checked here; Meta
reports them as a rejection with its own message.

### Graph API calls

| Post                     | Calls                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facebook, text           | `POST /{page-id}/feed` (`message`) → `id`                                                                                                                                                                                                                                                                                              |
| Facebook, one image      | `POST /{page-id}/photos` (`url`, `caption`, `alt_text_custom`) → `post_id`                                                                                                                                                                                                                                                             |
| Facebook, several images | `POST /{page-id}/photos` (`url`, `published=false`) per image, then `POST /{page-id}/feed` (`attached_media[n]`) → `id`                                                                                                                                                                                                                |
| Facebook, video          | `POST /{page-id}/videos` (`file_url`, `description`) → video `id`, then `GET /{video-id}?fields=status,permalink_url` until processed                                                                                                                                                                                                  |
| Facebook, Reel           | `POST /{page-id}/video_reels` (`upload_phase=start`) → `video_id`, `POST rupload.facebook.com/video-upload/{version}/{video-id}` (headers `Authorization: OAuth {token}`, `file_url`), `POST /{page-id}/video_reels` (`upload_phase=finish`, `video_id`, `video_state=PUBLISHED`, `description`), then the status check as for a video |
| Facebook, photo story    | `POST /{page-id}/photos` (`url`, `published=false`) → `id`, then `POST /{page-id}/photo_stories` (`photo_id`) → `post_id`                                                                                                                                                                                                              |
| Facebook, video story    | `POST /{page-id}/video_stories` (`upload_phase=start`) → `video_id`, the same rupload call as a Reel, `POST /{page-id}/video_stories` (`upload_phase=finish`, `video_id`) → `success`, `post_id`, then the status check as for a video                                                                                                 |
| Instagram, image         | limit check, `POST /{ig-id}/media` (`image_url`, `caption`), wait for `status_code=FINISHED`, `POST /{ig-id}/media_publish` → `id`                                                                                                                                                                                                     |
| Instagram, video         | as above with `video_url`, `media_type=REELS`, `share_to_feed=true` (a reel that also shows in the feed)                                                                                                                                                                                                                               |
| Instagram, carousel      | one container per file (`is_carousel_item`, videos `media_type=VIDEO`), a `CAROUSEL` container with the caption, then `media_publish`                                                                                                                                                                                                  |
| Instagram, story         | as an image or video with `media_type=STORIES` and no caption or alt text, then `media_publish`                                                                                                                                                                                                                                        |

Every call uses the account's own token (Page token for Pages and for Instagram accounts
reached through a Page; the Instagram token for Instagram Login), read from the encrypted
store by the worker at the moment of sending, with `appsecret_proof` on graph.facebook.com.

### When a post counts as published

Only when Meta returned the post or media id. An answer without an id is
`OUTCOME_UNKNOWN`. A Facebook video is reported only after Facebook says it finished
processing and publishing (`status.video_status=ready`, publishing phase `complete`); while
it processes, the video id is saved and the next attempt checks the **same** video again
instead of uploading another one. A video that fails processing is `PLATFORM_REJECTED`
(nothing published). If the status cannot be read, the outcome is unknown. Instagram reports
parts it could not apply (`config_issue`, for example `CAPTION_NOT_ATTACHED`) as warnings on
the published post.

### Errors, retries and duplicates

- **Never sent twice automatically.** The call that creates the post is "committing". If it
  gets no answer, an unreadable answer, a server error without Meta's `is_transient` marker,
  or Meta's "unknown error" (code 1), the post may exist: `OUTCOME_UNKNOWN`, no automatic
  retry, and a person must confirm the retry (`acknowledgeDuplicateRisk`). Only explicit
  refusals (`is_transient`, code 2, rate limits, validation errors) are retried automatically.
- **Resume, don't repeat.** The Instagram container id and the Facebook video id are saved
  before publishing; retries continue from them. An Instagram container already `PUBLISHED`
  is never published again.
- **Rate limits** (codes 4, 17, 32, 341, 368, 613, Business Use Case 80000–80014, and
  Instagram's publishing limit, subcode 2207042) wait at least 10 minutes, or as long as
  Meta's `estimated_time_to_regain_access` usage header says, or an hour for the publishing
  limit.
- **Expired or revoked tokens** fail as `ACCOUNT_NEEDS_RECONNECT`; missing permissions as
  `PERMISSION_DENIED`. Neither is retried automatically.
- **Tokens and the app secret** never leave the worker: not in queue entries, jobs,
  destinations, API answers, error messages (provider text is sanitised) or logs.

### Verified, and still open

Verified with automated tests against a **simulated** Meta (`apps/api/test/publishing.live.test.js`,
`publishing.mode.test.js`): every call above, the switches, the checks, error mapping,
resuming, and that a simulated job never calls Meta.

Still to do with **real** accounts, with the owner's approval for each test post:

1. One text post, one photo and one video to a test Page; confirm the ids and links.
2. One image and one reel to a test Instagram professional account.
3. Whether Meta accepts `alt_text` on Instagram image containers (not in the pages read).
4. Whether `GET /{video-id}?fields=status` reports processing as described: Meta's current
   Video reference does not list the field. If it does not, Facebook videos end as
   `OUTCOME_UNKNOWN` ("check the Page") instead of `PUBLISHED`, never as a duplicate.
5. That Meta can download files through the Cloudflare quick tunnel.
6. **Meta approval:** in Development mode only people with a role on the Meta app can
   publish. Publishing for anyone else needs App Review for `pages_manage_posts`,
   `pages_read_engagement`, `pages_show_list`, `instagram_basic` and
   `instagram_content_publish` (or `instagram_business_*` for Instagram Login), Business
   Verification, and the app switched to Live mode.

### Audience location (Facebook Pages)

A draft may carry `audience` = `{ mode, countries, regions, cities }` (null = everyone). It is
copied into the job and added to the request that creates the Facebook post (`/feed`,
`/photos`, `/videos`; never the unpublished photo uploads of an album):

- `PREFER` → `feed_targeting={"geo_locations":{...}}`: people in those places are more likely
  to see the post; others may still see it. Reach is not guaranteed.
- `ONLY` → `targeting={"geo_locations":{...}}`: only people in those places can see it.

Countries are ISO codes. Regions and cities are the keys returned by
`GET /workspaces/:id/meta/locations?q=&type=city|region` (`content:create`), which calls
Meta's `GET /search?type=adgeolocation` with the token of a connected Facebook Page the person
may use. Answers `503 LOCATION_SEARCH_UNAVAILABLE` without the Meta app or such a Page, and
`502 LOCATION_SEARCH_FAILED` when Meta refuses. Instagram destinations ignore the audience and
get the warning `AUDIENCE_NOT_SENT`.

**Not verified against the real Graph API yet:** tested with a simulated Meta only. Meta does
not document which permission the location search needs; if it refuses a Page token, countries
still work (they need no search).

### Facebook Reels (added 2026-12-12)

A draft may carry `facebookReel: true` ("Post as a Reel" in the composer). It is copied into the
job (`content.facebookReel` in job answers) and changes only Facebook Page destinations:

- **What can be a Reel.** Exactly one video and nothing else (`422` otherwise: "A Facebook Reel
  needs one video and nothing else."). For real publishing the video must also be 9:16 (2 %
  leeway), at least 540×960 and 3 to 90 seconds (`FACEBOOK_REEL_RULES` in
  `packages/shared`, from Meta's Reels Publishing API guide). Checked when the job is created and
  again before sending. The composer sends `true` only while every file is a video, and several
  videos become one Reel each (one post per video).
- **How it is sent.** Starting the upload and handing over the file publish nothing, so a
  failure there is retried or fails safely; `finish` publishes, so from there the usual
  "never sent twice automatically" rule applies. Once `finish` succeeds the video id is saved
  (`providerState = { videoId, reel: true }`) and the Reel is reported published only when
  Facebook says it is processed, exactly like a video.
- **No audience location.** Meta does not document one for Reels, so none is sent and the
  destination gets the warning `REEL_AUDIENCE_NOT_SENT`.
- **Instagram** is unchanged: a single video is already published there as a reel.

**Not verified against the real Graph API yet:** tested with a simulated Meta only
(`apps/api/test/publishing.facebookReel.test.js`). Publishing one real Reel to a test Page, with
the owner's approval, is still to do; Meta may also require extra permissions or App Review for
Reels.

### Facebook and Instagram stories (added 2026-12-12)

A draft may carry `story: true` ("Post as a story" in the composer). It is copied into the job
(`content.story` in job answers) and every destination of the job (Facebook Pages and Instagram
accounts) gets the one file as a story, shown for 24 hours:

- **What can be a story.** Exactly one photo or one video (`422` otherwise: "A story needs one
  photo or one video."), and not a Reel at the same time ("A post can be a Reel or a story, not
  both."). For real publishing the file must also meet `STORY_RULES` in `packages/shared`, from
  Meta's Page Stories and Instagram content publishing guides: Facebook takes JPEG, PNG, GIF, BMP
  or TIFF photos up to 10 MB and MP4 or MOV videos that are 9:16 (2 % leeway), at least 540×960
  and 3 to 60 seconds; Instagram takes JPEG photos up to 8 MB and MP4 or MOV videos up to 100 MB
  and 3 to 60 seconds. Checked when the job is created and again before sending.
- **Only the picture or video is sent.** Meta documents no caption, link, alt text or audience
  for stories. A caption, hashtags or first comment get the warning `STORY_TEXT_NOT_SENT`, alt
  text `ALT_TEXT_NOT_SENT` and an audience location `STORY_AUDIENCE_NOT_SENT`.
- **How it is sent.** Uploading the unpublished photo, starting a video upload and handing over
  the file publish nothing, so a failure there is retried or fails safely. `photo_stories` and
  `finish` publish, so from there the usual "never sent twice automatically" rule applies: an
  unclear answer, or one without `post_id` (photo) or `success` (video), is `OUTCOME_UNKNOWN`.
  Once a video story's `finish` succeeds, `providerState = { videoId, story: true, postId }` is
  saved and the story is reported published only when Facebook says the video is processed.
- **What is recorded.** The story's post id (for a video story without one, the video id). No
  link is recorded: Meta documents none for stories.
- **What a story cannot do.** It cannot be changed or deleted from SocialHub (`409`, reason
  `STORY`: it disappears by itself), shared in groups (`409`, reason `STORY`), or read for
  post insights (the analytics sync skips it).
- **"Also share it as a story."** For a post with one photo or one video, the publish dialog can
  also make a story. It saves a copy of the draft with `story: true` and creates a second job
  for it, with its own idempotency key, right after the post's job. The two are independent: the
  post and its story each have their own status, retries and notifications.

**Not verified against the real Graph API yet:** tested with a simulated Meta only
(`apps/api/test/publishing.story.test.js`). Publishing one real story to the Page and to
Instagram, with the owner's approval, is still to do. Meta's guides disagree on the longest
Facebook video story (60 or 90 seconds); SocialHub uses 60.

### Late posts (added 2026-12-10)

A scheduled post that would go out more than `Workspace.latePostLimitMinutes` after its planned
time is not sent. It fails with `TOO_LATE` (not retryable): the worker checks this just before
`prepare`. This happens when the server was asleep or the queue was down at its time.

- **Limits:** owners and admins choose 30, 60, 120 (the default), 360 or 1440 minutes, or `null`
  for "always post it" (`PATCH /workspaces/:id`). The setting is on the Posting schedule page.
- **Planned time:** the later of `scheduledAt` and `queuedAt`. A person's **Retry** sets
  `queuedAt` to now, so a retried post goes out at once. Posts without a schedule are never
  late.
- **Telling the author:** the POST_FAILED notification carries the reason. For real posts, an
  email goes out too (the new `failures` email preference, on by default).

### Repeated posts (added 2026-12-10)

`POST /publish-jobs/similar` (`content:read`) takes `{ captions: [..up to 14], socialAccountIds? }`
and answers `{ results: [{ matches: [{ jobId, accountName, at, preview, similarity }] }] }`. A
match is a post from the last 30 days on those accounts (or every account the member may use)
whose words are the same, or almost the same (`captionSimilarity` >= 0.7 in
`packages/shared/src/similarity.js`). Failed and cancelled sends do not count, and hidden posts
are never compared. The publish dialog and Plan my week show the warning. Nothing is blocked.

### Client review links (added 2026-12-10)

A member with `content:publish` makes a link with `POST /client-review-links`
`{ label, days: 7|14|30, expiresInDays: 7|14|30, socialAccountIds? }`.

- **What it shows:** the posts SCHEDULED in the next `days` that the member may see (at most
  50).
- **The token:** the answer has the URL `APP_URL/review/<token>` once. Only a SHA-256 of the
  token is stored. `GET /client-review-links` lists links without tokens, and
  `DELETE /client-review-links/:id` switches one off.
- **The client's side (no sign-in, rate limited):**
  - `GET /api/v1/client-review/:token` shows the posts: time, Pages, caption, signed media links,
    and the latest answer.
  - `POST /api/v1/client-review/:token/feedback` `{ jobId, decision: APPROVED|CHANGES_REQUESTED,
comment, name }` records an answer. A comment is required for changes.
- **When a link stops working:** a wrong, expired or revoked token, or a maker who is no
  longer an active member, all answer the same 404. Posts the maker can no longer see are left
  out.
- **What an answer does:** it notifies the maker and the post's author (`CLIENT_FEEDBACK`, also
  emailed under "reviews"). It shows in the post's details via
  `GET /publish-jobs/:id/client-feedback`. It never publishes, cancels or changes a post.

## 8. Known limitations

- **First comments are not posted.** They need Meta permissions SocialHub does not request.
  The destination gets the warning `FIRST_COMMENT_NOT_SENT`; hashtags placed in the first
  comment get `HASHTAGS_NOT_SENT`.
- **Publishing needs team drafts** (`VITE_COMPOSER_SERVER_DRAFTS=true`): the composer saves
  the post as a draft first, and "Publish a draft" lists saved drafts (the 50 most recent).
- A scheduled job publishes the content as it was when the job was created; editing the
  draft afterwards does not change it. Changing the time does not change the content.
- Job visibility for members with selected accounts is computed per request with indexed
  `distinct` queries (destinations, `draftTargetAccounts`, and drafts for older jobs); very
  large histories may need a precomputed list.
- The Scheduled tab orders by scheduled time; other tabs are newest first.
- The queue was verified on Memurai Developer, first as a temporary unpacked copy, then on the
  installed Windows service. The Developer edition must not be used in production.
- Instagram containers and Facebook videos are checked for about a minute per attempt;
  longer processing waits for the next attempt, which resumes with the saved id.
- Instagram carousels are limited to 10 files although Meta now documents 20; raise
  `INSTAGRAM_CAROUSEL_MAX` once 20 is confirmed with a real account.
- Link previews and first comments are not published.
