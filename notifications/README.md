# DigitalKontacts 2.1 — free notification pilot

The development pilot is operational. Kenny confirmed iPhone device registration, background delivery, calendar-event reminder delivery, rescheduling and cancellation. The hardened Worker below requires a fresh development deployment check. No credentials, VAPID private keys, personal notes, or user backups may be committed.

## Provisioning (account owner)
1. Sign in to Cloudflare Dashboard. Select Workers & Pages / D1 SQL Database (under Storage & databases).
2. Create a D1 database named `digitalkontacts-reminders-dev` on the free plan. The database ID is not an API token. Do not share passwords, login codes or keys.
3. Configure a separate Worker, `digitalkontacts-notifications-dev`, with a D1 binding named `DB` and the selected database ID. Keep GitHub Pages deployment and the main branch unchanged.
4. After code is reviewed, apply schema.sql to that development database; set the pilot-enrollment secret in Worker secrets (not GitHub). The Worker initializes its VAPID credentials itself on authorized key initialization.
5. Connect the private preview with an explicit opt-in and secure per-device credentials. Keep event titles, notes and balances on-device. Schedule only generic alerts.
6. Test: permission denied, registration and opt-out, event edits/deletion, duplicate schedules, a short delayed test with the app closed and phone locked, time zones and daylight-saving transitions, stale subscriptions, retries, authorization and quota exhaustion. Calendar export remains the fallback.
7. Only after Kenny approves the pilot, plan a production rollout separately.

## Data model
Device subscriptions require a unique authenticated device. Reminder records contain only an opaque ID and UTC delivery time. A scheduled Worker must claim due reminders before dispatch, bound retry and batch sizes, and remove obsolete subscriptions. Enforce origin restrictions, input validation, endpoint allowlisting, pilot enrollment controls and per-device limits. Do not log subscription credentials or response payloads.

Free-plan limits can change and push delivery is best-effort. No paid plan or automatic upgrade is authorized.

## Worker review candidate
`worker.mjs` implements a dependency-free development-only Worker with VAPID and RFC 8291 encrypted Web Push. Only the existing private review origin is allowed; the server requires a Cloudflare Secret named PILOT_KEY (24+ random characters) for enrollment, and a random per-device token thereafter. The service creates a third private D1 table for the pilot's VAPID key on authorized key initialization. Do not export, log, or expose that table. The pilot caps enrollment at 20 devices, schedule entries at 60/device and due dispatch at 3/invocation. No event text is transmitted. Cloudflare secrets must be entered directly in the dashboard. The existing one-minute development cron was explicitly approved for the pilot; do not add triggers or connect production. A free plan may delay dispatch or exhaust CPU/other quotas; end-to-end testing is required. Web Push is best effort; calendar alerts remain the fallback.

Run `node worker-test.mjs` (Node 22+) for crypto round-trip, VAPID signature, endpoint and API gate tests; `node calendar-schedule-test.mjs` (Node 24+) for real SQLite schema/SQL tests, retry handling and subscription-renewal races. From the repository root run `node core-test.cjs`, `node push-test.cjs`, `node pilot-test.cjs` and `node calendar-sync-test.cjs`. The latest Worker changes still require live device verification. Do not commit secrets; the service must remain unconnected to production.

## Development-only GitHub build
- Existing Worker: `digitalkontacts-notifications-dev`.
- Repository: `DigitalKontakt/digitalkontacts-calendar`; Worker deployment branch: `development/digitalkontacts-2` (never `main`).
- Build root: `notifications`; build command: `node worker-test.mjs`; deploy command: `npx wrangler deploy`.
- Keep other-branch preview builds and deploy hooks disabled. `wrangler.toml` retains the approved development-only one-minute cron.
- After each Git-triggered development deployment, confirm the deployment matches the development commit. Open the development Worker's HTTPS URL; GET `/` should return the pilot service name and `configured: true`. This only verifies code and secret configuration, not D1 connectivity or delivery. Recheck `DB` and `PILOT_KEY` in runtime bindings, and keep secrets private.
- Disable automatic development builds before further review-only commits, if required. No change to GitHub Pages, the production application, or the recovery branch is authorized.

## Phase 5 safety and reliability
- Calendar schedules accept only 43-character opaque IDs and integer UTC times. Full replacement uses two atomic set-based SQL statements and keeps unchanged retry/lease state. No schema migration or credential rotation is needed.
- A delayed HTTP 404/410 from an obsolete push subscription cannot delete a newer endpoint/encryption-key registration; an exactly matching expired device is removed with its reminders via the foreign key.
- Normal success is not retried. A provider acceptance followed by a crash or lost response can still cause duplicate delivery; notification tags reduce visible duplicates but cannot guarantee exactly-once delivery. Cancellation cannot recall a notification already sent/in flight. Offline edits or cancellation must be synced after reconnecting. Reopen after changing time zone; past jobs are not recreated. Delivery may be late or fail due to device settings, provider outages, or free-tier limits.
- Free limits (verify current dashboard): 20 devices, 60 calendar jobs/device, 3 due jobs per minute invocation; heavy bursts may queue and stale jobs expire. Cloudflare D1 Free currently permits 5 million rows read and 100,000 written per day, with 5 GB total storage; exceeding daily limits rejects queries until reset. Keep Workers Free and monitor dashboard metrics; do not purchase extra capacity. See https://developers.cloudflare.com/d1/platform/pricing/ and https://developers.cloudflare.com/workers/platform/limits/.
- Recovery: if an upgrade is faulty, disable development auto-builds and revert the specific Worker commit on the development branch, then verify the prior development version. The schema is unchanged. Do not roll back main or restore the entire D1 database casually; that can resurrect canceled reminders or old subscriptions. If delivery itself is unsafe, stop the development cron and verify trigger state before further tests. Never export the VAPID private key.
- The private development origin remains the only supported pilot origin. A production rollout needs a separate design for per-user authorization, enrollment, quotas, privacy and rollback. No public deployment is authorized.
