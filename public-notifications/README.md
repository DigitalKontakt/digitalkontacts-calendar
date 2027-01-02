# Account-free notifications — development stages 7A–7D

This is an isolated, **not deployed** candidate for the future notification
service. It does not connect to the private pilot or the live calendar.
There is intentionally no active Wrangler configuration, Cron Trigger, real
service URL, or real key here. Never apply these schemas to the existing pilot database.
Use Node 24+ to run `node enrollment-test.mjs` and `node delivery-test.mjs`.
The tests use actual in-memory SQLite, simulated Turnstile and simulated push
providers. No paid service, real device, or network call is required.

## Stage 7D

See [TRIAL.md](TRIAL.md) for the connected client/Worker candidate, separate
origin challenge, safe setup, simulator tests and remaining activation gates.
The original local-only review still works independently. The Wrangler example
is deliberately incomplete and not an active configuration. No live service
has been connected.

## Architecture and consent

1. The browser requests permission on explicit user interaction and subscribes
   using a separate service's VAPID public key; iOS requires an installed
   eligible home-screen web app. Generate and save a cryptographically random
   32-byte base64url credential before the first enrollment.
2. Turnstile's free widget uses action `dk_enroll` and cData calculated by
   `enrollmentBinding(token,subscription)` (in enrollment.mjs). The browser
   submits the challenge and subscription with its credential over HTTPS.
   The backend validates the separate API hostname, action and binding with Siteverify.
   Only a credential hash, push routing/encryption data, a random device ID
   and a hashed quota/replay receipt are stored. Origin filtering is not auth.
3. A registered device requests possession verification. The server sends an
   encrypted Web Push containing a fresh random proof, stores only its hash,
   and never returns the proof in the HTTP response. The client service worker
   must display a generic user-visible verification notification when receiving
   the push and pass the proof only to the same-origin authenticated device
   session (no URL query string, log, or third-party disclosure). The client
   submits the proof with its existing credential. It expires after five
   minutes and is single-use. No reminder jobs or ordinary delivery to an
   unverified device.
4. Only a verified device can submit a full schedule of opaque random reminder
   IDs and UTC timestamps. No titles, notes, balances, calendar entries,
   contacts or personal identifiers leave the calendar UI. A monotonic
   revision allows clients to detect stale writes and reconcile; no automatic
   retry of a stale revision from an older view. The UI needs to display
   which jobs were accepted; close-to-due or missed new jobs are not queued.
5. Worker claims one due job per scheduled invocation, reserves an attempt
   within a rolling quota, rechecks its lease and sends encrypted generic
   payloads. The service worker should render generic text and use stable
   per-reminder notification tags for duplicate mitigation. Provider acceptance
   is not a delivery receipt. A crash or network failure after acceptance can
   still cause a retry/duplicate; an in-flight send cannot be recalled.
6. Disabling registration does not prevent opt-out. A delivery pause still
   permits empty-schedule cancellation and device removal. Confirm server
   removal before locally unsubscribing; after removal, queued jobs and
   verification state are removed atomically by the D1 trigger. A short
   pseudonymous enrollment receipt remains for the rolling quota. Provider
   404/410 revokes the exact matching subscription. Renewal is deliberately
   not supported yet: revoke first, then re-enroll and verify. If the browser
   loses the device token, an owner-supported deletion path is still needed.

## API (staged only)

Use `worker.mjs` as the future entry point. All calls require the exact
configured HTTPS page Origin. All POSTs use JSON and an Authorization
header containing Bearer followed by the per-device credential.

| Method / path | Request | Response |
| --- | --- | --- |
| GET /v2/key | none | public VAPID key and Turnstile action if enrollment is open |
| POST /v2/register | challenge, subscription with endpoint and keys (p256dh, auth) | 201; registered, deliveryAvailable false |
| POST /v2/device | empty object | registered, verified, deliveryAvailable, revision |
| POST /v2/snapshot | empty object | registration/verification status, revision and accepted jobs |
| GET /v2/challenge | none | isolated Turnstile iframe (when enrollment open) |
| POST /v2/proof/start | empty object | 202 verificationRequested, or 200 already verified |
| POST /v2/proof/confirm | proof | 200 verified |
| POST /v2/schedule | revision, jobs (array of id, due) | revision and accepted jobs (id, due, state) |
| POST /v2/disable | empty object | idempotent removal |

