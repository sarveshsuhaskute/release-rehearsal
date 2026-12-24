# ReleaseRehearsal: finding failures that only happen during a release

**Author:** Sarvesh Suhas Kute
**Course:** Software Engineering

## 1. Problem

Teams test the old version of an app and the new version of an app. During a release, however, parts of both run at the same time:

- old and new servers run side by side while they are replaced one by one,
- the database has already changed, or has not changed yet,
- users still have old pages open in their browsers.

Example: a release renames `phone` to `mobile`. All tests pass on both versions. A user with the old page still open presses Submit, the page sends `phone`, the new server expects `mobile`, and the request fails.

This project asks four questions:

1. Can the mixed states of a release be run and tested automatically?
2. Can a tool find a safe order of release steps, or show that none exists?
3. How many combinations have to be tested for this?
4. Can common problems be fixed automatically, and can the fix be proven by the same tests?

## 2. Related work

**Studies of upgrade failures.** Zhang et al. [1] studied 123 upgrade failures in eight distributed systems and built two tools, DUPTester and DUPChecker, that find incompatibilities between versions. Dumitraş and Narasimhan [2] grouped the causes of failed upgrades and point out that system states with mixed versions are hard to test. They avoid such states with an atomic upgrade. ReleaseRehearsal accepts that mixed states happen and tests them.

**Safe schema changes.** Rae et al. [3] describe how the F1 database at Google changes its schema while servers with different schema versions keep running. The change passes through in-between states that are compatible in pairs. The same idea is known to developers as *Parallel Change*, or expand, migrate and contract [4]. The automatic rename fix of this project follows this pattern. The tool pgroll [5] offers it for PostgreSQL: it serves an old and a new schema version at the same time.

**Compatibility checks between services.** Pact [6] checks contracts between a consumer and a provider. Its command `can-i-deploy` looks up in a table whether versions are compatible. Pact covers the API. ReleaseRehearsal also covers the database stage, the saved data, open pages, and the order of steps.

**Search.** The search uses the idea of lazy shortest-path search by Dellin and Srinivasa [7]: when checking a step is expensive, assume that it is fine and check it only when it lies on the best candidate path.

The author does not know of a tool that combines all these parts, but this was not searched systematically.

## 3. Method

### 3.1 Model
A *combination* is one frontend version, one backend version and one database stage. A *release state* is the set of live frontends, the set of live backends and one database stage. There are five steps: apply the next migration, start the new backend, retire the old backend, serve the new frontend, retire the old frontend. For *n* migrations there are 4(n + 1) combinations and 9(n + 1) states.

A state is safe if every live combination passes all scenarios and data written through one live backend is read correctly through the other live backend. An order is safe if all its states are safe.

### 3.2 Running a combination
Each scenario run gets a clean PostgreSQL database, copied from a prepared template, and its own backend process. A real browser (Chromium) opens the page of the chosen frontend. A gateway stands in for the load balancer: it decides which backend answers and records the traffic. The scenario checks the page and the saved row.

Two special runs exist. In the **stale-tab test**, the page is opened before the release and submitted after it has moved on. In the **data test**, one version writes and the other reads.

### 3.3 Search
The search assumes that untested checks are fine, takes the cheapest order, and tests the check whose failure would rule out the most orders. It stops when an order is fully tested, or when every order contains a failure. In the second case it reports a proof. Details are in [DESIGN.md](DESIGN.md), section 9.2.

### 3.4 Causes and fixes
Fixed rules turn the evidence into one sentence. For wrong values, the answer of the server is compared with the answer that the same page normally gets. Without a matching rule, the tool says "cause unknown".

Two fixes are generated: a column rename in small steps with a trigger, and an Express adapter for renamed API fields. They are written into a copy, and the copy is rehearsed again. Only a passed rehearsal earns the label "verified".

