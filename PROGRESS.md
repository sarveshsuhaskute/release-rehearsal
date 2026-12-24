# Progress

| Phase | What | Status |
|---|---|---|
| 1 | Repo setup, config validation, demo app | done |
| 2 | Runner, scenarios, evidence | done |
| 3 | Stale-tab and cross-version tests | done |
| 4 | Safe-order finder, exhaustive mode, rollback check | done |
| 5 | Fix suggester | done |
| 6 | CLI and dashboard | done |
| 7 | 18 cases and benchmark | done |
| 8 | Documents and final check | done |

## Final check

| Item | Result |
|---|---|
| `npm install`, `npm run setup`, `npm run demo` in a fresh clone | works (the test browser was already on the computer) |
| All tests | 99 of 99 pass |
| Real release (Umami 2.17 to 2.18) | rehearsed, see `real-world/umami/RESULT.md` |
| Change request 1, migration check (version 1.1.0) | done, see `docs/CHANGE_REQUEST_1.md` |
| User test with other people | **open**, prepared in `docs/USER_TEST.md` |
| Tests on GitHub (Linux and macOS) | **open**, nothing was pushed |
| Benchmark on all 18 releases | done, results in `benchmark/results` |
| phone-to-mobile: failure, evidence, verified fix, safe order | shown in the terminal and in the dashboard |
| Dashboard checked with screenshots | done, pictures in `docs/images` |
| Documents match the numbers | checked against `benchmark/results/summary.json` |

Next ideas are in `docs/REPORT.md`, section 7.
