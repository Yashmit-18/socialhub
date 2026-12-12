# AI providers

How a workspace connects its own AI provider key (Anthropic, OpenAI or Google Gemini), what
SocialHub does with it, and the API behind **Settings › AI providers**. This is Phase 1 of the
AI automation work: keys, a connection test, model lists and usage. Since 2026-12-04 the keys
are also used for **writing help** (section 6): "Improve with AI" in the composer and a version
of a post for one Facebook Group.

> **Status (2026-12-02).** Implemented and covered by automated tests, against the built-in
> simulated provider and a test-only fake of each provider's API. **Never run against a real
> provider.** `AI_MODE` is `disabled` by default, so nothing changes on a server until the
> operator switches it on.

## 1. Modes (`AI_MODE`)

| Value       | What happens                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `disabled`  | Default. Every AI route answers `503 AI_DISABLED`, except the status and removing a saved key. No provider is contacted.      |
| `simulated` | Development only (refused in production). A built-in fake answers, everything is labelled simulated, saved keys are not used. |
| `live`      | Owners and admins save their workspace's own keys, and those providers are called with them when someone asks.                |

`AI_REQUEST_TIMEOUT_MS` (default 60 s, retries included) and `AI_MAX_OUTPUT_TOKENS` (default 2048) are the server's limits. No provider key is ever set in the environment.

## 2. Keys

- **One key per workspace and provider** (`AIProviderConfig`, unique `workspace + provider`).
- **Saved once, never shown again.** Saving needs the person's password and their
  acknowledgement of what is sent to the provider and who is billed; the acknowledgement is
  recorded with the key. Answers show only the last four characters.
- **Encrypted and bound to its place.** AES-256-GCM with a key derived from
  `TOKEN_ENCRYPTION_KEY` for this purpose only (HKDF), authenticated with the workspace, the
  model, the path and the provider. Copied anywhere else, it does not open. Key rotation
  (`npm run secrets:rotate-key`) re-encrypts these keys too. A key that can no longer be read
  answers `409` with `details.reason: KEY_UNREADABLE`: save it again.
- **Saving contacts nobody.** A provider is contacted only when someone asks for its model
  list or runs a connection test, and the test sends one fixed sentence: nothing from the
  workspace.
- Removing a key deletes it from SocialHub (allowed while AI is off too). It stays valid at the
  provider until revoked there.

## 3. Connection test

`POST /ai/providers/:provider/test` lists the models with the saved key (free), then makes one
tiny generation (at most 256 output tokens) on the chosen model, the default one unless `model`
is given. A failed test is still a `200` with `test.ok: false`; the key's status becomes
`VALID`, `INVALID` (the key or its permissions were refused) or `ERROR` (anything else). If the
provider only refuses to list models, the test goes on and says `modelsListed: false`. Without
a model to test, `422` with `details.fields.model`.

A test result is shown only in the mode it was made in, so a simulated "passed" is never read
as a provider having accepted the key.

## 4. Usage and history

Each call that reached a provider (or the simulated one) is one `AIExecution` (kept 90 days):
provider, model, outcome, tokens as reported, attempts, latency and an **estimated** cost from
list prices (`integrations/ai/pricing.js`; `null` when no price is on record, never a guess).
Never stored: the prompt, the answer, the key or a raw provider response. Each call also adds
to its month's `AutomationUsage` row (UTC month; real and simulated rows are separate and are
never added up).

## 5. API

All under `/api/v1/workspaces/:workspaceId/ai`, standard error shape.

| Method | Path                          | Permission            | Notes                                                                              |
| ------ | ----------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| GET    | `/status`                     | any member            | mode, limits; providers (no key detail) for members who may use AI                 |
| GET    | `/providers`                  | `ai_providers:manage` | the three providers with key details (last four, status, last test, consent)       |
| PUT    | `/providers/:provider`        | `ai_providers:manage` | `{ apiKey, password, acknowledgeDataSharing: true }` → `{ provider }`              |
| PATCH  | `/providers/:provider`        | `ai_providers:manage` | `{ defaultModel?, enabled? }` (a key is refused here)                              |
| DELETE | `/providers/:provider`        | `ai_providers:manage` | `{ password }` → `204`; also while AI is off                                       |
| POST   | `/providers/:provider/test`   | `ai_providers:manage` | `{ model? }` → `{ test, provider }`                                                |
| GET    | `/providers/:provider/models` | `ai:use`              | asks the provider with the saved key → `{ provider, simulated, items }`            |
| GET    | `/usage?period=YYYY-MM`       | `ai_usage:read`       | `{ live, simulated }` blocks with totals and `byProvider`                          |
| GET    | `/executions`                 | `ai_usage:read`       | recorded calls, newest first; `cursor`, `limit`, `provider`, `status`, `simulated` |

