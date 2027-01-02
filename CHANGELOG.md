# Changelog

## 2.1 — Private notification pilot (not released)
- iPhone pilot registration and optional calendar-event push reminders, with background delivery, editing and cancellation confirmed by Kenny.
- Opaque reminder IDs, generic push payloads, bounded schedules and retries, no paid SMS service.
- Phase 5: compact atomic schedule reconciliation and safer expired-subscription cleanup; synthetic regression tests and release/rollback gates.
- The owner confirmed development deployment, offline recovery, and backup restore on iPhone. Phase 6: clarify automatic push availability outside the private pilot and prepare release acceptance gates.
- Remaining: Android/desktop compatibility, branch protection and quota verification, production authorization design and owner approval. Push is best effort.

## 2.0 — Draft review (not released)
- Responsive Work & Life Planner, calendar, agenda, vacation planner, annual reports and settings.
- Separate annual allowances and carryover, rotating or weekly work schedules, event statuses, edit/delete/undo, additional categories and calendar exports.
- Legacy data migration keeps v1 storage intact; validates backups, handles invalid data and displays storage failure warnings.
- Release safety: original commit anchored on recovery/v1-stable, rollback runbook, and automated data isolation/recovery regression tests.
- Known limitations: no cross-device sync, automatic accrual, background push or automatic merge of data edited in v1 during rollback. Native mobile and calendar integrations require device testing.

## 1.0 — Original stable baseline
- Original Gemini calendar with PTO, sick time, holiday entries, upcoming reminders, JSON backup and calendar exports.
- Baseline commit: 3207cd90fec2e9c80c86de5b42697ccaf5752338.
