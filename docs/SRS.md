# Software Requirements Specification: ReleaseRehearsal

Author: Sarvesh Suhas Kute

## 1. Introduction

### 1.1 Purpose
This document says what ReleaseRehearsal must do. It is written for the developer, the examiner and anyone who wants to extend the tool.

### 1.2 Problem
Teams test the old version and the new version of an app. During a release, parts of both run together. A user may still have an old page open while the new server is already running. These mixed states are usually not tested.

### 1.3 Scope
The tool takes an old and a new version of a web app (frontend, backend, PostgreSQL database), runs the mixed states of the release, shows which ones break, and looks for a safe release order. It suggests fixes for some problems and tests those fixes. It does not deploy anything.

### 1.4 Terms

| Term | Meaning |
|---|---|
| Frontend version (F), backend version (B) | old or new |
| Database stage (D) | 0 = no migration applied, n = the first n migrations applied |
| Combination | one (F, B, D) |
| Release state | the set of live frontends, the set of live backends, and one database stage |
| Step | apply next migration, start new backend, retire old backend, serve new frontend, retire old frontend |
| Scenario | a user action with expected results, written once for both versions |
| Stale tab | a page that was opened before the release and is still open |
| Data check | write through one backend, read through the other |
| Safe order | an order of steps in which every state is safe |
| Rollback limit | the first step after which going back to the old version is unsafe |

## 2. Overall description

### 2.1 Users
- **Developer**: writes the config and scenarios, runs the tool, fixes problems.
- **Release manager**: reads the safe order and the rollback limit.
- **CI system**: runs the tool and reads its exit code.

### 2.2 Environment
macOS or Linux, Node.js 22.18 or newer. No Docker, no paid service. PostgreSQL 13 or newer is used if installed (tested with 18); otherwise the tool uses its own copy.

### 2.3 Assumptions
- Old tabs stay open after the new frontend is served. The old frontend counts as live until it is explicitly retired.
- Rolling back puts the old backend and old frontend back. Applied migrations stay applied.
- The frontend and the backend are reached through one address, as behind a load balancer. API paths share a prefix such as `/api`.
- The app reads its port from `PORT` and its database from `DATABASE_URL`.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | Read a `rehearsal.yaml` file with the old and new app folders, start commands, health checks, ordered migrations, seed data, scenarios and release order. |
| FR-2 | Validate the file, report all problems together, and name the setting and the reason for each. |
| FR-3 | Run only the app folders named in the config, and warn that their code will be executed. |
| FR-4 | Run scenarios that are written once and find elements by stable test ids, or by CSS selectors in apps without test ids. Check the page and the saved data. |
| FR-5 | Start any combination on free ports, with a clean database for each scenario run. |
| FR-6 | Stop all processes and delete all databases after a run, also after a crash, Ctrl+C or `kill -9`. |
| FR-7 | Stale-tab test: load the page from the old frontend, move the release forward, submit from the same open page. |
| FR-8 | Data test: write through one backend and read through the other, in both directions. |
| FR-9 | Save evidence for every failure: screenshot, request, response, server log, and database error or wrong value. |
| FR-10 | Give a one-line cause in plain English, or say "cause unknown" when the evidence does not show it. |
| FR-11 | Find the shortest safe release order, or prove that none exists with the allowed steps. |
| FR-12 | In smart mode, test combinations only when the search needs them, reuse earlier results, and report how many of the total were tested. |
| FR-13 | In exhaustive mode, test every combination and confirm that both modes agree. |
| FR-14 | For column renames, generate a migration that adds the new column, copies the data and keeps both in sync, plus a later migration that drops the old column. |
| FR-15 | For renamed API fields, generate an Express adapter that accepts both names. |
| FR-16 | Apply fixes to a copy, rehearse the copy, and call a fix "verified" only if that rehearsal passes. |
| FR-17 | For other problems, explain which in-between version is needed. |
| FR-18 | For each step, check whether rolling back is safe, and mark the first step after which it is not. |
| FR-19 | Repeat each failure twice. If the results differ, label it "flaky", not "broken". |
| FR-20 | Command line: `run`, `run --exhaustive`, `replay`, `benchmark`, `ui`. Exit codes 0 (safe), 1 (unsafe), 2 (tool or config error). JSON output. |
| FR-21 | Dashboard: grid of combinations, timeline with rollback limit, failure page with Replay button, before-and-after view, live progress. |
| FR-22 | Show the assumptions in every report. |
| FR-23 | Benchmark: run 18 releases, score them against answers that the tool cannot read, and save CSV files and charts. |
| FR-24 | For each migration, report which tables it locks, against what (reads, writes), and whether it touches every row while it holds the lock. |
| FR-25 | Find out whether a migration and a query of the running app can block each other, and prove it by making the deadlock happen on a test database. |
| FR-26 | Report the migration check without changing the meaning of "safe". `run --strict` turns a proven deadlock into exit code 1. `migrations` runs only this check. |

FR-24 to FR-26 were added by [change request 1](CHANGE_REQUEST_1.md).

## 4. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 | Repeatable: the same input gives the same result. No AI or random choice is used in the tool. |
| NFR-2 | Free and local: runs on a MacBook M3 Pro without Docker, paid services or API keys. |
| NFR-3 | Isolated: never uses or changes databases that the user already has, and never changes the original project. |
| NFR-4 | Safe dashboard: listens on this computer only and refuses requests from other websites. |
| NFR-5 | Accessible: usable by keyboard; status is shown with icons and words as well as colour; readable on a projector. |
| NFR-6 | Efficient: smart mode never tests more combinations than exhaustive mode. |
| NFR-7 | Robust on a busy computer: long time limits, but quick failure when the page has settled. |
| NFR-8 | Maintainable: strict TypeScript, separate modules, automated tests, pinned versions. |
| NFR-9 | Honest: no invented numbers, no guessed causes, no "verified" label without a passed rehearsal. |
| NFR-10 | Findings of the migration check do not depend on time or luck. They are based on locks, touched rows and a fixed order of statements. |

## 5. Out of scope
Several backend services, databases other than PostgreSQL, automatic deployment, login flows with external providers, load testing, and undoing migrations.