### 3.5 Benchmark
A small clinic app was built (React, Express, PostgreSQL). From it, 18 releases were made: 12 with one planted bug each, of 12 different kinds, and 6 without a release bug. Each release passes its normal tests on fully old and fully new; this is checked in every benchmark run. The correct answers were written by hand before the first run, in a file that only the scoring program reads. A bug counts as caught only if the tool names the check that the planted bug breaks.

The **baseline** is what many teams do: test fully old and fully new.

Each release was run in three modes, one after the other: baseline, smart, exhaustive.

## 4. Results

All numbers come from one benchmark run on 24 December 2026 (Indian time) on a MacBook with an Apple M3 Pro. The raw data is in `benchmark/results/raw`, the table in [results.csv](../benchmark/results/results.csv), the totals in [summary.json](../benchmark/results/summary.json).

> **I planted these bugs myself, in an app that I wrote myself. The results may not carry over to real projects.**

The tool was changed after this run (sections 4.7 and 4.8). All 18 releases were therefore rehearsed again in smart mode with version 1.1.0. Verdicts, tested combinations, safe orders and the status of the fixes were identical in all 18. In case-08, the sentence about the cause named a different one of two parallel answers. Both were correct, but the choice depended on which came first; it is now always the same. The times below are from the original run.

### 4.1 Bugs caught and false alarms

![Bugs caught and false alarms](../benchmark/results/detection.svg)

| | ReleaseRehearsal | Baseline (fully old and fully new) |
|---|---|---|
| Planted bugs caught | 12 of 12 | 0 of 12 |
| False alarms on safe releases | 0 of 6 | 0 of 6 |

The baseline result is not a surprise. The releases were built so that both pure versions pass, because this is the situation the tool is made for. The baseline shows that the planted bugs are invisible to normal testing. It does not show that normal testing is useless.

Two bugs show why the special tests are needed:

- **Changed enum value (case-07)** was found only by the stale-tab test. A freshly loaded old page gets the new codes and works.
- **Split name field (case-12)**: at the first database stage, both backends pass alone. Only the data test between them fails.

For all 76 failures found in smart mode, a rule could name the cause. No check was flaky.

### 4.2 Safe release orders

The tool answered "does a safe order exist?" correctly for all 18 releases. Smart and exhaustive mode agreed on all 18. Of the 12 releases with a bug, 5 only needed a different order. For the other 7, no safe order exists with the allowed steps.

### 4.3 Combinations tested

![Combinations tested](../benchmark/results/combinations.svg)

| | Smart | Exhaustive | Saved |
|---|---|---|---|
| 6 safe releases | 28 | 60 | 53 % |
| 12 releases with a bug | 76 | 100 | 24 % |
| All 18 releases | 104 | 160 | 35 % |
| Scenario runs, all releases | 719 | 1338 | 46 % |

Smart mode saves most when the planned order is safe and there are many migrations: 6 of 16 combinations for case-16. It saves little or nothing when no safe order exists, because a proof needs many failures. For four releases with a bug (04, 06, 09, 11) it tested everything.

### 4.4 Time

![Time per release](../benchmark/results/time.svg)

| | Baseline | Smart | Exhaustive |
|---|---|---|---|
| All 18 releases | 40.7 s | 235.3 s | 340.3 s |
| Average per release | 2.3 s | 13.1 s | 18.9 s |

Smart mode took 31 % less time in total. But for four releases (06, 10, 11, 12) it was *slower* than exhaustive mode. Exhaustive mode knows all checks at the start and runs them in parallel. The smart search has to wait for one answer before it can choose the next check. Other programs were running during the measurement, so the times are only a rough guide. Each release was timed once.

### 4.5 Fixes

![Suggested fixes](../benchmark/results/fixes.svg)

| Suggestion | Releases | Verified |
|---|---|---|
| Different order, no code change | 5 | 5 |
| Generated code change | 2 | 2 |
| Advice in words only | 5 | not tested |

Only two of the twelve bugs are of a kind that the tool can fix by changing code: a renamed column and a renamed API field. The example `phone-to-mobile` combines both and is also fixed and verified. It is not part of the benchmark.

### 4.6 The phone-to-mobile example