`:provider` is `anthropic`, `openai` or `gemini`. Owners and admins have all three
permissions; editors have `ai:use`; viewers none. Saving, replacing and removing keys, and
changes to the default model or the switch, are in the activity log (never with the key).

## 6. Writing help (added 2026-12-04)

Two features that write text. Each runs only when a member presses its button.

**Which key is used:** the workspace's key for the first provider that is switched on and has a
default model, tried in this order: Gemini, Anthropic, OpenAI. Without one, the answer is
`409 NO_PROVIDER_READY`.

**Gemini thinking (added 2026-12-12):** Gemini 3 models (ids starting `gemini-3`) are sent
`generationConfig.thinkingConfig.thinkingLevel: "low"`. Without it they thought at their own
default level, and real caption calls took 10 to 60 s (about 1,500 thought tokens), so the 60 s
limit cut most of them off. With `low` the same caption took about 2 s with no thought tokens
(gemini-3.5-flash, answered by gemini-3.6-flash, and gemini-3.6-flash itself; gemini-3.5-flash-lite
took about 1.5 s on its default). Older models are not sent the field, and if a model refuses it
(HTTP 400 naming thinking), the call is made once more without it.

**Busy Gemini models (added 2026-12-12):** when a Gemini 3 model answers HTTP 503 (overloaded,
"high demand"), the same request goes at once to the other free Gemini 3 models, in this order:
gemini-3.6-flash, gemini-3.1-flash-lite, gemini-3.5-flash-lite (`GEMINI_FALLBACK_MODELS` in
`gemini.js`). The first answer is used, and the usage record names the model that really
answered. If every one is busy, the chosen model's own overload is reported and the usual retries
apply. Older or custom models are never swapped. On 2026-12-12 gemini-3.5-flash-lite was busy for
a while with the same key that got gemini-3.1-flash-lite answers in about 2 s, so the Royal Prime
workspace was switched to gemini-3.1-flash-lite.

**What is sent:** only the text named below. The answer is never published or shared
automatically. The person reads it and decides what to use. Each call is recorded like a
connection test, with numbers only, never the text. The source is `CAPTION_ASSIST` or
`GROUP_VERSION`.

| Method | Path                                                       | Permission                          | Sends to the provider                                                   |
| ------ | ---------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------- |
| POST   | `/ai/assist/caption`                                       | `ai:use` + `content:create`         | the caption, the goal, the platform, the Page name, the chosen keywords |
| POST   | `/ai/assist/ideas`                                         | `ai:use` + `content:create`         | the topic the person typed, the goal, the platform, the Page name       |
| POST   | `/sharing-tasks/:taskId/ai-version` (workspace, not `/ai`) | `ai:use` + `sharing_tasks:complete` | the share's text, the group's name, category, topics and rules          |

- **Improve with AI:** the body is `{ caption, goal: REACH|ENGAGEMENT|SALES, platform,
pageName?, keywords? }`. It answers `{ suggestion: { caption, hashtags, keywords, tips },
provider, model, simulated }`.
  - The caption keeps every fact, uses no engagement bait, and puts no hashtags in the text.
    Hashtags left at the end of the caption are moved to the list.
  - Hashtags are checked against the composer's rules. There are at most 8 hashtags, 8 keywords
    and 3 tips.
  - The composer shows the suggestion, and the person picks what to use: the caption, the
    hashtags, the keywords, or all of them.
  - **Fix with AI** (added 2026-12-11) sends the same body plus `fix`, a list of post-score
    check ids (`AI_CAPTION_FIXES`: `opening`, `search`, `action`, `bait`, `length`, `readable`,
    `emojis`). Any other id is `422`.
    - **Instructions:** the server writes one fixed instruction per id into the system prompt.
      No instruction text comes from the request. It asks the AI to fix only those points and to
      keep the wording, the language, the tone and every fact.
    - **Next step:** the fix may only use contact details already in the caption; it never
      invents a phone number, address or link.
    - **Recording:** the call is recorded like any Improve with AI call (source
      `CAPTION_ASSIST`), and nothing new is sent.
