# DigitalKontacts 2.1 — free notification pilot

The initial development deployment is pending verification. This directory holds the initial D1 schema and Worker review candidate; client synchronization and end-to-end testing are pending. No credentials, VAPID private keys, personal notes, or user backups may be committed.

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
`worker.mjs` implements a dependency-free development-only Worker with VAPID and RFC 8291 encrypted Web Push. Only the existing private review origin is allowed; the server requires a Cloudflare Secret named PILOT_KEY (24+ random characters) for enrollment, and a random per-device token thereafter. The service creates a third private D1 table for the pilot's VAPID key on authorized key initialization. Do not export, log, or expose that table. The pilot caps enrollment at 20 devices, schedule entries at 60/device and due dispatch at 3/invocation. No event text is transmitted. Cloudflare secrets must be entered directly in the dashboard. Keep Cron Triggers disabled until registration, security, and live database checks are complete and Kenny explicitly approves the scheduled-delivery test. A free plan may delay dispatch or exhaust CPU/other quotas; end-to-end testing is required. Web Push is best effort; calendar alerts remain the fallback.

Run `node worker-test.mjs` (Node 22+) for crypto round-trip, VAPID signature, endpoint and API gate tests. SQL checks were run locally in SQLite; the actual Cloudflare Worker, subscription, clock and scheduled delivery are not yet verified. Frontend integration is pending. Do not commit secrets; the service must remain unconnected to production.

## Development-only GitHub build
- Existing Worker: `digitalkontacts-notifications-dev`.
- Repository: `DigitalKontakt/digitalkontacts-calendar`; Worker deployment branch: `development/digitalkontacts-2` (never `main`).
- Build root: `notifications`; build command: `node worker-test.mjs`; deploy command: `npx wrangler deploy`.
- Disable other-branch preview builds; no deploy hooks and no scheduled triggers during initial validation. `wrangler.toml` explicitly configures an empty cron list.
- After the first Git-triggered deployment, confirm the deployment matches the development commit. Open the development Worker's HTTPS URL; GET `/` should return the pilot service name and `configured: true`. This only verifies code and secret configuration, not D1 connectivity or delivery. Recheck `DB` and `PILOT_KEY` in runtime bindings, and keep secrets private.
- Disable automatic development builds again after the initial deployment is verified if further commits must remain review-only. No change to GitHub Pages, the production application, or the recovery branch is authorized.
