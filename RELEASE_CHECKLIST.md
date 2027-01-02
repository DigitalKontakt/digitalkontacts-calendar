# DigitalKontacts 2.1 — Release checklist (draft; no production approval)

## Confirmed baseline

- Main: `3207cd90fec2e9c80c86de5b42697ccaf5752338` (verified before Phase 6). Recovery: `recovery/v1-stable`.
- Development: `development/digitalkontacts-2`; draft PR #1. Do not merge until Kenny explicitly approves.
- Owner-private review environment: use the owner's existing private link, not a link published in this checklist.
- Keep development notification infrastructure isolated; no production infrastructure, new scheduling, payment, or credential exposure is authorized.

## Validation

- [x] Six automated suites: core, push, pilot, calendar-sync, Worker and SQLite reconciliation/dispatch.
- [x] Kenny confirmed iPhone Apple Calendar export, enrollment, direct and scheduled push, edit, delete/cancel, offline reconnection and locked-screen delivery.
- [x] Kenny confirmed separate-session backup restore; keep original backup private.
- [x] Owner confirmed hardened development deployment and delivery after reconnect.
- [x] Public-origin UI accurately indicates background push is unavailable; private-origin behavior remains opt-in. Tested with simulated APIs.
- [ ] Fresh desktop visual/interaction tests: Chrome/Edge, Firefox and Safari if available. Local Chromium unavailable; preview browser could not open. Do not mark passed without testing.
- [ ] Android Chrome test: installation, layout, add/edit/delete, persistence, export/import and supported device notification permission. Test background push only in the authorized private environment, using synthetic data.
- [ ] Verify native calendar import in Google Calendar/Outlook if those platforms are supported at launch.
- [ ] Confirm current GitHub Pages source and status; verify Cloudflare Workers and D1 Free plan and usage.
- [ ] Verify actual main protection rule, including pull-request requirement, blocking deletion/force push, and admin bypass settings. Public repository is eligible for free GitHub branch protection; no paid plan needed. Do not require an unavailable status check or an independent approving reviewer without confirming who can review.

## Release scope decision (owner approval required)

A. Calendar-only public release: retain calendar data in the browser, native calendar export/reminders, and local notification test where supported. The private notification backend and enrollment are not available on public origins. Existing users back up first; validate legacy storage migration on the existing origin after approval.

B. Automatic push for coworkers: complete a separate design first. Use per-user/invite authorization, unique revocable device credentials, server-side ownership checks, bounded free-tier registration and daily workload, generic payloads, explicit consent, retention/deletion, and reliable offboarding. No shared pilot secret in public code. Review threat model, eligibility, cost cap, and separate production resources before any deployment. Do not reuse the pilot database for production or remove origin restrictions to enable public enrollment. Notifications are best effort; native calendar alerts remain the fallback.

## Owner-controlled release and recovery

1. Confirm backup, release scope, outstanding compatibility checks, actual branch protection and free plan.
2. Review draft PR, diff and expected release commit; obtain explicit owner approval to merge/deploy.
3. Verify Pages build and existing-origin calendar migration without erasing legacy data; test no unexpected production network traffic.
4. If a regression occurs, use ROLLBACK.md and an approved reverting PR (no force push or data deletion).
5. Monitor usage/alerts; do not upgrade to a paid plan without separate approval.
