# Account-free notification enrollment — development stage 7A

This is an isolated, **non-deployed** enrollment prototype for a future separate
notification service. It does not send push messages, schedule reminders, change
the calendar UI, or connect to the existing private pilot. There is intentionally
no Wrangler deployment configuration, no cron and no real service URL here.
Never apply this schema to the private pilot database.

## Consent and authorization contract

1. User opens Notifications, opts in, grants permission in their own browser,
   and creates a Web Push subscription using the new service's own VAPID key.
2. Browser generates a 32-byte random base64url credential and stores it only
   on the device before enrollment so a lost response can be recovered.
3. Browser calculates the binding (exported `enrollmentBinding` helper) from
   its credential and normalized subscription. Render an owner-configured
   free Turnstile widget with action `dk_enroll` and cData set to that binding.
   Do not put the raw credential, calendar data, or subscription in cData.
4. Send the one-use challenge and subscription over HTTPS, with the credential
   in the Authorization header. The Worker requires the configured page origin
   and validates the challenge with Siteverify, including hostname, action,
   and binding. Origin filtering alone provides no authentication.
5. A successful registration stores only a credential hash, push routing and
   encryption information, random device ID and quota receipt. A device cannot
   replace another device using the same endpoint or credential. If the
   response is lost, query status using the existing credential; do not create
   a different credential. Subscription renewal is intentionally not yet
   implemented. If the credential is lost, support/offboarding is required.
6. Opt out by issuing disable with the credential. The server clears the active
   subscription and credential, even when new enrollment is closed; the client
   should then unsubscribe locally. A short-lived anonymous receipt remains
   for replay and quota enforcement (purged on a later registration after 24h).
   Never claim removal succeeded before receiving confirmation.

## Staged API

All requests must originate at the exact configured HTTPS origin; JSON POSTs
require an Authorization header containing Bearer followed by the credential.
Only the following routes exist:

| Method / path | Request | Response |
| --- | --- | --- |
| GET /v2/key | none | public VAPID key and Turnstile action if enrollment is open |
| POST /v2/register | challenge, subscription with endpoint and keys (p256dh, auth) | 201 registered, deliveryAvailable false |
| POST /v2/device | empty JSON object | current registration status (own credential only) |
| POST /v2/disable | empty JSON object | idempotent removal |
 
Registration is closed by default. The future separate service will require an
explicit `PUBLIC_ENROLLMENT_ENABLED=true`, the exact `PUBLIC_SITE_ORIGIN`,
`VAPID_PUBLIC_KEY`, a separate D1 `DB` binding and `TURNSTILE_SECRET` set in
Cloudflare Secrets. Do not commit or share the secret. The public VAPID key is
not a secret; a real deployment must verify it matches a separate private
signing key. Neither provisioning nor activation is approved by this commit.

## Free-tier guardrails and testing

- 20 active devices, 20 successful enrollments in a rolling 24-hour period.
  Revocation does not refund that daily allowance. Atomic SQLite mutation
  prevents races and the receipt fence prevents challenge replay even after
  opt-out. The limits are trial limits, not a promise of unlimited users.
- Bounded JSON input, valid P-256 keys, canonical credential encoding and
  push provider hostname allowlist. Only the fixed Turnstile verification
  endpoint is contacted; no registered push endpoint is contacted yet.
- No raw token, raw challenge, calendar title, notes, balance or IP address
  is written to the database or app logs. Push routing data is sensitive.
- No paid services. Turnstile Free supports up to 20 widgets and unlimited
  challenges; Workers Free has a shared 100,000 daily request quota and D1
  Free has daily quotas of 5 million rows read and 100,000 written. Verify
  account headroom before provisioning. Free-plan exhaustion can interrupt
  service; never upgrade automatically. App-level caps cannot prevent an
  attacker from consuming the account's incoming-request quota.
- Run `node enrollment-test.mjs` with Node 24+ in this directory.
  Tests use real in-memory SQLite and mocked Siteverify only; no Cloudflare
  resource, notification, network request, or production data is used.

Official documentation:
- https://developers.cloudflare.com/turnstile/plans/
- https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/pricing/

## Remaining release gates

This is **not an authorization system for coworkers**: a human with the public
page can pass Turnstile and consume the trial cap. If the service must remain
coworker-only, implement invitation/eligibility separately before registration
opens. A challenge verifies anti-bot signals, not possession of a particular
push subscription. Before any relay is enabled, validate subscription
possession, enforce subscription renewal with the device credential, use
strict provider-specific endpoint rules, add edge abuse controls and a bounded
verification/send budget, and test against real providers.

Next stages: implement isolated schedule and send routes with per-device and
global quotas, retry/lease and cancellation behavior, separate VAPID key
handling and privacy/retention safeguards; add a feature-gated notification UI
and retry/offboarding UX; test in a separate development deployment with
synthetic data on iPhone, Android and desktop. Account-wide free-tier abuse
and CPU limits must be measured. Native calendar alerts stay available as the
fallback. Do not enable public registration or add any triggers without owner
approval. Keep the existing private pilot, main branch and recovery branch
untouched. No merge or production deployment is authorized.
