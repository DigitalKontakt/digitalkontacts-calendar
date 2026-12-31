# Phase 7C — meaningful, private notification presentation

This is a **localhost-only, disconnected review candidate**, built from the
existing calendar. It is intentionally staged under the separate
`public-notifications/client/` directory. Nothing changes the currently working
private pilot, root calendar, root service worker, Cloudflare build settings,
D1, cron, or production. No paid service, enrollment key, external script, or
live endpoint is needed.

## Try the review

From the repository root, with Node 24+:

```sh
node public-notifications/client/build.mjs . ../dk-notification-review
cd ../dk-notification-review
python3 -m http.server 8080 --bind 127.0.0.1
```

The output directory must not already exist and must be outside the repository.
Open http://127.0.0.1:8080/ on the same computer. The build fails closed on
non-loopback hosts. It uses separate local calendar storage and a different
manifest identity. Do not publish it over the existing calendar or use real
personal data for initial testing. Create a synthetic appointment or work
shift, enable the event's reminder, and open **Manage notifications**. Choose
an alert privacy mode, grant notification permission, and send a local
preview. No push requests go to Cloudflare.

## Alert format

- Private (default): **Calendar reminder** — Open your calendar to see the
  upcoming event.
- Category and event date: **Appointment reminder** — Event: Sat, Jan 2,
  2027. Tap to view.
- Category, date and note (explicit device opt-in): **Appointment reminder** —
  Dentist appointment · Event: Sat, Jan 2, 2027. Tap to view.

Actual dates reflect the event, not the delivery timestamp; the calendar has
no event start-time field, so we do not invent an appointment time. The alert
title is the reason for the notification, not the app name repeated twice.
The operating system still determines app attribution; the isolated review
is intentionally named DigitalKontacts Review. The intended eventual app name
is DigitalKontacts.

Notes are optional, length-limited and sanitized; balances and allowance
totals are never presented. A detailed notification may be visible to anyone
viewing the lock screen. Switching to private removes local detail from the
new mapping, but already displayed notifications cannot be recalled.

The pure schedule helper yields at most 20 upcoming jobs within 30 days,
with only an opaque ID and UTC due time. It derives a device-specific ID
from a random local secret, event identity and due time; changing a due time
changes the opaque ID. Local-only metadata maps the ID to the event and
optionally its label/note. The isolated service worker understands Phase 7B
push shapes; missing, unknown, expired or mismatched metadata falls back to a
generic alert. Clicking a matched notification requests the corresponding
event through a local pointer and verifies it still exists with the same due
time; otherwise it opens the calendar. Credentials and proof are never put
in notification data or a URL. Verification proof handling is only a
disconnected receiver stub, not a completed enrollment flow.

## Validation

```sh
node public-notifications/client/client-test.mjs
node public-notifications/client/receiver-test.mjs
# Optional: install Playwright and use an available Chromium executable locally.
node public-notifications/client/browser-test.cjs ../dk-notification-review
```

The first test checks presentation, privacy, schedule boundaries and opaque
IDs. The second uses simulated service-worker and IndexedDB APIs to check
generic fallback, proof redaction and click handoff. The optional browser test
exercises permission, preview, actual local notification, event tap and
privacy persistence on a phone-sized viewport. It must be run with a working
Chromium executable; the automated test environment lacked its browser
binary. Real iPhone verification is still required.

## Separate connected trial candidate

Phase 7D adds a distinct HTTPS trial build and integrated controller. See
[../TRIAL.md](../TRIAL.md) for details. The localhost review described here
remains disconnected; no deployment is made.

## Remaining gates before connecting a real service

This review deliberately does **not** implement live account-free enrollment
or sync. Add the separate trial origin, consent and Turnstile integration,
device credential management, authenticated proof confirmation, status and
schedule revision reconciliation (including retaining already accepted
near-due/retrying jobs and reconciling stale or uncertain responses), opt-out
and verified server cancellation before using the staged Phase 7B service.
The review's schedule is only a local eligibility preview, not a record of
accepted jobs. Its click target and snapshot storage needs real cross-tab and
offline lifecycle testing, including privacy changes, recent reminders,
storage loss and provider delivery/expiry. Test platform notification
attribution, installed iPhone behavior and background delivery through the
separate development trial. No conversion of the private pilot, production
deployment, new Cron Trigger or main merge is authorized.