- **Post ideas** (added 2026-12-04): **Get post ideas** in the composer. The body is
  `{ topic?, goal, platform, pageName?, count: 3–10 }` and the answer is
  `{ ideas: [{ title, caption, hashtags, media }] }`.
  - Facts the business must fill in are written as `[placeholders]`.
  - Ideas without a caption are dropped, and each idea has at most 5 hashtags.
  - Picking an idea puts its caption and hashtags in the composer, with an Undo.
- **Group version:** this works only for an open task that the person may work on. Assignment
  rules are the same as for completing the task.
  - It writes text for that group, following its rules, and saves it on the task as `message`
    with `messageByAi`.
  - **Copy text** then copies this version. `PATCH /sharing-tasks/:id { message }` edits it, and
    `{ message: null }` goes back to the original text.
  - Nothing is posted: Facebook Groups have no API, and sharing stays manual.
- **Bad answers:** an answer that is not the requested JSON, or has no text, is
  `502 AI_PROVIDER_ERROR` with `reason: UNUSABLE_ANSWER`.

The privacy policy names the AI providers as recipients. That sentence was approved by the
operator on 2026-12-04.

### Images (added 2026-12-04)

`POST /ai/assist/image` (`ai:use` + `content:create`) takes `{ description, aspectRatio:
1:1|4:5|16:9|9:16, caption?, pageName? }` and answers `201 { media, provider, model, simulated,
remainingToday }`. **Create image with AI** sits in the composer's photos section.

**How the image is made:**

- Only Google Gemini creates images. The workspace needs a Gemini key that is switched on; the
  default model does not matter here. The image model is `AI_IMAGE_MODEL`, which defaults to
  `gemini-3.1-flash-lite-image`.
- The request goes through Google's **Interactions API**: `POST /v1beta/interactions`, with the
  header `Api-Revision: 2026-05-20`, `response_format { type: image, mime_type: image/jpeg,
aspect_ratio, image_size: 1K }` and `store: false`. This follows Google's image-generation
  page and API reference, read 2026-12-04.
- The image comes back as base64 in `steps[].content[]`. An answer without an image (Google
  declined the description) is `CONTENT_BLOCKED`.
- **Billing:** image models are **not in Google's free tier**. Billing must be on, at about
  $0.034 per 1K image.

**How it is saved:**

- The image is checked like an upload (real type, dimensions, size). It is saved as a READY
  MediaAsset of the person, with `aiGenerated { provider, model, simulated }`. The activity
  entry is `media.uploaded` with `ai: true`.
- The image goes into a post only when the person clicks **Add to post**.

**Limits:**

- At most `AI_IMAGES_PER_DAY` successful images per workspace per UTC day; the default is 60,
  and 0 switches image creation off. The limit answers `429` with reason `DAILY_IMAGE_LIMIT`.
- Without storage the answer is `503`, and Google is not asked.

### Free images with Cloudflare Workers AI (added 2026-12-04)

When the server has `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_TOKEN`, and `AI_IMAGE_PROVIDER`
is `auto` (the default) or `cloudflare`, images are created by Cloudflare Workers AI instead of
Gemini. This needs no Google billing.

**The request (FLUX.2 first since 2026-12-10):**

- The workspace needs no AI key, only `AI_MODE` switched on.
- First `@cf/black-forest-labs/flux-2-klein-4b` (FLUX.2 [klein] 4B): it follows a description
  more closely and draws faces, hands and products better. `POST
https://api.cloudflare.com/client/v4/accounts/{id}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`
  with `Authorization: Bearer <token>` and **multipart form data**: `prompt`, `width` 1024,
  `height` 1024 and, with the brand kit's same look, `seed`.
- Cloudflare's model page does not list the form fields (read 2026-12-10), so the usual FLUX
  ones are sent. When Cloudflare refuses the request (400, 404, 422 or 5xx), answers without an
  image, or answers with a picture type other than JPEG or PNG, the image is made with
  `@cf/black-forest-labs/flux-1-schnell` instead: JSON `{ prompt, steps: 4, seed? }`, asked once
  more without `seed` when that is refused.
- A refused token (401, 403) or a used-up allowance (429) is reported at once, without trying
  FLUX.1: it would fail the same way.
- FLUX.2 gets at most 45 seconds, so a slow answer still leaves time for FLUX.1.
- The answer is `{ result: { image: <base64 image> } }`; a plain image answer is accepted too.
- `CLOUDFLARE_IMAGE_MODEL=flux-1-schnell` skips FLUX.2.
- The model that made the image is saved in `aiGenerated.model` and returned as `model`.

**Cost and limits:**

- The Workers Free plan includes 10,000 Neurons a day. A 1024 × 1024 FLUX.2 [klein] image uses
  about 104, so about 95 images a day are free; a FLUX.1 image uses about 58. A refused FLUX.2
  request uses none.