![A failure with its evidence](images/failure.png)

The old page was opened before the release and submitted afterwards. The picture shows the cause, what the user saw, and the request and response. The next picture compares the release before and after the generated fix.

![Before and after the fix](images/fix.png)

### 4.7 A real release: Umami 2.17.0 to 2.18.0

To see whether the tool also works on code that I did not write, one real release was rehearsed: Umami, an open-source web analytics app. Its code and migrations were not changed. The expected result was committed before the first run. The full account is in [RESULT.md](../real-world/umami/RESULT.md).

| | |
|---|---|
| Combinations that pass | 3 of 16: old version before and after migration 08, new version after all migrations |
| Planned order | unsafe; rollback is unsafe after migration 09 |
| Safe order | none; smart mode (8 of 16 combinations) and exhaustive mode agree |
| Verdicts expected before the run | 16 of 16 correct |
| Automatic fix | tried, tested, and correctly labelled as *not* sufficient |

**It found something I had missed.** I expected that an old page with the new backend would show an empty region. In fact the user is sent back to the login page, because the login check changed from GET to POST.

**Real users had trouble that the tool cannot find.** Of the five public reports about this upgrade that I looked at, only one is of a kind that the tool tests (a new server on an old database stage). The others were a database view that used a dropped column, a deadlock, and a migration that took too long on large tables.

This release was chosen because it looked risky. It shows that the tool can find and explain real problems. It does not show how often such problems occur, or how many are missed.

### 4.8 Learning from the misses: the migration check

The comparison with user reports showed a gap: version 1.0.0 did not look at the moment *in which* a migration runs. This was handled as a change request, with the expected result committed before the code ([CHANGE_REQUEST_1.md](CHANGE_REQUEST_1.md)).

Version 1.1.0 runs each migration statement by statement on tables with 5000 rows and asks PostgreSQL which locks it holds and which rows it touched. For deadlocks it stops the migration at the critical statement and lets a query that the app really sent run into the lock. The result does not depend on timing.

| Kind of problem reported by Umami users | Version 1.0.0 | Version 1.1.0 |
|---|---|---|
| New server on an old database | found | found |
| Deadlock between migration and running app | missed | found, and made to happen |
| Very slow migration under a lock | missed | found as a risk that grows with the table; no prediction of the time |
| View that only exists on the user's database | missed | missed, unless the real schema is used |

This is a repair of known misses, tested on the release that revealed them. It does not show how well the check works on other releases.

On the 18 benchmark releases, the check gave these findings:

![The migration check for case-18 in the dashboard](images/migrations.png)

| Finding | Releases |
|---|---|
| No finding | 02, 03, 11, 13, 14, 17 |
| Lock while all rows are read or changed | 01, 05, 07, 08, 10, 12, 16, 18 |
| Proven deadlock | none |
| No migrations | 04, 06, 09, 15 |

In 01, 05, 16, the first migration of 07 and the first migration of 10, the cause is an ordinary `CREATE INDEX`, which stops writing to the table while it runs.

The label "safe" of the benchmark is about mixed states, so a warning here is not a false alarm there. Whether each warning matters depends on the size of the table.

## 5. Discussion

**Question 1.** Mixed states can be run automatically. An average release took 13 seconds in smart mode, which is acceptable for a check on every pull request of a small app.

**Question 2.** On the 18 benchmark releases, the tool always gave the right answer, and on the real release it gave the answer that was expected from the source code. The answer is a proof about the *tested model*: it depends on the scenarios and on the allowed steps.

**Question 3.** About a third of the combinations could be left out. The saving grows with the number of migrations, but shrinks when the release is unsafe.

**Question 4.** Renames can be fixed and verified automatically. For most other bugs, the tool can only explain what kind of in-between version is needed.

### What changed because of measurements
The first search algorithm (A\*) tested every combination of case-01. It was replaced by the lazy search. After that, smart mode tested the states of the planned order one after the other and was often slower than exhaustive mode. Now it runs them in parallel. Both changes were made during benchmark runs that were stopped and thrown away. They concern speed. The planted bugs, the answers and the rules for a failure were not changed. The runs that had finished before gave the same verdicts.

