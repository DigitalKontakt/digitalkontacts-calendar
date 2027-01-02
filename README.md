# DigitalKontacts 2.1 — Review build

Open index.html in a full desktop browser (Chrome, Edge, Firefox or Safari). No packages, server, or login needed. For a mobile test, host the file on an isolated HTTPS test origin; iOS Files previews may not execute JavaScript.

## Data safety
- Original key: digitalkontacts_multi_year_v2. New key: digitalkontacts_worklife_v3. The first load on the original origin copies valid legacy data into the new key without deleting or overwriting the original.
- On another origin, export a JSON backup from v1 and import it into v2 via Settings. Back up before upgrading or restoring.
- Legacy events before today's date are treated as completed; current/future events are treated as approved so existing balance commitments are preserved. Statuses are user-editable.
- Each calendar year uses the original default allowance unless an individual year is configured. Carryover is manual; balances reflect completed and reserved (planned/requested/approved) leave, excluding denied.
- Calendar entries remain browser-local; there is no employer approval system or public account login. Background push is restricted to the owner-private notification pilot. Calendar alerts depend on the receiving calendar app. Holiday templates need employer/school verification.
- Migration is intentionally one-way. Old app data is unchanged, and new changes do not sync back to v1.
- If browser storage fails, a visible warning appears; export a backup before closing.

## Audit
Both files in the original GitHub repository were reviewed. Main at 3207cd90fec2e9c80c86de5b42697ccaf5752338 has not been changed. The upgrade is isolated on development/digitalkontacts-2. The GitHub Pages website has not been changed. A separate owner-private review site is available for browser testing.

Fixed: cross-year deductions, unsafe HTML interpolation, tab visibility, missing edit/delete recovery, invalid backup structure, hardcoded export alarm and basic ICS escaping/DTSTAMP/end date/folding, storage warnings, and mobile-responsive layout.
Added: weekly and repeating on/off schedule, annual override and carryover, discretionary approval statuses, date-range planner, family/personal/overtime/shift entries, report chart, theme preferences, searchable agenda, calendar export and device notification controls.

## Validation
Run node core-test.cjs for core assertions (Node 22+). Manual browser checks completed for create/edit/delete/undo, year isolation, five-day plan, persistence, reports, safe rendering and dark/light appearance. The local automated Chromium binary was missing; real mobile viewport testing and native calendar and device notification testing still require a device. test.cjs is an optional Playwright browser test (run from the project directory with Playwright and a compatible Chromium installed; set CHROMIUM_PATH if using a system browser). It was not completed in this environment.

## Release checklist
1. Work exclusively on development/digitalkontacts-2.
2. Review the draft pull request and test the migration before release.
3. Review on a phone and desktop; test restore with a real backup copy, verify exports in Apple/Google/Outlook calendars, and inspect GitHub Pages deployment configuration.
4. No merge or live publication without Kenny's express approval.

## Release safety
See [rollback runbook](ROLLBACK.md) for the verified original recovery point, user backup instructions, deployment approval gate, and post-rollback data reconciliation. See [changelog](CHANGELOG.md) for version history. The recovery branch is intentionally unchanged.

## 2.1 notification review
- SMS sharing is removed. Push notifications opens device permission and a test notification. On iOS, install the HTTPS site using Safari Add to Home Screen before requesting notifications. Backup/restore if the installed app uses separate browser storage.
- The manifest and service worker provide installation and notification receipt. The isolated development backend supports scheduled push only for opted-in registered devices on the owner-private origin. Elsewhere, automatic push remains unavailable; calendar export is the fallback. No paid service is enabled.
- Run `node push-test.cjs` to verify permission gating and the notification request using simulated browser APIs; The owner confirmed actual iPhone delivery, scheduling, rescheduling, cancellation, reconnection, and backup restoration in the private pilot. Current Android and desktop compatibility checks remain pending.

## Release readiness

Do not merge or deploy production until owner approval. The private pilot is not a public notification service. A calendar-only release can be reviewed separately; public automatic push requires a separate authorization, privacy, capacity and operational design. See [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) for acceptance criteria. All six automated test suites passed after the latest copy correction. A fresh desktop/mobile browser preview could not run in the current environment; visual compatibility remains unverified.