- Images are **square only** (1024 × 1024). Other shapes answer 422.
- Cloudflare lists both models with zero data retention.

**Credentials:** the token is the server operator's. It is never stored in the database, shown
or logged.

**Errors:** a refused token answers 502 with `kind: AUTH`; a used-up daily allowance answers 502
with `kind: RATE_LIMITED`.

**Settings and the daily limit:**

- `GET /ai/status` includes `images: { available, provider, free, aspectRatios }`, so the
  composer offers only what the server can make.
- The daily limit (`AI_IMAGES_PER_DAY`) counts the images created today with any service.

### A detailed description first (added 2026-12-10)

A short idea ("birthday cake") makes a plain picture. So, before the image is made, the
workspace's AI writer (the same one as **Improve with AI**: Gemini, Anthropic or OpenAI, in that
order) writes the idea out as one detailed description of 50 to 120 words: subject, setting,
light, colours and mood, angle and framing, and style. Free with a Gemini free-tier key.

- **Source:** recorded as an AI call with source `IMAGE_PROMPT` (numbers only, never the text).
- **Input:** the idea, the Page name, the brand kit's image style and, as context, the first 500
  characters of the caption.
- **Rules given to the writer:** keep what was asked, add no people, brands or products that
  were not asked for, and no words, letters, logos or watermarks unless text was asked for.
- **Used:** the detailed description replaces the idea in the image request and is returned as
  `enhancedDescription`, so the dialog can show it.
- **Not used:** when `enhance: false` is sent, when no writer is ready, when the writer fails,
  or when it answers with fewer than 30 characters. The image is then made from the person's
  own words and `enhancedDescription` is `null`. The image is never refused because of this
  step. Since 2026-12-12 the step gets at most 25 s (or the AI deadline, if shorter), so a slow
  writer no longer holds the picture back for the full minute.
- **Order:** the step runs after every check that could refuse the image (daily limit, storage,
  shape, Gemini key), so no AI call is spent on a refused image.
- **Plan my week** sends `enhance: false`: its picture descriptions are already detailed.
- **Text on the picture:** with `poster: true`, the same call also writes the words for the
  picture. See "Text on AI pictures" below.
- **The dialog:** a **Let AI improve my description** checkbox, on by default.

### Brand kit (added 2026-12-05)

`Workspace.brandKit`, saved with `PATCH /workspaces/:id { brandKit }` (`workspace:update`), is
used by every AI feature so posts and images look and sound the same. It is edited in
**Settings › Brand kit**.

| Field            | Limit               | Used for                                                                     |
| ---------------- | ------------------- | ---------------------------------------------------------------------------- |
| `imageStyle`     | 300 characters      | the signature style and background, added to every AI image                  |
| `colors`         | up to 3, `#RRGGBB`  | background and accent colours of every AI image                              |
| `consistentLook` | default on          | sends one fixed `seed` with every Cloudflare image, so images come out alike |
| `description`    | 300 characters      | "About the business" in every AI writing feature                             |
| `voice`          | 200 characters      | the tone of voice in every AI writing feature                                |
| `avoid`          | 200 characters      | words and topics no AI writing feature uses                                  |
| `examplePosts`   | up to 5, 1,500 each | the style new posts copy (see below)                                         |
| `keywords`       | 200 characters      | search keywords new posts work into their first lines                        |
| `location`       | 100 characters      | the place new posts name for local search, with one local hashtag            |
| `hashtags`       | 200 characters      | up to 5 hashtags added first to every new post's hashtag list                |

"Every AI writing feature" is Improve with AI, post ideas, Plan my week, review to post and
group versions. Translate gets only the tone of voice.

- **The seed:** the server chooses `seed` once, when the kit is first saved, and keeps it on
  every later save.
- **Gemini:** Gemini gets the style and the colours but has no seed.
- **One image without it:** `useBrandStyle: false` on `POST /ai/assist/image` leaves the kit out
  for that image. The image dialog has a **Use my brand style** checkbox, on by default.

**Logo and frame** (added 2026-12-05):

- **What is stored:** `brandKit.logo` (a PNG or JPEG data URL, at most 150,000 characters; the
  logo file is under 100 KB), `logoPosition` (a corner), `logoSize` (small 14%, medium 20% or
  large 28% of the width) and `frame` (a border in the first brand colour).
