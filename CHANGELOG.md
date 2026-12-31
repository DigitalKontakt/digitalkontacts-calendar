# Changelog

## 2.0 — Draft review (not released)
- Responsive Work & Life Planner, calendar, agenda, vacation planner, annual reports and settings.
- Separate annual allowances and carryover, rotating or weekly work schedules, event statuses, edit/delete/undo, additional categories and calendar exports.
- Legacy data migration keeps v1 storage intact; validates backups, handles invalid data and displays storage failure warnings.
- Release safety: original commit anchored on recovery/v1-stable, rollback runbook, and automated data isolation/recovery regression tests.
- Known limitations: no cross-device sync, automatic accrual, background push or automatic merge of data edited in v1 during rollback. Native mobile and calendar integrations require device testing.

## 1.0 — Original stable baseline
- Original Gemini calendar with PTO, sick time, holiday entries, upcoming reminders, JSON backup and calendar exports.
- Baseline commit: 3207cd90fec2e9c80c86de5b42697ccaf5752338.
