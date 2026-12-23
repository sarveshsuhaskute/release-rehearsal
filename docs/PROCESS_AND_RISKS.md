# Process model and risk plan

## 1. Process model: incremental development

The project was built in eight increments. Each increment ended with working, tested software and a local commit.

| Increment | Result |
|---|---|
| 1 | Config validation, state model, clinic demo app |
| 2 | Runner, scenarios, evidence |
| 3 | Stale-tab and cross-version data tests |
| 4 | Safe-order search, exhaustive mode, rollback check |
| 5 | Fix suggester |
| 6 | Command line and dashboard |
| 7 | 18 benchmark releases and scoring |
| 8 | Documents and final check |

**Why incremental?** The requirements were known at the start, but it was not known whether running many app versions in real browsers would be fast and reliable enough. The incremental model puts such risky parts early (runner in increment 2) and gives feedback after every step.

**Why not waterfall?** Testing at the end would have found the main risk, slow or unreliable runs, too late.

**Why not Scrum?** Scrum is made for a team with roles and meetings. This is a one-person project. Some habits were kept: small steps, a visible progress list (`PROGRESS.md`) and a record of decisions (`DECISIONS.md`).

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
| R7 | Benchmark is too kind to the tool | 3 | 2 | 6 | Answers in a separate file, written before the first run; a bug counts only if the right check is named; limits stated openly | Remains the main weakness, see report |
| R8 | No PostgreSQL on the computer | 2 | 3 | 6 | Fall back to the embedded-postgres package | Used on the development computer |
| R9 | Another website starts code through the dashboard | 1 | 3 | 3 | Local address only, Host check, special header | Covered by a test |
| R10 | Work is interrupted | 2 | 2 | 4 | Commits per phase, `PROGRESS.md` | Not needed |
