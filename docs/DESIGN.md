# Design

## 1. Main idea

The tool separates two questions.

1. **Does one situation work?** The *runner* answers this by really starting the apps, opening a browser and checking the saved data.
2. **Which order of steps is safe?** The *search* answers this on a graph of release states. It knows nothing about apps. It only asks the runner about the situations it needs.

This makes the search easy to test with invented graphs, and keeps the number of slow runs low.

## 2. Parts

| Part | Folder or file | Job |
|---|---|---|
| Config | `packages/core/src/config.ts` | read and validate `rehearsal.yaml` |
| State model | `packages/core/src/model.ts` | states, steps, and the checks each state needs |
| Search | `packages/core/src/search.ts` | shortest safe order, or proof that none exists |
| Engine | `packages/core/src/engine.ts` | runs a rehearsal from start to report |
| Session | `packages/core/src/session.ts` | runs checks and scenario runs, reruns failures |
| Steps | `packages/core/src/steps.ts` | performs scenario steps and saved-data checks |
| Gateway | `packages/core/src/gateway.ts` | plays the load balancer and records API traffic |
| Processes, watchdog | `processes.ts`, `watchdog.mjs` | start and reliably stop apps |
| Database | `postgres.ts` | private PostgreSQL server and template databases |
| Cause | `cause.ts`, `diff.ts` | evidence to one plain sentence |
| Fix | `fix.ts` | writes fixes into a copy, or gives advice |
| Migration check | `migration-check.ts` | locks, touched rows and deadlocks of each migration |
| Store, replay | `store.ts`, `replay.ts` | save reports, repeat one failure |
| Command line | `packages/cli` | commands, text report, dashboard server |
| Dashboard | `packages/dashboard` | React pages |
| Demo | `demo` | clinic app and 19 releases made from it |
| Benchmark | `benchmark` | runs and scores 18 releases |

## 3. Use case diagram

```mermaid
flowchart LR
  dev([Developer])
  rm([Release manager])
  ci([CI system])
  subgraph ReleaseRehearsal
    u1(Rehearse a release)
    u2(See failures with evidence)
    u3(Replay a failure)
    u4(Find a safe order)
    u5(Test a suggested fix)
    u6(See the rollback limit)
    u7(Run the benchmark)
  end
  dev --> u1 & u2 & u3 & u5 & u7
  rm --> u4 & u6
  ci --> u1
  u1 -. includes .-> u4
  u1 -. includes .-> u6
  u5 -. extends .-> u1
```

## 4. Class diagram

```mermaid
classDiagram
  class Config {
    apps
    migrations
    scenarios
    releaseOrder
  }
  class Engine {
    rehearse(config, options) RunReport
  }
  class Ledger {
    results
    result(check) CheckResult
    ok(check) boolean
    known(check)
    state(state)
  }
  class Oracle {
    <<interface>>
    ok(check) boolean
    known(check) boolean or null
  }
  class Search {
    findSafeOrder(migrations, oracle)
    safeOrderExists(count, isSafe)
  }
  class Session {
    check(check) CheckResult
    trial(spec) TrialResult
    close()
  }
  class Gateway {
    route
    exchanges
    idle()
  }
  class ProcessManager {
    start(options) RunningApp
    stopAll()
  }
  class Watchdog {
    addProcess(pid)
    addFolder(dir)
  }
  class Database {
    create(prefix, template)
    drop(name)
    errors(name)
    stop()
  }
  class FixBuilder {
    findColumnRenames(sql)
    findFieldRenames(old, new)
    buildCodeFix()
    buildAdvice()
  }
  Oracle <|.. Ledger
  Engine --> Config
  Engine --> Ledger
  Engine --> Search
  Engine --> FixBuilder
  Search --> Oracle
  Ledger --> Session
  Session --> Database
  Session --> ProcessManager
  Session --> Gateway
  ProcessManager --> Watchdog
  Database --> Watchdog
```

## 5. Sequence diagram: the stale-tab test

```mermaid
sequenceDiagram
  participant S as Session
  participant DB as Clean database
  participant G as Gateway
  participant P as Browser page
  participant Old as Old backend
  participant New as New backend
  S->>DB: create from template of stage 0
  S->>Old: start
  S->>P: open page from the old frontend
  P->>G: GET /api/...
  G->>Old: forward and record
  S->>P: fill in the form
  Note over S,New: the release moves forward, the page stays open
  S->>DB: apply migrations up to stage D
  S->>New: start
  S->>G: send API calls to the new backend
  S->>Old: stop
  S->>P: press Submit in the same page
  P->>G: POST /api/patients
  G->>New: forward and record
  New-->>P: answer, or an error
  S->>DB: check the saved row
  S->>P: open a fresh page and check what it shows
  S->>DB: drop
```

## 6. Activity diagram: one rehearsal

```mermaid
flowchart TD
  a([Start]) --> b[Validate config]
  b -->|problem| x[Exit code 2]
  b --> c[Start private database, frontends, browser]
  c --> d[Test fully old and fully new]
  d --> e[Test every state of the configured order]
  e --> f{All safe?}
  f -->|yes| h[This order is already a shortest safe one]
  f -->|no| g[Search the graph for a safe order]
  g --> h2[Safe order, or proof that none exists]
  h --> r[Rollback check after each step]
  h2 --> r
  r --> mc[Check locks and deadlocks of each migration]
  mc --> s[Stop everything, delete databases]
  s --> t{Unsafe, and a rename was found?}
  t -->|yes| k[Write a fix into a copy and rehearse the copy]
  t -->|no| m
  k --> m[Save and show the report]
  m --> n([Exit code 0 or 1])
```

## 7. State diagram: release states without migrations

Each migration adds one more copy of this picture, linked by "apply next migration".

