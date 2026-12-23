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
