# ReleaseRehearsal

During a release, old and new parts of an app run together for a while. Teams usually test only the old version and the new version, not the mix. ReleaseRehearsal runs the mix.

**Example.** A release renames `phone` to `mobile`. All tests pass on both versions. But a user with the old page still open presses Submit, and it fails.

Give the tool an old and a new version of a web app. It

1. runs the mixed states that can occur during the release,
2. shows which ones break, with evidence,
3. finds a safe release order, or proves that none exists among the allowed steps,
4. suggests a fix where it can, then tests that fix,
5. shows where rolling back stops being safe,
6. warns when a migration would lock a table for long or block the running app, and proves it.

The tool uses no AI. The same input gives the same result.

![The dashboard after rehearsing the phone-to-mobile release](docs/images/overview.png)

## Setup

You need Node.js 22.18 or newer (24 recommended) on macOS or Linux. Docker is not needed. If PostgreSQL 13 or newer is installed, its programs are used; otherwise the tool uses the copy that `npm install` brings along.

```bash
npm install
```

```bash
npm run setup
```

```bash
npm run demo
```

`setup` downloads a test browser (about 100 MB), prepares PostgreSQL, and builds the dashboard and the demo releases. `demo` rehearses the phone-to-mobile release. It takes about half a minute on a quiet M3 Pro.

## Commands

| Command | What it does |
|---|---|
| `npx rehearse run <config>` | test the release order in the config and look for a safe one |
| `npx rehearse run <config> --exhaustive` | test every combination and confirm that both modes agree |
| `npx rehearse run <config> --baseline` | test only fully old and fully new |
| `npx rehearse migrations <config>` | only check what the migrations lock (quick) |
| `npx rehearse replay <failure-id>` | repeat one failure (`--headed` shows the browser) |
| `npx rehearse benchmark` | run and score the 18 benchmark releases (`--score-only`, `--only case-03`) |
| `npx rehearse ui [config...]` | open the dashboard on http://localhost:4300 |

Useful options: `--strict` (also answer 1 when a deadlock was proven), `--json`, `--output file.json`, `--no-fix`, `--work-dir folder`.

**Exit codes of `run`:** 0 = the release order written in the config is safe, 1 = unsafe, 2 = tool or config error.

For pull requests, see the example in [examples/github-actions.yml](examples/github-actions.yml).

> **Warning.** The tool runs the code in the app folders that you name in the config, with your user rights. Only use it with code you trust.

## Rehearse your own app

Your app must

- read its port from the environment variable `PORT` (or use `{port}` in the start command),
- read its database from `DATABASE_URL` (backend),
- have elements that can be found in both versions, best by stable `data-testid` attributes, otherwise by CSS selectors,
- call its API on the same address, under a prefix such as `/api`.

Then write a `rehearsal.yaml`:

```yaml
version: 1
name: my-app
old:
  frontend: { dir: ./old/web, start: npx serve dist -l {port}, health: / }
  backend:  { dir: ./old/api, start: node server.js, health: /health }
new:
  frontend: { dir: ./new/web, start: npx serve dist -l {port}, health: / }
  backend:  { dir: ./new/api, start: node server.js, health: /health }
api_prefix: /api
database:
  schema: ./db/schema.sql        # the database before the release
  seed: ./db/seed.sql
  migrations: [./db/001_add_city.sql]
scenarios: ./scenarios.yaml      # or a list written here
release_order:
  - migrate                      # once per migration
  - start_new_backend
  - retire_old_backend
  - serve_new_frontend
  - retire_old_frontend
options:                         # all optional
  step_timeout_ms: 10000         # longest wait for one step
  settle_ms: 1000                # give up earlier when the page is quiet for this long
  start_timeout_ms: 20000
  workers: 4                     # scenario runs at the same time
  migration_rows: 5000           # rows per table for the migration check, 0 = off
```

Tip: use the schema of your real database (`pg_dump --schema-only`), not only the one in your repository. Views and indexes that were added by hand can make a migration fail.

A scenario is written once and must work on both versions:

```yaml
- id: register-patient
  title: Register a new patient
  prepare:                                   # done in the page before the release moves on
    - open: /patients
    - fill: { id: patient-name, value: Asha Rao }
    - fill: { id: patient-dob, value: 1990-05-20, optional: true }   # skipped if a version has no such field
  submit:
    - click: { id: patient-submit }
    - expect: { id: patient-message, equals: Patient saved }
  verify:                                    # always in a fresh page
    - open: /patients
    - expect: { id: patient-phone-cell, row: asha@example.com, equals: 98200 33333 }
  saved:                                     # looks at the row in the database
    - table: patients
      where: { email: asha@example.com }
      expect: { phone|mobile: 98200 33333 }  # whichever of these columns exists
```

Steps: `open`, `fill`, `select`, `click`, `expect` (`equals` or `contains`). `id` is the `data-testid`. If your app has no test ids, use a CSS selector instead: `{ css: "#save" }`. `row` picks the table row or list item that contains this text.

## A real release

`real-world/umami` rehearses the step from Umami 2.17.0 to 2.18.0, a real release of an open-source analytics app. The expected result was written down before the first run. See [RESULT.md](real-world/umami/RESULT.md). To repeat it (about 3 GB of disk space and a free half hour):

```bash
real-world/umami/prepare.sh
```

```bash
npx rehearse run real-world/umami/rehearsal.yaml
```

## Tests

```bash
npm test
```

This checks types, runs the linter, and runs unit, integration and end-to-end tests. `npm run test:unit` runs only the fast ones, and `npm run test:coverage` also measures code coverage.

On GitHub, [.github/workflows/ci.yml](.github/workflows/ci.yml) is set up to run the same tests on Linux and macOS for every push to `main` and every pull request.

## Folders

| Folder | Content |
|---|---|
| `packages/core` | the engine |
| `packages/cli` | command line and dashboard server |
| `packages/dashboard` | the dashboard (React) |
| `demo` | the clinic app, and the edits that make 19 releases from it |
| `benchmark` | benchmark runner, answers, scorer, results |
| `real-world` | the rehearsal of a real open-source release |
| `docs` | all project documents |

Documents: [requirements](docs/SRS.md), [design](docs/DESIGN.md), [test plan and results](docs/TEST_PLAN.md), [traceability](docs/TRACEABILITY.md), [process and risks](docs/PROCESS_AND_RISKS.md), [report](docs/REPORT.md), [viva questions](docs/VIVA.md), [demo script](docs/DEMO.md), [user test](docs/USER_TEST.md), [change request 1](docs/CHANGE_REQUEST_1.md), [decisions](DECISIONS.md), [changelog](CHANGELOG.md).

## Known limits

One frontend, one backend, one PostgreSQL database. Only problems that a scenario touches are found. See the [report](docs/REPORT.md) for the full list.
