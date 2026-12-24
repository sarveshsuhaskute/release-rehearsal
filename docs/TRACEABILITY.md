# Traceability: requirement → design → code → test

Paths are shortened: `core` = `packages/core/src`, `cli` = `packages/cli/src`, `ui` = `packages/dashboard/src`. Tests: `core-test` = `packages/core/test`, `cli-test` = `packages/cli/test`. Design sections are in [DESIGN.md](DESIGN.md).

| Requirement | Design | Code | Test |
|---|---|---|---|
| FR-1 read config | 2 | `core/config.ts` | `core-test/unit/config.test.ts`: accepts a complete file |
| FR-2 validate config | 2 | `core/config.ts` | `config.test.ts`: all rejection tests; `cli-test/e2e/cli.test.ts`: answers 2 |
| FR-3 named folders, warning | 9.8 | `cli/main.ts` (`warnAboutCode`), `ui/main.tsx` | `cli.test.ts`: answers 0 and writes JSON (checks the warning) |
| FR-4 scenarios, page and data | 9.1 | `core/steps.ts` | `core-test/integration/session.test.ts`: silent data loss, page that redirects; `config.test.ts`: CSS selector; rehearsal of Umami (`real-world/umami`) |
| FR-5 free ports, clean database | 9.4 | `core/processes.ts`, `core/postgres.ts`, `core/session.ts` | `session.test.ts`: passes on a healthy release (checks the inventory) |
| FR-6 clean-up | 9.3 | `core/watchdog.mjs`, `core/processes.ts`, `core/session.ts` | `core-test/integration/cleanup.test.ts`: four ways to stop |
| FR-7 stale tab | 5, 9.1 | `core/session.ts` (`#trial`) | `session.test.ts`: stale tab |
| FR-8 data in both directions | 9.1 | `core/model.ts` (`checksFor`), `core/session.ts` | `session.test.ts`: cross-version data |
| FR-9 evidence | 6 | `core/session.ts`, `core/gateway.ts` | `session.test.ts`: complete evidence |
| FR-10 cause | 9.5 | `core/cause.ts`, `core/diff.ts` | `core-test/unit/cause.test.ts` |
| FR-11 safe order or proof | 9.2 | `core/search.ts` | `core-test/unit/search.test.ts` |
| FR-12 smart mode | 9.2 | `core/engine.ts` (`Ledger`), `core/search.ts` | `search.test.ts`; `core-test/integration/engine.test.ts`: fewer combinations |
| FR-13 exhaustive mode | 9.2 | `core/engine.ts` (`compareModes`) | `engine.test.ts`: both modes agree; benchmark, 18 releases |
| FR-14 column rename fix | 9.6 | `core/fix.ts` (`expandSql`, `contractSql`) | `core-test/unit/fix.test.ts`; `core-test/integration/fix.test.ts` |
| FR-15 API adapter | 9.6 | `core/fix.ts` (`adapterSource`, `installAdapter`) | `unit/fix.test.ts`: the Express adapter |
| FR-16 copy, rehearse, verified | 6, 9.6 | `core/engine.ts` (`rehearse`), `core/fix.ts` (`buildCodeFix`) | `integration/fix.test.ts`: leaves the original alone |
| FR-17 advice | 9.6 | `core/fix.ts` (`buildAdvice`) | `integration/fix.test.ts`: gives advice |
| FR-18 rollback limit | 6 | `core/engine.ts` (`checkRollback`) | `engine.test.ts`: step after which rollback is unsafe |
| FR-19 flaky | 9.1 | `core/session.ts` (`trialWithReruns`) | `session.test.ts`: flaky, not broken |
| FR-20 command line | 2 | `cli/main.ts`, `cli/format.ts`, `core/replay.ts` | `cli.test.ts` |
| FR-21 dashboard | 2 | `cli/ui-server.ts`, `ui/*` | `cli-test/e2e/dashboard.test.ts` |
| FR-22 assumptions shown | 9.2 | `core/engine.ts` (`ASSUMPTIONS`) | `cli.test.ts` and `dashboard.test.ts` look for the text |
| FR-23 benchmark | 2 | `benchmark/run.ts`, `benchmark/score.ts`, `demo/cases` | `benchmark/scoring.test.ts` |
| FR-24 locks and rows | 9.7 | `core/migration-check.ts` (`profile`, `longLocks`, `enlarge`) | `core-test/integration/migration-check.test.ts`: quick change, all rows changed, rewritten table |
| FR-25 proven deadlock | 9.7 | `core/migration-check.ts` (`collide`, `findDeadlocks`), `core/postgres.ts` (`parseQueries`) | `migration-check.test.ts`: proves a deadlock, reports none; `core-test/unit/migration-check.test.ts` |
| FR-26 separate result, `--strict`, `migrations` | 9.7 | `core/engine.ts`, `cli/main.ts`, `cli/format.ts`, `ui/parts.tsx` (`Migrations`) | `cli.test.ts`: checks only the migrations; `cli-test/unit/format.test.ts` |
| NFR-1 repeatable | 9.2, 9.5 | no random choice in `core` | `integration/fix.test.ts`: replay gives the same cause |
| NFR-2 free and local | 8 | `core/postgres.ts` (`findPrograms`) | whole test suite runs without Docker |
| NFR-3 isolated | 9.4, 9.6 | `core/postgres.ts`, `core/fix.ts` | `integration/fix.test.ts` (checksums of the original) |
| NFR-4 safe dashboard | 9.8 | `cli/ui-server.ts` | `dashboard.test.ts`: refuses other websites |
| NFR-5 accessible | 2 | `ui/parts.tsx`, `ui/style.css` | `dashboard.test.ts`: by keyboard, words in cells; checked by eye |
| NFR-6 efficient | 9.2 | `core/search.ts` | `engine.test.ts`; benchmark |
| NFR-7 busy computer | 9.1 | `core/steps.ts` (`until`) | benchmark: false alarms and flaky checks |
| NFR-8 maintainable | 2 | whole project | `npm test` includes the type check and the linter; `npm run test:coverage` fails below a fixed coverage |
| NFR-9 honest | 9.5, 9.6 | `core/cause.ts`, `core/engine.ts` | `cause.test.ts`: cause unknown; `scoring.test.ts`: only the scorer reads the answers |
| NFR-10 no luck involved | 9.7 | `core/migration-check.ts` | `migration-check.test.ts`: the deadlock is proven three times in a row |
