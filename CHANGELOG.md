# Changelog

## 1.1.0 (24 December 2026)

**New**
- Migration check: which tables a migration locks, whether it goes through all rows meanwhile, and a proven deadlock with a query of the app ([change request 1](docs/CHANGE_REQUEST_1.md)).
- `rehearse migrations <config>` runs only this check. `run --strict` answers 1 when a deadlock was proven.
- Elements can be named by a CSS selector.

**Changed**
- Generated fixes copy existing rows in a step of their own, so that the table is not locked meanwhile.
- After opening a page, the tool waits until it is idle.
- With several failed requests at once, the same one is always named as the cause.
- Clearer message for status 405. Ids, times and tokens are no longer named as a cause.

**Quality**
- Linter and minimum code coverage are part of the checks.
- Rehearsal of a real release: Umami 2.17.0 to 2.18.0.

## 1.0.0 (24 December 2026)

First complete version: rehearsal of mixed states, stale-tab and data tests, evidence, safe-order search, rollback check, fixes, command line, dashboard, benchmark.
