# Test plan and results

## 1. Goal
Show that the tool gives correct answers, explains them honestly, and leaves nothing behind.

## 2. Levels

| Level | What | Where | Speed |
|---|---|---|---|
| Type check | strict TypeScript for all code, including tests and benchmark | `tsc -p .` | seconds |
| Unit | config, state model, search, causes, fixes, scoring | `packages/core/test/unit`, `benchmark/scoring.test.ts` | seconds |
| Integration | real PostgreSQL, browser and small test apps | `packages/core/test/integration` | minutes |
| End to end | the command line and the dashboard with the clinic releases | `packages/cli/test/e2e` | minutes |
| Benchmark | 18 releases with known answers | `benchmark` | up to half an hour |

Run everything except the benchmark with `npm test`.

## 3. Main test cases

| ID | Test | Expected |
|---|---|---|
| T-1 | Config with missing folders, wrong names, bad YAML, bad order | all problems listed by name, exit code 2 |
| T-2 | Count states, combinations and checks for 2 migrations | 27 states, 12 combinations, 24 data checks |
| T-3 | Search on a graph where everything works | an order of length migrations + 4, not all combinations tested |
| T-4 | Graphs where **no** safe order exists: versions that cannot talk, only the data check fails, first or last state broken | no order, and a complete proof |
| T-5 | 400 random graphs, compared with breadth-first search and with trying every order | all three agree; every blocked step has a failed check |
| T-6 | Almost everything broken | the search stops after a few checks |
| T-7 | Renamed column | "broken", with screenshot, request, response, log, database error and cause |
| T-8 | Field silently ignored by the server | cause says "silent data loss", although every answer was successful |
| T-9 | Failure that happens only once | "flaky", not "broken" |
| T-10 | Codes in a list change while a page is open | only the stale-tab test fails |
| T-11 | Old and new backend write different columns | only the data checks fail, in both directions |
| T-12 | Backend that stops at start-up | cause quotes the log |
| T-13 | Ctrl+C, kill, `kill -9`, unexpected error during a run | no process and no database left |
| T-14 | Rename in database and API | fix is written into a copy, verified; the original has the same checksums as before |
| T-15 | New required column | advice only, no "verified" label |
| T-16 | Adapter code | both names accepted and returned; other routes untouched |
| T-17 | Causes for each kind of evidence, and for no evidence | the right sentence, or "cause unknown" |
| T-18 | Command line: help, wrong use, safe release, phone to mobile, replay | exit codes 0, 1 and 2 as specified |
| T-19 | Dashboard: run by keyboard, live progress, failure page, replay, before and after | works, no errors in the page |
| T-20 | Dashboard: request from another website, path tricks | refused |
| T-21 | Benchmark: only the scorer reads the answers; scoring rules | as described |

