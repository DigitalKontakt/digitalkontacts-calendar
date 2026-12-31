# DigitalKontacts 2.1 — free notification pilot

Deployment is deliberately pending. This directory holds the initial D1 schema and Worker review candidate; client synchronization and end-to-end testing are pending. No credentials, VAPID private keys, personal notes, or user backups may be committed.

## Provisioning (account owner)
1. Sign in to Cloudflare Dashboard. Select Workers & Pages / D1 SQL Database (under Storage & databases).
2. Create a D1 database named `digitalkontacts-reminders-dev` on the free plan. The database ID is not an API token. Do not share passwords, login codes or keys.
3. Configure a separate Worker, `digitalkontacts-notifications-dev`, with a D1 binding named `DB` and the selected database ID. Keep GitHub Pages deployment and the main branch unchanged.
4. After code is reviewed, apply schema.sql to that development database; create private VAPID credentials and a pilot-enrollment secret in Worker secrets (not GitHub).
5. Connect the private preview with an explicit opt-in and secure per-device credentials. Keep event titles, notes and balances on-device. Schedule only generic alerts.
6. Test: permission denied, registration and opt-out, event edits/deletion, duplicate schedules, a short delayed test with the app closed and phone locked, time zones and daylight-saving transitions, stale subscriptions, retries, authorization and quota exhaustion. Calendar export remains the fallback.
7. Only after Kenny approves the pilot, plan a production rollout separately.

## Data model
Device subscriptions require a unique authenticated device. Reminder records contain only an opaque ID and UTC delivery time. A scheduled Worker must claim due reminders before dispatch, bound retry and batch sizes, and remove obsolete subscriptions. Enforce origin restrictions, input validation, endpoint allowlisting, pilot enrollment controls and per-device limits. Do not log subscription credentials or response payloads.

Free-plan limits can change and push delivery is best-effort. No paid plan or automatic upgrade is authorized.

## Worker review candidate
`worker.mjs` implements a dependency-free development-only Worker with VAPID and RFC 8291 encrypted Web Push. Only the existing private review origin is allowed; the server requires a Cloudflare Secret named PILOT_KEY (24+ random characters) for enrollment, and a random per-device token thereafter. The service creates a third private D1 table for the pilot's VAPID key on authorized key initialization. Do not export, log, or expose that table. The pilot caps enrollment at 20 devices, schedule entries at 60/device and due dispatch at 3/invocation. No event text is transmitted. Cloudflare secrets must be entered directly in the dashboard. Set a one-minute Cron Trigger only after replacing starter code and configuring the secret. A free plan may delay dispatch or exhaust CPU/other quotas; end-to-end testing is required. Web Push is best effort; calendar alerts remain the fallback.

Run `node worker-test.mjs` (Node 22+) for crypto round-trip, VAPID signature, endpoint and API gate tests. SQL checks were run locally in SQLite; the actual Cloudflare Worker, subscription, clock and scheduled delivery are not yet verified. Frontend integration is pending. Do not commit secrets; the service must remain unconnected to production.
