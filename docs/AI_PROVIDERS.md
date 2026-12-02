# AI providers

How a workspace connects its own AI provider key (Anthropic, OpenAI or Google Gemini), what
SocialHub does with it, and the API behind **Settings › AI providers**. This is Phase 1 of the
AI automation work: keys, a connection test, model lists and usage. No AI feature writes or
reads posts yet.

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

## 6. Before switching `AI_MODE=live` on a public server

- Check each provider once with a real key of your own (save it, choose a model, test).
- Phase 1 sends nothing from a workspace to a provider. When AI features that send content
  are added, the privacy policy must name the AI providers as recipients first.
