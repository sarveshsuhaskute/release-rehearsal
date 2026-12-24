# Process model and risk plan

## 1. Process model: incremental development

The work was planned as eight increments that build on each other. The commits do not match them one to one: some increments were committed together.

| Increment | Result | Commit |
|---|---|---|
| 1 | Config validation, state model, clinic demo app | `1e24093` |
| 2 | Runner, scenarios, evidence | `b602089` |
| 3 | Stale-tab and cross-version data tests | `b602089`, together with 2 |
| 4 | Safe-order search, exhaustive mode, rollback check | `b0351b6` (first engine code already in `b602089`) |
| 5 | Fix suggester | `b0351b6`, together with 4 |
| 6 | Command line and dashboard | `b0351b6`, together with 4 and 5 |
| 7 | 18 benchmark releases and scoring | `06061bd`, `48efe7a`, results in `4e0d682` |
| 8 | Documents and final check | `06061bd`, `4e0d682`, `19d6e19` |

**What this process did not have.** The commits of these eight increments were all made in one night, between 01:55 and 03:12 on 24 December 2026. There was no schedule with effort estimates, no issue tracker, no review by a second person and no feedback from users between increments. The feedback came only from tests and measurements. For example, the first benchmark runs led to a new search algorithm (`06061bd`) and to parallel checks (`48efe7a`).

**Why incremental?** The requirements were known at the start, but it was not known whether running many app versions in real browsers would be fast and reliable enough. The incremental model puts such risky parts early (runner in increment 2) and gives feedback after every step.

**Why not waterfall?** Testing at the end would have found the main risk, slow or unreliable runs, too late.

**Why not Scrum?** Scrum is made for a team with roles and meetings. This is a one-person project. Some habits were kept: small steps, a visible progress list (`PROGRESS.md`) and a record of decisions (`DECISIONS.md`).

**After the eight increments.** On the morning of the same day the process description was corrected, coverage was measured, and a real release was rehearsed. For the real release the order was: read the code, commit the expected result (`5e130c5`), run, compare. The runs led to three changes in the tool, listed in [RESULT.md](../real-world/umami/RESULT.md).

**Automatic tests on a server** were added last. Since 24 December 2026, every push of code to GitHub runs all tests on Linux and macOS. During the increments there was no such check.

**Change request 1.** The comparison with real user reports showed that the tool missed problems that happen *while* a migration runs. This was handled as a formal change: request with effects and alternatives ([CHANGE_REQUEST_1.md](CHANGE_REQUEST_1.md)), new requirements FR-24 to FR-26, design, code, tests, and a new run on the same release. The expected result was committed (`f93155d`) before the code (`0f44f84`).

## 2. Risk plan

Chance and effect: 1 = low, 3 = high. Score = chance × effect.

| ID | Risk | Chance | Effect | Score | How it is reduced | What happened |
|---|---|---|---|---|---|---|
| R1 | Processes or databases stay behind after a crash | 3 | 3 | 9 | Watchdog process, signal handlers, private server folder; tests with Ctrl+C, kill, `kill -9` and a thrown error | All four tests pass |
| R2 | Slow computer makes good releases look broken | 3 | 3 | 9 | Long time limits, early stop only when the page has settled, two reruns, "flaky" label | Happened once during development on an overloaded computer; the rule was made stricter |
| R3 | Too many combinations to test | 2 | 2 | 4 | Smart search, template databases, parallel runs | The first search saved nothing in one case and was replaced; see the benchmark for the result |
| R4 | Tool reports a wrong cause | 2 | 3 | 6 | Rules only repeat facts from the evidence; otherwise "cause unknown" | Unit tests for each rule |
| R5 | A generated fix is wrong | 2 | 3 | 6 | Work on a copy; "verified" only after a second rehearsal | Both kinds of fix are rehearsed |
| R6 | The search has a bug | 2 | 3 | 6 | Compare with two other methods on 400 random graphs; exhaustive mode | All agree |
| R7 | Benchmark is too kind to the tool | 3 | 2 | 6 | Answers in a separate file, written before the first run; a bug counts only if the right check is named; limits stated openly | Partly reduced by rehearsing one real release with a prediction that was committed first. It was chosen by hand, so this stays the main weakness |
| R8 | No PostgreSQL on the computer | 2 | 3 | 6 | Fall back to the embedded-postgres package | Used on the development computer |
| R9 | Another website starts code through the dashboard | 1 | 3 | 3 | Local address only, Host check, special header | Covered by a test |
| R11 | The tool is checked only by its author | 3 | 3 | 9 | A user test is prepared ([USER_TEST.md](USER_TEST.md)) | **Open.** No user has tried it yet |
| R10 | Work is interrupted | 2 | 2 | 4 | `PROGRESS.md` and local commits | Not interrupted. Commits were less frequent than planned: seven for eight increments, some of them combined |