A 409 schedule response requires loading current status and reconciling the
local state, not blindly resubmitting an old schedule. A 429 indicates a trial
quota or cooldown; tell the user to retry later and keep local calendar alerts
available. A 503 is temporary/unconfigured; do not falsely report success.

## Configuration — no activation authorized

The future **separate development** service will require its own DB binding:
apply `schema.sql` then `delivery.sql` to a new D1 database, not the current
pilot. Set `PUBLIC_SITE_ORIGIN` and `PUBLIC_API_ORIGIN` (distinct exact HTTPS origins),
`TURNSTILE_SITE_KEY`, public
`VAPID_PUBLIC_KEY`, and distinct `VAPID_PRIVATE_JWK` and
`TURNSTILE_SECRET` in Cloudflare Secrets. Never commit real credentials.
The service verifies the VAPID private/public pairing by signing and verifying
a test message. Enrollment and delivery are gated independently by
`PUBLIC_ENROLLMENT_ENABLED=true` and `PUBLIC_DELIVERY_ENABLED=true`.
Both are off by default; never add/enable a trigger or publish this code
without the owner's approval and completion of live trial gates.

## Conservative trial limits

- 20 active devices and 20 successful enrollments per rolling 24 hours.
- 20 reminders per device, up to 30 days ahead; new jobs at least 30 seconds
  ahead. Existing unchanged jobs preserve their state. UI must disclose
  the rolling horizon: distant events stay local until resynced.
- At most 30 nonempty schedule updates per device per 24-hour window,
  at least five seconds apart; empty cancellation is exempt. Identical
  already-empty cancellation is a no-op.
- At most 120 reserved outbound attempts per rolling 24 hours globally;
  8 per endpoint, of which at most 2 are possession proofs. Retries and failed
  provider calls count. Endpoint hashes remain in short-lived budget receipts
  even after opt-out. Registration and quotas are serialized in SQLite.
- At most three reminder attempts, bounded backoff (1–2 minutes for
  transient errors, five minutes on HTTP 429), one job per invocation and
  a 24-hour overdue cutoff. Exhausted daily allowance postpones a job by an
  hour; delivery may be delayed or missed. Expired leases are reclaimable.
- Receipt cleanup runs on a later successful insertion, not a separate
  configured trigger. DB backup/retention and stale device removal still
  need explicit operator policy; hashes are pseudonymous, not anonymous.

Workers Free currently has shared 100,000 requests/day and 10 ms CPU time
per invocation, and D1 Free includes shared 5 million daily rows read and
100,000 written. These caps are not a guarantee against exhaustion of shared
account quotas. Inspect dashboard usage and verify actual CPU and subrequests
on a separate trial before activation. Never upgrade automatically.
Turnstile Free supports up to 20 widgets and unlimited challenges.
Official references:
- https://developers.cloudflare.com/turnstile/plans/
- https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/pricing/
- https://developers.cloudflare.com/d1/sql-api/sql-statements/
- https://www.rfc-editor.org/rfc/rfc8291
- https://www.rfc-editor.org/rfc/rfc8292

## Stage 7C: isolated presentation review

See [client/README.md](client/README.md) for the localhost-only calendar review,
privacy choices, notification wording, local click routing and tests. It does
not connect a service, submit schedules or change the private pilot.

## Release gates still open

- Verify the staged opt-in interface, proof confirmation, accepted-schedule
  reconciliation, offline handling and cancellation in a real separate trial.
  The original local-only review remains disconnected. Do not expose the pilot key.
- Turnstile is bot screening, not an eligibility system. For coworkers-only
  availability add an invite/eligibility gate before opening enrollment.
  Add edge abuse controls before any public activation: unauthenticated
  requests can exhaust shared Worker/D1 quotas, including Siteverify traffic.
- Verify real provider paths for iOS, Chrome/Android and Firefox, real VAPID
  configuration, browser permission/install behavior, and D1 transactions,
  concurrent sends, cancellations, rate quotas and Free-plan CPU usage
  in a separately approved development trial. The strict provider allowlist
  intentionally accepts just web.push.apple.com, FCM /fcm/send/ and Mozilla
  /wpush/v2/ path formats; other providers/paths must be separately validated.
- Add subscription renewal, stale registration/offboarding, credential-loss
  handling, privacy notice and a manual purge/incident runbook. No automatic
  reminders are available in the public calendar today. No production
  deployment, merge into main, or Cron Trigger is authorized.
