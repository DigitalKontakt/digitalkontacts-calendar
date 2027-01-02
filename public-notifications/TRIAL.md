# Phase 7D — integrated isolated notification trial candidate

**Not deployed, no Cron Trigger, no live service changes.** Only the
`public-notifications/` subtree is affected. The currently working calendar,
private pilot Worker, pilot D1, Git build workflow, and main remain separate.

## What is connected in code

- Explicit Prepare enrollment, Subscribe & register, Request verification,
  Confirm verification, Refresh status, Sync calendar reminders, Cancel all,
  and Remove device actions. The first enrollment step stores a random
  credential before subscribing; the second tap initiates subscription.
- Turnstile is rendered inside an iframe served by the **API origin**, not
  the calendar origin. Only a digest binding goes to the iframe; it cannot
  read calendar storage. Strict postMessage source, origin and request ID
  checks; Siteverify checks the API hostname, action and cData.
- The authenticated `/v2/snapshot` route returns accepted jobs and revision in
  one SQLite read. CAS updates use that revision. A lost response or 409
  requires explicit refresh, not a blind retry. Identical schedules do not
  consume a write quota. Keep already accepted recent and near-due unchanged
  jobs, even if they would not qualify as new jobs.
- Local-only event mapping is rebuilt from the confirmed server schedule,
  not from proposed jobs. Switching privacy or changing the calendar
  invalidates the mapping; a generation-fenced IndexedDB write prevents
  slow operations from reinstating an older map. Unmatched reminders show
  generic text. Details never go to the service. Explicit sync sends
  opaque IDs and UTC due times only.
- Server removal must be confirmed before local unsubscribe; a network
  failure preserves the credential for retry. Credential loss with an
  existing subscription is a blocker requiring operator assistance.
- Web Locks are required for cross-tab mutation safety. If unavailable,
  use the native calendar export. No automatic network sync, automatic
  re-enrollment or background scheduling activation is added.

## Validation without a live service

From the repository root (Node 24+):

```sh
node public-notifications/enrollment-test.mjs
node public-notifications/delivery-test.mjs
node public-notifications/client/client-test.mjs
node public-notifications/client/receiver-test.mjs
node public-notifications/client/trial-test.mjs
```

The integration test connects the actual Worker and in-memory SQLite through
a simulated browser transport, decrypts real Web Push ciphertext and checks
lost enrollment, proof and schedule replies, stale revisions, near-due
retention, privacy, cancellation during a delivery pause and server-first
opt-out. No provider or account is contacted. Browser/IPhone end-to-end
testing is not yet complete; real installed Safari support, user activation,
iframe challenge, real provider URLs, Web Locks, permission revocation,
storage lifecycle and CPU/quotas must be tested before launch.

To build the separate HTTPS trial, only after choosing dedicated origins:

```sh
node public-notifications/client/trial-build.mjs . ../dk-trial-build \
  https://calendar-trial.example https://api-trial.example
```

The command only generates files, never deploys. Substitute **new dedicated**
HTTPS origins; the example names are placeholders. The build refuses the
known pilot origins and has a runtime exact-origin gate. Host the output at
the root of the separate calendar trial origin, not a path on the existing
calendar. It uses a separate manifest and storage key and does not use the
pilot API. Use only synthetic events.

## Cloudflare preparation, Free plan only

1. In D1 SQL Database, create a **new** database named
   `digitalkontacts-reminders-trial`. Record its database ID. Never reuse
   `digitalkontacts-reminders-dev`, the existing private pilot database.
   Do not apply schema or bind to a Worker until the new ID is confirmed.
2. Plan a separate Worker `digitalkontacts-notifications-trial` and a
   separate HTTPS calendar origin. Do not connect the existing pilot Git
   build, change its branch, or modify main. Choose new dedicated names if
   either is already used.
3. Use a separate free Turnstile widget authorized only for the trial API
   hostname; its public site key goes in vars and secret in Cloudflare
   Secrets. Do not add Turnstile script to the calendar origin. Generate a
   separate trial-only VAPID key pair securely; put the public key in vars
   and the private JWK in Cloudflare Secrets. No private keys, secrets or API credentials in
   Git, chat, screenshots or logs. Never copy the pilot key.
4. `wrangler.trial.example.toml` is an intentionally incomplete example, not
   an active Wrangler config. It has invalid placeholders, no public routes,
   no previews, no cron, and both activation flags false. After explicit
   approval, fill the new DB ID and exact origin values in a local copy,
   review the Free plan, then validate with a dry run. Do not deploy as-is.
5. After separate approval, apply `schema.sql` then `delivery.sql` to the new
   DB only. Check DB binding `DB` and table names. Public activation needs
   eligibility/abuse controls and quota monitoring; Turnstile alone is not
   an access restriction. Keep both flags off until the isolated trial
   environment and operator controls are confirmed.
6. A first approved live test should use only a synthetic event and one
   device: install the separate trial app on iPhone, grant permission,
   prepare and enroll, request the verification alert, tap and confirm, then
   inspect an accepted schedule. **No cron or production deployment**.
   Scheduled background delivery requires a later explicitly approved
   trigger and test, not part of this stage. A successful provider response
   is not proof that iPhone displayed an alert.

## Remaining release gates

- Implement/confirm invite or eligibility restriction before opening public
  enrollment, edge abuse controls, account-free credential loss/offboarding,
  quota/CPU verification and purge/incident procedures. Confirm all services
  are on Free and do not upgrade or enable a paid product.
- Verify consent and opt-out in real browsers, including multi-window
  races, offline reopens, storage loss, iPhone installation and permission
  changes. Verify category/note preview and actual scheduled delivery on the
  separate trial. Automatic syncing is intentionally deferred.
- The lock screen attribution is controlled by the OS; set the installed
  app's manifest name to DigitalKontacts only after release approval.
  Date is available; no appointment start time is invented. Previously
  displayed/in-flight alerts cannot be recalled.
- No merge or production release until explicitly approved.

References: https://developers.cloudflare.com/d1/get-started/ ,
https://developers.cloudflare.com/workers/wrangler/configuration/ ,
https://developers.cloudflare.com/turnstile/plans/ ,
https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/ ,
https://developers.cloudflare.com/turnstile/reference/content-security-policy/
