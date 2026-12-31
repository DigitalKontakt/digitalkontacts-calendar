# Release safety and rollback runbook

## Verified recovery point

- Repository: DigitalKontakt/digitalkontacts-calendar
- Original working version: commit `3207cd90fec2e9c80c86de5b42697ccaf5752338`
- Recovery branch: [recovery/v1-stable](https://github.com/DigitalKontakt/digitalkontacts-calendar/tree/recovery/v1-stable)
- Original index.html blob: `5f2b6124c252505f5dc29f504faa2de009da8dff` (verified against main)
- Development: [development/digitalkontacts-2](https://github.com/DigitalKontakt/digitalkontacts-calendar/tree/development/digitalkontacts-2)
- [Draft review PR #1](https://github.com/DigitalKontakt/digitalkontacts-calendar/pull/1)
- [Separate private review site](https://digitalkontacts-2-private-review.diligentjuice256.chatgpt.site)

Keep the recovery branch pointing to the original commit. A branch is a movable pointer, so the full commit SHA above is the authoritative recovery point. No release tag was created (the connected GitHub interface does not expose tag creation); create a v1.0 release tag later if desired. Never force-push main.

## Pre-release checklist

- [x] Preserve original commit and verify recovery HTML against main.
- [x] Run regression tests with synthetic backups; verify original storage key is not modified.
- [x] Confirm year isolation, carryover, denied-event exclusion, backup validation, corrupt-storage preservation and storage failure warnings.
- [x] Confirm draft PR is separate from main.
- [ ] Test actual iPhone, including event editing and planner; confirm desktop and Android behavior where available.
- [ ] Import the review build's .ics into Apple Calendar and Google Calendar, check date, alarm lead and time zones, and check the push-notification replacement (SMS removed).
- [ ] Test restoring a non-sensitive real-format backup on the private review site. Never use real coworker data in shared test environments.
- [ ] Confirm GitHub Pages source branch and deployment activity before release.
- [ ] Notify coworkers to download a JSON backup from their current app before upgrading.
- [ ] Receive Kenny's explicit approval to merge and release. Record the release commit and deployment verification.

## User backup instructions (before upgrade or rollback)

1. On the existing site, open Settings & Backup (v1) or Settings > Data & privacy (2.0).
2. Download a JSON backup. Save it to Files or another secure location. Keep it private: it contains personal schedule notes.
3. Do not clear Safari website data, delete the app, or switch browsers expecting calendars to follow.
4. The test site and live GitHub site are different browser origins; each has separate data. Export/import deliberately when moving a calendar.

## What happens to data

V1 reads `digitalkontacts_multi_year_v2`. V2 reads `digitalkontacts_worklife_v3`, and on first load copies valid v1 data into that key. V1 data is not overwritten. A code rollback changes the interface, NOT the data stored by each user.

- V1 displays its original snapshot, plus any later v1 edits. New 2.0 events remain in the 2.0 key but won't appear in v1.
- V2 data is retained on the same browser and origin unless the user clears storage, restores a different backup, or resets the app. Export the 2.0 backup before rolling back if possible.
- When re-upgrading, 2.0 uses its prior 2.0 key if it exists. **Edits made in v1 during a rollback are not automatically merged.** Before resuming 2.0, export both versions and manually reconcile any changes made during the rollback (or recover the staged entries with support). Never import 2.0 backup directly into v1: it does not support the new fields, and v1 has known unsafe note rendering.
- If storage is unavailable or corrupt, 2.0 warns the user and avoids overwriting unreadable data. Download the in-memory backup before closing and preserve the original backup. A valid backup restore replaces existing 2.0 data after confirmation.

## Rollback decision and execution (only after an actual approved release)

Use rollback for a major regression (app cannot load, incorrect balance calculation, data cannot be restored, or a serious usability issue). If the problem is security-related, assess whether the original version reintroduces known vulnerabilities before restoring it; a targeted forward fix or temporarily disabling access may be safer.

1. Record the broken release commit, symptoms, affected users, and current GitHub Pages deployment.
2. If feasible, have affected people download their 2.0 JSON backups; do not collect their personal files in GitHub.
3. Prefer a small corrective PR if safe and quick. Otherwise create a new **rollback branch** from current `main` and restore `index.html` and `README.md` from the exact original commit (or revert the approved 2.0 merge via GitHub's Revert PR flow if that is compatible with later commits). Review the diff. Do not reset history or force-push.
4. Obtain Kenny's explicit approval before merging the rollback PR into main or changing any live deployment.
5. Verify the Pages deployment completed, open the live URL in a clean browser, confirm calendar loads, and verify a non-sensitive test calendar and backup. Ask affected users to check their original entries; preserve their 2.0 backups.
6. Fix the regression on the development branch, repeat tests, reconcile data changes made during the rollback and obtain explicit approval before re-release.

## Local validation

Run `node core-test.cjs` from repository root with Node 22+. Tests use synthetic data in isolated VM contexts. Desktop interaction checks were performed in a cloud browser; native iPhone/calendar integrations and actual production deployment are not verified by these tests. Kenny separately confirmed the development iPhone push delivery, reschedule and cancellation flows.

## Notification pilot release gate

- [x] Kenny confirmed iPhone registration, real background push, calendar-event reminder, rescheduling and cancellation.
- [x] Automated synthetic tests for offline cancellation, time calculations, backup compatibility, device isolation, retry timing, expired/renewed subscriptions and duplicate suppression after successful delivery.
- [ ] Verify the latest hardened development Worker deploy and repeat one short locked-screen reminder on iPhone.
- [ ] Verify offline edits/reconnection and a synthetic backup export/restore on a real device; test Android/desktop where available.
- [ ] Verify the Cloudflare Free plan, quota dashboard and GitHub branch protection settings (availability depends on repository visibility and plan). No plan upgrade is authorized.
- [ ] Address remaining best-effort push limits and design separate production authentication before any public rollout; receive explicit approval.

Do not change main or production. The development Worker and D1 binding are isolated. For a development-only backend regression, revert the specific change on the development branch, verify deployment, and keep the schema intact. If delivery is unsafe, disable the existing development cron and verify that it is stopped. Never roll back a D1 database without examining the risk of replaying canceled or delivered reminders.