```mermaid
stateDiagram-v2
  s00: old F, old B
  s01: old F, both B
  s02: old F, new B
  s10: both F, old B
  s11: both F, both B
  s12: both F, new B
  s20: new F, old B
  s21: new F, both B
  s22: new F, new B
  [*] --> s00
  s00 --> s01: start new backend
  s01 --> s02: retire old backend
  s00 --> s10: serve new frontend
  s10 --> s20: retire old frontend
  s01 --> s11: serve new frontend
  s11 --> s21: retire old frontend
  s02 --> s12: serve new frontend
  s12 --> s22: retire old frontend
  s10 --> s11: start new backend
  s11 --> s12: retire old backend
  s20 --> s21: start new backend
  s21 --> s22: retire old backend
  s22 --> [*]
```

## 8. Deployment diagram

```mermaid
flowchart TB
  subgraph Mac[One computer]
    cli[rehearse command or dashboard server<br/>Node.js]
    wd[Watchdog<br/>Node.js]
    subgraph run[Exists only during a run]
      br[Headless Chromium]
      gw[Gateway, one per scenario run]
      fo[Old frontend server]
      fn[New frontend server]
      bo[Old backend]
      bn[New backend]
      pg[(Private PostgreSQL server)]
    end
    files[(.rehearsal folder:<br/>reports, evidence, fixes)]
    web[Browser of the user]
  end
  web -->|localhost only| cli
  cli --> br --> gw
  gw --> fo & fn & bo & bn
  bo & bn --> pg
  cli --> files
  cli -. pipe .-> wd
  wd -. cleans up if the tool dies .-> run
```

## 9. Important design points

### 9.1 Which checks a state needs
- One **combination check** for every live frontend with every live backend. It runs all scenarios on a freshly loaded page. If the frontend is old and the release has moved, it also runs the stale-tab test.
- While both backends are live, **data checks** in both directions, for all live frontends.

A state is safe when none of its checks is broken.

### 9.2 The search
Every step moves the release forward by one, so every complete order has the same length: number of migrations + 4. "Shortest" therefore holds for any order that is found. What matters is *how few checks* are needed to find one, because each check starts real apps.

The search follows the idea of lazy shortest-path search (Dellin and Srinivasa, 2016). A check that was not run yet is assumed to be fine until it matters:

1. Among all orders without a known failure, take the one with the fewest untested checks.
2. If nothing on it is untested, it is a safe order. Done.
3. Otherwise run one check on it: the one whose failure would rule out the most orders.
4. Repeat. If every order contains a known failure, no safe order exists.

The number of orders through a state is counted by going backwards through the graph once, so this step is fast.

**Proof that no order exists.** The search lists the states that could be reached even if every untested check were fine, and a failed check behind every step that leaves them. The goal is not among these states, so no order can reach it. A second, independent method (breadth-first search over the full table) confirms the result in exhaustive mode.

### 9.3 Clean-up
Three layers: normal clean-up in a `finally` block; handlers for Ctrl+C, kill and unexpected errors; and the watchdog, a separate process that holds a pipe to the tool. When the tool dies, even by `kill -9`, the pipe closes and the watchdog stops all registered processes and deletes the database folder.

### 9.4 Clean and fast databases
The tool always starts its own PostgreSQL server. For each stage it prepares one template database. Each scenario run gets a copy of the right template.

### 9.5 Causes without guessing
Rules look at the evidence in a fixed order: start-up log, database error, status code, crash of the page, wrong value. For wrong values the answer of the server is compared with the answer that the same page gets when the whole release is on its own version. If no rule fits, the report says "Cause unknown".

### 9.6 Fixes
A column rename is read from the migration file. A renamed API field is found by comparing the recorded traffic of fully old and fully new: same place, same value, different name. If more than one name fits, the tool does not guess.

### 9.7 The migration check
The combination checks look at the time *before and after* a migration. This check looks at the time *during* it.

1. **Queries.** While fully old and fully new are tested, the database server logs every query of the app. These are real queries with real values.
2. **Size.** The rows of the test data are copied until each table has 5000 rows (`migration_rows`). Unique values are varied. Empty tables stay empty, and the report says so.
3. **Locks and rows.** The migration runs statement by statement in one transaction. After each statement, PostgreSQL itself is asked which locks are held (`pg_locks`) and which rows were touched (`pg_stat_xact_user_tables`, the file of the table, its indexes). A lock lasts until the end of the transaction. A finding is: *a table is locked, and from then on a statement goes through all rows of a large table.*
4. **Deadlock.** It needs two tables, A and B: the migration holds A and wants B, while a query holds B and wants A. For every statement that locks a further table, the tool stops the migration just before it, starts a query of the app that uses both tables, waits until this query is blocked, and then continues the migration. If PostgreSQL reports error 40P01, the deadlock is proven.

```mermaid
sequenceDiagram
  participant M as Migration
  participant DB as PostgreSQL
  participant Q as Query of the old backend
  M->>DB: change table A (now locked)
  Q->>DB: read B and A
  Note over DB: the query holds B and waits for A
  M->>DB: change table B
  Note over DB: the migration holds A and waits for B
  DB-->>M: or to the query: deadlock detected (40P01)
```

Nothing depends on lucky timing: the tool waits until the query is really blocked. The check takes only queries of backends that run at that moment of the planned order. Its limits: it assumes one transaction per migration, and it uses single queries, not longer transactions of the app.

The result does not change the verdict "safe" or "unsafe", which is about mixed states.

### 9.8 Security
The dashboard listens on 127.0.0.1, checks the Host header and requires a special header for actions, so another website cannot start a run. The apps under test run with the rights of the user. That is why the tool prints a warning and only runs folders named in the config.
