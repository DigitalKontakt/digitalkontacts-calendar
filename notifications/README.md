# DigitalKontacts 2.1 — free notification pilot

Deployment is deliberately pending. This directory holds the initial D1 schema; the Worker and client synchronization must be implemented and tested before deployment. No credentials, VAPID private keys, personal notes, or user backups may be committed.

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
