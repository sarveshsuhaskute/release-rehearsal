# Decisions

Each entry: what was decided, and why.

## Setup

1. **Node runs the TypeScript files directly (Node 22.18 or newer).** No build step and no loader package. `tsc` is only used to check types.
2. **PostgreSQL 18.7 from the `embedded-postgres` package.** The machine has no PostgreSQL. All releases of this package carry a "beta" tag because of how the package is published; the PostgreSQL inside is the normal 18.7 release. Version 19 was the default but 18 has been out longer.
3. **The tool always starts its own private PostgreSQL server,** even when PostgreSQL is installed locally (then it uses the local programs, but its own data folder and port). It never touches databases the user already has, and it can read the server log to find database errors.
4. **Versions are pinned exactly** in every `package.json` and in `package-lock.json`.

## Demo app

5. **One base clinic app plus small edits per release.** The 18 releases are written as edits in `demo/cases`, and `npm run setup` turns each into a full old app and a full new app in `demo/build`. This makes every planted bug easy to review.
6. **The phone-to-mobile example is separate from the 18 benchmark cases,** so the example that the tool was developed with does not improve its score.
7. **Benchmark cases have neutral names** (`case-01` ... `case-18`). The correct answers are only in `benchmark/answers.yaml`.

## Engine

8. **A gateway plays the load balancer.** The browser always talks to one address and the tool decides which version answers. Only this way can a page stay open while the release moves on behind it. The gateway also records requests and responses.
9. **The stale-tab test is part of the combination check of the old frontend.** An old tab is an old frontend that is still live, so it does not need its own kind of combination.
10. **Data checks use every live frontend on both sides,** not only the backends. This is stricter than comparing the backends alone, and finds data that is only understood by one page and backend pair.
11. **Data checks are left out when one of their two combinations is already broken.** The state is unsafe anyway, and the result would not say anything new.
12. **All complete orders have the same length** (migrations + 4). "Shortest" is therefore true for any complete order. The real goal of the search is to run few checks.
13. **Smart mode tests the whole configured order, not only up to its first failure.** The user wants to see all problems of the planned order. This costs a few more combinations.
14. **Rolling back means old backend and old frontend, with migrations kept.** This is what teams usually do. Undoing migrations can lose data, so the tool does not assume it.
15. **"Flaky" does not count as broken,** but every report shows a warning.
16. **If the new version fails its own scenarios, the answer is "unsafe" (exit code 1),** and the headline says that this is an ordinary bug.
17. **PostgreSQL data folders are prepared once and copied for each run.** Copying takes well under a second on a Mac, because the file system shares unchanged blocks.
18. **A step waits up to 10 seconds, but gives up early once the page has settled** (no open request and no change for a second and for many probes). The first version of this rule only counted time. While the computer was overloaded, one test run called a good fix "not verified", so open requests and the number of probes were added.
19. **The cause of a wrong value is found by comparing answers.** The tool keeps the traffic of fully old and fully new and names the field that differs. Without a difference it says "cause unknown".
20. **No start-up of the user's own databases, ever.** `DATABASE_URL` always points to the private server.
21. **The search was changed from A\* to a lazy path search.** The first two releases of a first benchmark run showed that A\* tested 12 of 12 combinations when no safe order exists, because it explores forward and cannot see that the known failures already block every order. That run was stopped and thrown away. The new search assumes that untested checks are fine, tests the most decisive check on the cheapest order, and stops when no order is left. The correct answers were not changed. The change was made for speed; it cannot change which releases are called safe, and both searches were checked against the same tests.
22. **Smart mode runs all checks of the configured order at the same time.** A second benchmark run was stopped after 11 releases, because smart mode was sometimes slower than exhaustive mode: it tested one state after the other. All these checks are needed anyway, so running them in parallel does not test anything extra. The third run is the one that is reported. All releases that finished in the stopped runs had the same verdicts.

## Fixes

23. **Fixes are written into `.rehearsal/fixes/<project>`.** Package folders are linked, not copied.
24. **The adapter is one extra line in the new backend,** after `app.use(express.json())`. If that line is not found, the tool says so and does not guess where to put it.
25. **Indexes and constraints on a renamed column are listed as a note, not recreated.** A wrong automatic index could be worse than a clear note.
26. **A safe different order is offered as a fix of its own.** It needs no code change and is already tested by the search.

## Interfaces

27. **The dashboard uses one light theme.** It is meant for projectors, where dark pages are hard to read.
28. **The dashboard needs a special request header for actions.** Otherwise any website open in the same browser could start a run.
29. **`npm run demo` treats exit code 1 as success,** because the example release is unsafe on purpose. The `rehearse` command itself still returns 1.
30. **`run --baseline` was added.** The benchmark needs it, and it shows what normal testing would say.

## Benchmark

31. **A bug counts as caught only if the tool names the check that the planted bug breaks.** A lucky alarm for another reason does not count.
32. **The benchmark runs one release at a time.** Running them in parallel would be faster but would spoil the time measurements.
33. **Combination counts include the rollback check.** This makes the smart mode look worse, not better. The number without it is in a separate CSV column.

## Real release

34. **Umami 2.17.0 to 2.18.0 was chosen for the real test.** It has a page, an API and PostgreSQL, plain SQL migrations, a free licence, and runs without Docker. It was picked *because* its migrations drop and rename columns, so it tests whether the tool can find and explain real problems, not how common they are.
35. **The expected result was committed before the first run** (`real-world/umami/EXPECTED.md`) and is not changed afterwards.
36. **Umami's code is not part of this repository.** `prepare.sh` downloads two exact commits and builds them. Telemetry and update checks are switched off, install scripts and the geo database are skipped.
37. **Elements can be named by a CSS selector.** Real apps seldom have the test ids of the demo app. Test ids stay the recommended way.
38. **After opening a page, the tool waits until the browser is idle.** Umami's pages are drawn by the server and look ready before their script runs, so early clicks were lost. The first version of this wait failed on pages that redirect; the evidence of a rehearsal showed it, it was fixed, and all reported Umami runs were made afterwards.
39. **Ids, times and tokens are ignored when answers are compared.** They differ in every run of a real app and would be named as the cause by mistake.

## Migration check (version 1.1.0)

40. **PostgreSQL is asked for the locks; the SQL text is not analysed for them.** The database knows them exactly, for every statement.
41. **Deadlocks are made to happen, not guessed.** The tool stops the migration at the critical statement and lets a real query of the app run into it. The result is the same every time.
42. **Findings never depend on measured seconds.** Times differ between computers. "Goes through all rows while the table is locked" is true everywhere.
43. **The check does not change "safe" or "unsafe".** Those words are about mixed states, and the benchmark uses them in this sense. `--strict` lets a team decide otherwise.
44. **One transaction per migration is assumed,** because Prisma and many other tools work this way.
45. **Rules of the linter that only concern style are switched off** (for example where a small helper function is placed). All rules about possible mistakes are on, and one finding stops the tests.