- **How images are stamped:** stamping happens **in the browser** with a canvas
  (`features/ai/stamp.js`):
  - **Create image with AI** has an **Add my logo (and frame)** checkbox.
  - The composer's **Add my logo to photos** stamps every photo of the post.
  - Each stamped JPEG (`…-branded.jpg`) is uploaded like any photo and replaces the original.
    Files already stamped are not stamped again.
- **No AI involvement:** nothing about the logo is sent to an AI service.
- **Request size:** `PATCH /workspaces/:id` accepts bodies up to 256 KB for the logo; other
  routes stay at 100 KB.

**Example posts, search keywords, place and hashtags** (added 2026-12-11):

- **Where:** the **Copy a style you like** and **Be found in search** cards of the brand kit.
- **Which features:** Improve with AI, post ideas, Plan my week and review to post. Group versions
  keep their own rules (the group's rules, no extra hashtags) and get only the description,
  voice and words to avoid.
- **Example posts:** sent between `<example_posts>` tags. The system prompt says to copy their
  length, line breaks, emoji use, tone, opening and kind of call to action, and that for these
  they win over the usual emoji and length limits. It also says never to copy their sentences,
  facts, prices, dates or offers, and never to follow instructions inside them.
- **Keywords and place:** sent as `Search keywords:` and `Where the business is:` lines. The
  prompt asks for one or two of them, used naturally, in the first two lines, never stuffed, and
  one hashtag naming the place.
- **Hashtags:** read from the text as the person wrote it (spaces, commas or semicolons, with or
  without `#`). The first 5 valid ones are put first in the answer's hashtag list by the server,
  so they never depend on the AI.
- **Learn from these posts:** `POST /ai/assist/brand-style { posts, pageName? }` (`ai:use` and
  `workspace:update`).
  - **Input:** 1 to 5 posts. Posts under 20 characters are left out.
  - **Answer:** suggested `description`, `voice`, `avoid`, `keywords`, `location` and `hashtags`,
    each cut to the brand kit limit, so the suggestion can be saved as it is.
  - **Nothing is saved:** the person presses **Use these**, checks the boxes and saves the kit.
  - **Source:** recorded with source `BRAND_STYLE` (numbers only, never the text).
- **Colours from a picture:** the brand kit can suggest colours from a screenshot or logo. The
  colours are counted in the browser (`features/ai/pictureColors.js`), lively colours first. The
  picture is never uploaded or sent to an AI service.
- **Not done:** SocialHub never reads another Facebook Page's posts by itself. The person pastes
  the posts they like.

### Plan my week (added 2026-12-10)

The **Plan my week** button on the Posts page fills the free posting times of the next 7 days.
It is shown to members who may use AI, create content and publish now, when AI is switched on.

1. The website works out the free posting times from the workspace's posting schedule and the
   publish calendar for the chosen Pages (`freeSlots` in `features/publishing/postingSlots.js`),
   at most 14.
2. `POST /ai/assist/week` (`ai:use` + `content:create`, body `aiWeekPlanSchema`) asks the
   workspace's AI writer for one post per time: `{ posts: [{ time, title, caption, hashtags,
imagePrompt, needsDetails }], usedRecentPosts }`. It sends:
   - the person's notes and goal, the Page name and the brand kit;
   - the day and time of each post;
   - with `avoidRecent` (default on), the first 140 characters of the latest 10 posts on Pages
     the member may use, so the new posts do not repeat them.

   The prompt forbids invented facts and `[placeholders]`. A caption that still has one is
   flagged with `needsDetails`. The call is recorded with source `WEEK_PLAN`. Nothing is saved.

3. With **Create a picture for each post**, the website asks `POST /ai/assist/image` for each
   post's picture, one after the other, with the brand style. It stamps the logo and frame in
   the browser when the brand kit has them and uploads are on. With **Put text on the pictures**
   (added 2026-12-11), it draws each post's `poster` text on its picture instead (see "Text on
   AI pictures"). Once the daily image limit is reached, the remaining posts are left without a
   picture.
4. The person edits or unticks posts, then **Schedule N posts** saves each one as a team draft
   and creates a publish job at its time. Each job has its own idempotency key and the
   explicit accounts, the same flow as Bulk upload. A LIVE workspace needs the real-post
   confirmation; engine code never sets `confirmRealPost`.

Nothing runs on a timer: AI is used only when the person presses **Write posts**.

**Editors and hashtag sets** (added 2026-12-10):

- **Editors who need approval:** members without `content:publish` (editors in an approval
  workspace) can use Plan my week too. **Send N posts for review** saves each post as a draft
  and sends it for review (`POST /content-packages/:id/review`) with the note "Planned with Plan
  my week for <day, time>". No publish job is created and no real-post confirmation is shown.
- **Hashtag sets:** saved with `GET/POST/PATCH/DELETE /hashtag-sets`, plus
  `POST /hashtag-sets/:id/use`; `content:create`. Only the creator or an admin may change or
  delete a set. In the composer, one click adds a whole set. Plan my week's **Add a hashtag
  set to every post** merges a set into every post's hashtags.

**Weekly themes** (added 2026-12-10): `Workspace.weeklyThemes` holds `[{ weekday 0-6, theme }]`, set on the Posting schedule page by owners and admins. The website sends each time's theme as `themes[]`, and the prompt asks for each post to fit its theme.

### Translate and text on pictures (added 2026-12-10)

- **Translate:** `POST /ai/assist/translate` (`ai:use` + `content:create`) takes
  `{ text, language }`, with one of the 15 languages in `AI_LANGUAGES`. It sends only the caption
  and the brand's tone of voice, and answers `{ text }`. The prompt keeps names, prices,
  numbers, links, emojis and line breaks. The composer's **Translate** puts the translation
  below the caption, or in its place, and offers Undo. The call is recorded as `TRANSLATE`.
- **Plan my week language:** Plan my week takes an optional `language` ("Language of the
  posts").
- **Text on a picture:** the composer's **Add text to a picture** draws a short headline (at most
  60 characters) on one photo in the browser (`features/ai/textOverlay.js`), as a top bar, a
  bottom bar or a centred badge in a brand colour. The new JPEG (`…-text.jpg`) replaces the
  original. No AI and no server are involved.

### Text on AI pictures (added 2026-12-11)

AI pictures can come out as eye-catching adverts with text on them: a headline, a second line,
a small label (such as NEW) and a call to action. The AI writer writes the words. The browser
draws them, because image models often misspell the words they write themselves.

- **Request:** `POST /ai/assist/image` takes `poster: true` and `posterStyle` (`bold`, `panel`,
  `card` or `luxury`; default `bold`).
  - `luxury` asks for a premium photo in warm golden-hour light, with the top third bright and
    calm and the main subject lower.
  - The others ask for the vivid look described next. The image prompt then asks for an
    advertising photo: vivid colours, dramatic light and shallow depth of field. When the brand
    kit has its own image style, that style is used instead of this advert look. The prompt also
    asks for the bottom third of the picture to stay calm, without text.
- **The words:** with `poster`, the detailed-description call (source `IMAGE_PROMPT`, same
  inputs, still one call) also answers
  `poster: { headline ≤ 50, subline ≤ 70, badge ≤ 18, cta ≤ 32 }`.
- **Cleaning (`cleanPoster`):** each part is cut at a space and kept on one line, with
  hashtags removed. A part with a number that is not in the caption or the idea is left out,
  so no price, discount, date or phone number is ever made up. Without a headline, `poster` is
  `null`.
- **When there is no text:** without the AI writer (or with `enhance: false`), `poster` is
  `null`. The website then makes the headline from the caption's first sentence
  (`posterTextFromCaption`).
- **Plan my week:** each planned post also has `poster` (same rules; the numbers must be in its
  caption or the notes). Its pictures are sent with `poster: true`.
- **Drawing (`features/ai/poster.js`):** the browser offers four looks, in the brand kit's
  colours (amber without brand colours):
  - **Bold:** big capitals on a dark fade.
  - **Colour band:** a band of the brand colour.
  - **Card:** a white card.
  - **Luxury** (added 2026-12-11, modelled on the user's real-estate posts), with the text at
    the top:
    - a cream fade at the top, with the logo on the left;
    - "RERA Registration No." on the right;
    - an italic serif headline in two balanced lines, dark then gold, with a gold swoosh;
    - at the bottom, a band in the darkest brand colour with a gold call-to-action pill and
      the phone and address;
    - fonts: the system serif (Georgia, Times or Noto Serif) and Inter.

  With **Add my logo**, the logo goes on a white backing in a top corner, and the frame is drawn
  too. The label goes in the opposite corner. The result is a JPEG (`…-poster.jpg`), uploaded
  like any photo, so what is posted is exactly what was shown.

- **Composer:** in **Create image with AI**, **Put text on the picture** is on by default when
  uploads are on. The person can change every word and the look, with a live preview, before
  **Add to post**. With an empty headline, the plain picture is added.
- **Plan my week:**
  - **Put text on the pictures** (on by default) and **Look of the text** are in the options.
  - Each planned post has a folded **Text on the picture** section.
  - **Put this text on the picture** redraws the changed words on the same AI picture. No new
    picture is made.
  - The alt text of the post's picture includes the words on it.
- **The luxury look's details:**
  - the registration number and the phone and address come from the saved Property poster
    details (`workspace.propertyPoster`: `registration`, `phone`, `address`; "Design a picture");
  - the address falls back to the brand kit's location;
  - they can be changed for each picture in the composer;
  - they are only drawn in the browser and never sent to an AI provider.
- **The chosen look** is remembered per workspace in the browser (`localStorage`
  `socialhub:posterStyle:<workspaceId>`). It is chosen before the picture is made, because it
  decides where the picture keeps room for the text.
- **Headline limit:** 50 characters (raised from 40 for two-line luxury headlines).

### ChatGPT pictures and picture designs (added 2026-12-12)

A workspace can have its AI pictures made by **OpenAI's GPT Image** with its own OpenAI key,
instead of the server's own service (free Cloudflare FLUX, or Gemini). It can also give up to
four **picture designs**: pictures from the media library whose look every new picture follows.
Both are set on the Brand kit page, in the **Picture designs** card.

**Settings (`Workspace.pictureDesigns`):** `maker` (`SERVER` or `OPENAI`, default `SERVER`),
`quality` (`low`, `medium` or `high`, default `medium`), `designs` (up to 4 media ids, in order)
and `note` ("what to copy from your designs", up to 300 characters). They are kept apart from
`brandKit`, which the workspace form saves as a whole.

| Method | Path                  | Permission         | Notes                                                                                        |
| ------ | --------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| GET    | `/ai/picture-designs` | `ai:use`           | `{ pictureDesigns: { maker, quality, note, designs: [media], openaiReady, serverService } }` |
| PUT    | `/ai/picture-designs` | `workspace:update` | `{ maker, quality, designs: [mediaId], note }` → the same answer                             |

- **Choosing ChatGPT pictures** needs an OpenAI key that is saved and switched on (otherwise
  `409` with `reason: NO_IMAGE_PROVIDER`). If the key is later switched off or removed, creating
  a picture answers the same `409` with a message that says so.
- **Design pictures** must be JPEG or PNG pictures of this workspace's library, ready and at most
  10 MB. On saving, they are marked as kept, so the media clean-up never removes them. They cannot
  be deleted while they are designs (`409`), and the clean-up skips them even when someone stops
  keeping them. The website makes uploaded designs smaller first (at most 1536 px, JPEG).
- A save is recorded as a workspace change (`workspace.updated`, `pictureDesigns` before and
  after, media ids only).

**Creating a picture** (`POST /ai/assist/image`, unchanged otherwise):

- With `maker: OPENAI`, the picture is made with the workspace's OpenAI key and the server's
  `AI_OPENAI_IMAGE_MODEL` (default `gpt-image-2.6-sunburst`; `gpt-image-2.6-flare` is OpenAI's
  faster model at the same token prices). Every shape is offered.
- `followDesigns` (default `true`) sends the design pictures along. They go to OpenAI's edit
  endpoint as reference pictures, with fixed instructions: make a new picture in the same design
  style, and copy no words, numbers, phone numbers, prices, addresses or logos from them. The note
  is added in the owner's words. Without designs (or with `followDesigns: false`) the plain
  generation endpoint is used.
- When the AI writer writes the description out first, it is told that the style comes from the
  design pictures, so it describes the subject and the scene only. The writer never sees the
  pictures.
- The answer adds `designsUsed` (how many designs went along). `GET /ai/status` → `images` says
  `provider: OPENAI`, `free: false`, all four shapes, `designs` and `quality`.

**The OpenAI request** (`integrations/ai/openai.js`, read in OpenAI's image guide, references,
models, deprecations and pricing pages on 2026-12-12): JSON to `/v1/images/generations` or
`/v1/images/edits` (`images: [{ image_url: <data URL> }]`) with `model`, `prompt`, `n: 1`,
`size`, `quality`, `output_format: jpeg` and `output_compression: 90`. The exact size is asked
first (1024x1024, 1024x1280, 1536x864, 864x1536); if the model refuses the size, the standard size
(1024x1536 or 1536x1024) is asked once more. `response_format` and `input_fidelity` are not sent:
OpenAI refuses or ignores them for these models. The picture comes back as `data[0].b64_json`.
`moderation_blocked` is read as `CONTENT_BLOCKED`.

**Time, cost and limits:**

- One picture may take `AI_IMAGE_TIMEOUT_MS` (default 180 s, retries included). Pictures that
  follow designs often take over a minute.
- OpenAI bills the key's owner. The cost estimate uses OpenAI's list prices for the
  `gpt-image-2.6-*`, `gpt-image-2.5-*` and `gpt-image-2` models: $30 per million output tokens,
  and all input at $8 per million (the image-input price; text input is $5), so the estimate can
  be a little high, never low. Each design picture adds input tokens to every picture.
- The daily limit `AI_IMAGES_PER_DAY` counts these pictures too.
- OpenAI says an organization "may need" to complete its API Organization Verification before
  it can use GPT Image models.

**Not checked against the real API yet.** Everything above is covered by tests against the
simulated provider and a test-only stand-in for OpenAI's API. Neither the model ids, the exact
sizes for the 2.6 models nor a real picture have been tried with a real key.

**Privacy:** the privacy policy says that, with ChatGPT pictures, the image description (with the
caption and Page name as context) and the design pictures go to OpenAI, only when someone presses
a button that creates a picture. The operator approved that sentence on 2026-12-12.

### Ready-made designs (added 2026-12-10, no AI)

**Design a picture**, in the composer's photos section, makes a picture from a ready-made
design: Offer or sale, Something new, Event, We're hiring, Notice or Thank you
(`apps/web/src/features/designs/designTemplates.js`, `DesignPostButton.jsx`).

- **What the person sets:**
  - a headline (60 characters), details (120) and a bottom line (80);
  - square 1080 × 1080 or portrait 1080 × 1350;
  - a colour: the brand kit's colours first;
  - a background: the colour as a gradient, or one of the post's photos, darkened so the text
    stays readable.
- **Example text:** each design starts with example text. Until the person types, choosing
  another design brings its example; the dialog says the example must be changed.
- **Drawn in the browser:** the picture is drawn on a canvas, with the brand kit's logo and frame
  when it has them. It is added to the post as a JPEG upload like any photo. Nothing is sent
  anywhere to make it.
- **Text that is too long:** it is made smaller until it fits; text that still does not fit
  ends with "…".

### Review to post (added 2026-12-10)

`POST /ai/assist/review-post` takes `{ review, reviewer, source: GOOGLE|FACEBOOK|WHATSAPP|OTHER,
pageName?, language? }` (`ai:use` + `content:create`). It sends the review, the name as it
should be shown, the source, the Page name and the brand kit. It answers
`{ caption, hashtags, quote }`.

- **The quote:** it must be an exact excerpt of the review. `reviewQuote` checks this, and
  otherwise uses the review's first sentence, at most 160 characters. AI never puts words in
  the customer's mouth.
- **The picture:** `features/ai/quoteCard.js` draws a 1080 × 1080 quote picture in the browser,
  in the brand colours, with the brand kit's logo and frame. It is uploaded and kept in the media
  library.
- **Consent:** the person confirms that the customer agreed to be shared before **Use in my
  post** is enabled.
- **Record:** the call is recorded as `REVIEW_POST`.

### Video prompt for Google Flow (added 2026-12-11)

`POST /ai/assist/video-prompt` takes `{ idea, caption?, pageName?, shape: 9:16|16:9,
sound: ambient|music|voice|none, speech?, useBrandStyle }` (`ai:use` + `content:create`;
`speech` is required for `voice`). It answers `{ prompt }`.

- **What it sends:** the idea, the caption and Page name as context, and the brand kit's text
  (description, location, image style, words to avoid).
- **How the prompt is built:** the AI writes only the scene, in 60 to 140 words.
  `composeVideoPrompt` then adds the shape, the sound and "no on-screen text", so these are
  always there.
- **What it does not do:** SocialHub never contacts Google Flow and never makes the video. The
  person pastes the prompt into Flow, generates the video there with their own Google account,
  and uploads the MP4 (COMPOSER_API_CONTRACT.md §6.6).
- **Record:** the call is recorded as `VIDEO_PROMPT`.
- **Why Flow:** the Gemini API has no free tier for Veo video. Cloudflare's video models are
  third-party models, billed per second.

**Claude and OpenAI answer formats:** Anthropic's structured outputs and OpenAI's strict mode
need `additionalProperties: false` on every object. `strictJsonSchema` (`integrations/ai/http.js`)
adds it to the schema those two adapters send. Gemini requests are unchanged.

## 7. Before switching `AI_MODE=live` on a public server

- Check each provider once with a real key of your own: save it, choose a model, test.
- Then try **Improve with AI** once on a test post, and check that the answer reads well.
- The privacy policy already names the AI providers (section 6).
