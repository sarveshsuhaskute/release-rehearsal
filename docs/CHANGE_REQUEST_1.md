# Change request 1: check what a migration does to a busy, large database

| | |
|---|---|
| Date | 24 December 2026 |
| Origin | Rehearsal of a real release, [RESULT.md](../real-world/umami/RESULT.md) |
| Status | done in version 1.1.0 |

## 1. Why

The tool answers: "does every mixed state work?" It says nothing about the moment *in which* a migration runs. Four of the five user reports about the Umami upgrade were about exactly this moment:

| Report | Cause |
|---|---|
| #3462 | the migration and the running old version blocked each other (deadlock) |
| #3428, #3408 | the migration touched every row of a large table and took too long |
| #3399 | the migration failed because of a view that only existed on the user's database |

## 2. Requirements

| ID | Requirement |
|---|---|
| FR-24 | For each migration, report which tables it locks, against what (reads, writes), and whether it touches every row while it holds the lock. |
| FR-25 | Find out whether a migration and a query of the running app can block each other, and prove it by making the deadlock happen on a test database. |
| FR-26 | Report the result without changing the meaning of "safe". A `--strict` option turns a proven deadlock into exit code 1. |
| NFR-10 | The check gives the same findings every time. It must not depend on lucky timing, so findings are based on locks and touched rows, not on seconds. |

## 3. Effect on the project

| Part | Change |
|---|---|
| `postgres.ts` | record the queries that the app sends during its normal tests |
| `migration-check.ts` (new) | fill tables with more rows, run the migration statement by statement, read its locks, provoke deadlocks |
| `engine.ts`, `types.ts` | run the check, add its result to the report |
| command line, dashboard | show the result |
| Search, combinations, benchmark scores | no change. The check runs after them |

**Alternatives that were considered.** (a) Send traffic while the migration runs and hope that something happens: rejected, because the result would depend on timing. (b) Only read the SQL text: rejected, because PostgreSQL itself knows the locks better than a parser.

## 4. Expected result, written before the code

- **Umami, migration 09:** a deadlock with a query of the old version that reads `session` and `website_event` together. All rows of `website_event` are touched while the table is locked.
- **Umami, migrations 08 and 10:** nothing to report, apart from short locks. They only add empty columns.
- **Umami, the extra view:** not found with the normal schema, because the view is not in it. If the view is added to the rehearsed schema, the migration fails and the tool says why. The advice is to rehearse with a copy of the real schema.
- **Benchmark:** warnings for some releases that are labelled "safe". The label is about mixed states, so this is no contradiction. For example, case-18 copies a column in the same step that adds it.

## 5. Actual result

Sections 1 to 4 were not changed after the code was written, except for the status.

| Expected | Actual |
|---|---|
| Umami 09: deadlock with a query on `session` and `website_event` | yes, with the query of the visitor page |
| Umami 09: all rows of `website_event` touched under a lock | yes; also `session` |
| Umami 08 and 10: nothing | yes, no finding |
| Umami with an extra view: the migration fails with the reason | yes, with a view that was rebuilt from the error message |
| case-18: warning, although its mixed states are safe | yes |

**Not expected:** the check also criticised the fix that the tool itself generates for renamed columns, because it copied all rows while the table was locked. The generated fix now copies them in a separate step.
