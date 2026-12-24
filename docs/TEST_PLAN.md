# Test plan and results

## 1. Goal
Show that the tool gives correct answers, explains them honestly, and leaves nothing behind.

## 2. Levels

| Level | What | Where | Speed |
|---|---|---|---|
| Type check | strict TypeScript for all code, including tests and benchmark | `tsc -p .` | seconds |
| Linter | common mistakes in all code | `oxlint` | seconds |
| Unit | config, state model, search, causes, fixes, scoring, text reports, wrong use | `packages/*/test/unit`, `benchmark/scoring.test.ts` | seconds |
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
| T-22 | A page that sends the user on right after loading; elements named by CSS selector; ids and times that differ in every run | followed; found; not named as a cause |
| T-23 | Migrations: a quick change; all rows changed under a lock; the same in two steps; a rewritten table; an index | findings only where they belong |
| T-24 | Two tables locked in opposite order by a migration and a query of the app | deadlock proven, three times out of three |
| T-25 | Same order, only one table, or a backend that is not running yet | no deadlock reported |
| T-26 | Text reports and wrong use of every command, called directly | right words, exit code 2 |

## 4. Results

Version 1.1.0, run with `npm run test:coverage` on 24 December 2026 on an Apple M3 Pro with Node 24. The full output is in [test-results.txt](test-results.txt).

| Level | Test files | Tests | Passed | Failed | Skipped |
|---|---|---|---|---|---|
| Unit | 10 | 65 | 65 | 0 | 0 |
| Integration | 5 | 25 | 25 | 0 | 0 |
| End to end | 2 | 9 | 9 | 0 | 0 |
| **All** | **17** | **99** | **99** | **0** | **0** |

Time: 157 seconds. The type check and the linter pass without errors.

The benchmark results are in the [report](REPORT.md), section 4: 12 of 12 planted bugs caught, 0 of 6 false alarms.

### Tests on GitHub

The first automatic run on GitHub was on 24 December 2026, for commit `9e70630`. The type check, the linter and all tests passed on both systems without any change to the code.

| System | PostgreSQL | Tests passed | Time of the tests |
|---|---|---|---|
| Ubuntu Linux | 18.7, installed on the machine | 99 of 99 | 265 s |
| macOS | 18.7, from the npm package | 99 of 99 | 231 s |

The Linux run also shows that the tool works with a PostgreSQL that is already installed. The development computer has none, so this had not been tested before.

### Code coverage

| Part | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| Engine (`packages/core/src`) | 93.9 % | 82.5 % | 92.0 % | 96.7 % |
| of this, the migration check | 96.7 % | 89.4 % | 94.1 % | 99.4 % |
| Command line and dashboard server (`packages/cli/src`) | 79.1 % | 63.4 % | 78.7 % | 82.2 % |
| Benchmark scoring and charts | 90.3 % | 87.5 % | 100 % | 88.7 % |
| **All measured files** | **91.8 %** | **79.5 %** | **90.4 %** | **94.6 %** |

The run fails when coverage drops below 88 % of statements, 74 % of branches, 86 % of functions or 90 % of lines.

How to read this:
- The end-to-end tests start the command line in a separate process, which this measurement does not see. So `main.ts` is tested more than its 49 % suggests.
- The React pages, the watchdog process, `benchmark/run.ts` and `benchmark/score.ts` are not part of the measurement.
- Coverage says which lines ran, not whether their results are right.

### Problems found by testing during development

| Problem | Found by | Solution |
|---|---|---|
| The tool waited forever while closing | first trial run | keep the watchdog process referenced while waiting |
| A good fix was called "not verified" on an overloaded computer | integration test | wait for open requests and count probes, not only time |
| The keyboard focus jumped past the header when the dashboard opened | end-to-end test | move the focus only after following a link |
| The search tested all combinations when no safe order exists | benchmark | new search |
| Smart mode was slower than exhaustive mode | benchmark | run all checks of the planned order in parallel |
| `npm test` did not start although each group worked alone | full run | separate order for each group |
| Clicks were lost on pages that are drawn by the server; then a first fix failed on redirecting pages | rehearsal of a real release | wait until the page is idle, also after a redirect |
| The dashboard crashed when an old build met a new report | end-to-end test | build before testing; reports carry a format number |
| The named cause could differ between two runs when a page sends requests in parallel | second run of the benchmark releases | fixed order instead of "the last one" |
| The fix that the tool generates locked the table while copying all rows | the new migration check | copy the rows in a separate step |

### A real release
Umami 2.17.0 to 2.18.0 was rehearsed in smart and exhaustive mode. All 16 verdicts matched a prediction that was committed before the first run. The migration check of version 1.1.0 was then run on the same release and matched its prediction as well. See [RESULT.md](../real-world/umami/RESULT.md).

### Checked by eye
The dashboard was opened in a browser and checked with screenshots: overview, live progress, failure page, and before-and-after page.

## 5. What is not tested
- Windows and Intel Macs, and PostgreSQL versions other than 18.
- The example file for other projects (`examples/github-actions.yml`) has never run. The workflow of this project has.
- Real users. A test is prepared in [USER_TEST.md](USER_TEST.md), but nobody has taken it yet.
- Screen readers. Keyboard use and text labels are tested.