## 6. Limits

**Of the evaluation**
- The author planted the bugs and wrote the tool. The bugs may fit the tool too well. This is the most important limit.
- One small app with 18 releases and one real release that was chosen by hand, three scenarios each, tiny data. A result of 12 of 12 on such a set does not mean that the tool finds every bug.
- Six safe releases are too few to state a false-alarm rate.
- Each release was timed once, on a computer that was also doing other work.
- Nobody except the author has used the tool. A user test is prepared but not carried out.

**Of the tool**
- It only finds what a scenario touches. Weak scenarios give a false feeling of safety.
- One frontend, one backend, one PostgreSQL database. API calls must share a path prefix.
- Old tabs are always opened at the very start of the release. Tabs opened in the middle, and new tabs that become stale when the database moves on, are not tested.
- Old and new pages with the *same* single backend are tested one by one. Data written by the old page and read by the new page is tested only while two backends are live.
- Data that the old version writes *before* a migration, and the migration then changes, is covered only by the seed data.
- The migration check assumes one transaction per migration, uses single queries of the app and not longer transactions, and cannot enlarge empty tables. It warns about long locks but does not predict how long they take. An UPDATE of all rows in a step of its own gives no warning, although it holds locks on the changed rows until it ends.
- Database objects that are missing in the rehearsed schema, such as views made by hand, are not noticed.
- The fix for a renamed column does not recreate indexes and constraints; it lists them.
- The adapter needs the line `app.use(express.json())` in the start file of the backend.
- The apps run with the rights of the user. The tool is not a sandbox.

## 7. Future work
- Rehearse many real releases, chosen by a fixed rule instead of by hand.
- Predict the running time of a migration from two or three table sizes.
- Include longer transactions of the app in the deadlock check.
- Test data that was written before a migration, and tabs opened at every step.
- Run several undecided checks in parallel in smart mode, to remove the cases where it is slower.
- More automatic fixes: NOT NULL columns, removed endpoints.
- Several backend services and message queues.
- Suggest scenarios from recorded traffic.

## 8. References

The bibliographic details of these sources were checked online on 24 December 2026. Of [1] to [3] and [7], the summaries above rely on abstracts and search results, not on reading the full papers.

1. Y. Zhang, J. Yang, Z. Jin, U. Sethi, K. Rodrigues, S. Lu, D. Yuan: *Understanding and Detecting Software Upgrade Failures in Distributed Systems.* SOSP 2021. https://doi.org/10.1145/3477132.3483577
2. T. Dumitraş, P. Narasimhan: *Why Do Upgrades Fail and What Can We Do about It? Toward Dependable, Online Upgrades in Enterprise Systems.* Middleware 2009, LNCS 5896, pp. 349–372. https://doi.org/10.1007/978-3-642-10445-9_18
3. I. Rae, E. Rollins, J. Shute, S. Sodhi, R. Vingralek: *Online, Asynchronous Schema Change in F1.* Proceedings of the VLDB Endowment 6(11), 2013, pp. 1045–1056.
4. D. Sato: *Parallel Change.* martinfowler.com, 13 May 2014. https://www.martinfowler.com/bliki/ParallelChange.html
5. Xata: *pgroll: zero-downtime, reversible schema migrations for PostgreSQL.* https://github.com/xataio/pgroll
6. Pact documentation: *Can I Deploy.* https://docs.pact.io/can_i_deploy
7. C. Dellin, S. Srinivasa: *A Unifying Formalism for Shortest Path Problems with Expensive Edge Evaluations via Lazy Best-First Search over Paths with Edge Selectors.* ICAPS 2016, pp. 459–467. https://arxiv.org/abs/1603.03490
8. Umami, releases v2.17.0 (commit `38ab685`) and v2.18.0 (commit `1552a3f`). https://github.com/umami-software/umami
