# Result: a real release, Umami 2.17.0 to 2.18.0

Rehearsed on 24 December 2026. [Umami](https://github.com/umami-software/umami) is an open-source web analytics app (Next.js, Prisma, PostgreSQL, MIT licence). Neither its code nor its migrations were changed. The expected result was committed before the first run: [EXPECTED.md](EXPECTED.md).

> This release was chosen because its migrations looked risky. It is one example, not a random sample. I found no promise by Umami that two versions can run side by side. Its Docker image applies the migrations when the new version starts; whether an old server is still running then depends on how it is deployed. The findings are about what would happen in a rolling update, and in a rollback. They are not a complaint about Umami.

## What the tool found

**The planned order is unsafe, and no safe order exists with the allowed steps.** Both versions pass the three scenarios on their own, so ordinary tests see nothing.

| Page + backend | Stage 0 | Stage 1 (after 08) | Stage 2 (after 09) | Stage 3 (after 10) |
|---|---|---|---|---|
| old + old | passes | passes | **breaks** | **breaks** |
| old + new | **breaks** | **breaks** | **breaks** | **breaks** |
| new + old | **breaks** | **breaks** | **breaks** | **breaks** |
| new + new | **breaks** | **breaks** | **breaks** | passes |

| Problem | Cause given by the tool | What it means |
|---|---|---|
| Old backend after migration 09 | uses the column "hostname", which does not exist | visits are **no longer recorded**, and the visitor page shows "Something went wrong" |
| New backend before migration 10 | uses the column "distinct_id", which does not exist | the same, if the new version starts too early |
| Old page + new backend | the old page calls GET /api/auth/verify, but the new backend does not allow GET | the user is sent back to the login page whenever an old page is loaded |
| New page + old backend | the same with POST | the same |

**Rollback** is unsafe after migration 09: the old version cannot record visits any more.

A page that was *already open* kept working once migrations 08 and 09 had run: submitting from the stale tab succeeded, and the click was recorded. The trouble starts when an old page is loaded again. If the new backend starts before 08 and 09, the click in the open page is lost as well.

![The visitor page after migration 09, old version](results/visitor-page.png)

## Compared with the expected result

- All 16 verdicts match the expected table, and "no safe order" was right. No check was flaky.
- **The reason was wrong for old page + new backend and new page + old backend.** An empty region was expected. The real problem is bigger and comes earlier: the login check changed from GET to POST. This was missed when reading the code, and the tool found it. The source confirms it: `src/app/api/auth/verify/route.ts` exports `GET` in 2.17.0 and `POST` in 2.18.0.
- It was also expected that adding a website works everywhere. That was wrong, for the same reason.
- The empty region could not be seen, because the login problem hides it.
- As expected, the automatic fix failed. The tool split the rename of `subdivision1`, rehearsed its own fix and labelled it "tested, but it does not make the release safe".

## Compared with what users reported

The reports about this release were read *after* the prediction was committed. While choosing a release, one web search had been made about an older migration (05).

| Report | What happened | Would the tool find it? |
|---|---|---|
| [#3533](https://github.com/umami-software/umami/issues/3533) | After an upgrade from 2.17.0, a new server ran on a database without the changes of 08 and 09: "column website_event.hostname does not exist", events got status 500 | **Yes, this kind.** It is a new backend on an old database stage. (The reporter had installed 2.19.0, not 2.18.0.) |
| [#3399](https://github.com/umami-software/umami/issues/3399) | Migration 09 failed because a database view, made earlier by an import script, used the dropped column | **No.** The view was not in the rehearsed database |
| [#3462](https://github.com/umami-software/umami/issues/3462) | Migration 09 failed with a deadlock | **No.** Version 1.0.0 did not look at the moment *while* a migration runs |
| [#3428](https://github.com/umami-software/umami/issues/3428), [#3408](https://github.com/umami-software/umami/issues/3408) | Migration 09 took very long on large tables and was stopped | **No.** Version 1.0.0 did not look at table size |

So version 1.0.0 found real problems, but **most of the trouble that users reported was of a kind that it did not test**: how a migration behaves on a real, large and busy database.

## Follow-up: the migration check

These misses led to [change request 1](../../docs/CHANGE_REQUEST_1.md). Its expected result was committed before the code was written. Version 1.1.0 of the tool was then run on the same release (`rehearse migrations real-world/umami/rehearsal.yaml`, 12 seconds):

| Report | Version 1.0.0 | Version 1.1.0 |
|---|---|---|
| #3462 deadlock | missed | **found**: migration 09 holds `website_event` and wants `session`, while the visitor page of the old version holds `session` and wants `website_event`. The deadlock was made to happen on a test database |
| #3428, #3408 very slow on large tables | missed | **found**: `website_event` is locked for reads and writes while the migration goes through all its rows. The tool warns that this grows with the table; it does not predict minutes |
| #3399 leftover view | missed | **still missed** with the normal schema. When a view on `subdivision2` is added to the schema, the tool stops with the message that the user saw. I wrote this view myself after the error message, because the original definition was not in the reports. The lesson: rehearse with a copy of the real schema (`pg_dump --schema-only`) |
| #3533 new server, old database | found | found |

Migrations 08 and 10 have no finding, as expected.

The change was made *because* of these reports, so finding them now shows that it works. It does not show how well it does on other releases.

## Effort

| | Smart | Exhaustive |
|---|---|---|
| Combinations tested | 8 of 16 | 16 of 16 |
| Scenario runs | 60 | 146 |
| Time | 201 s, and 10 more minutes to rehearse the failed fix | 1720 s (29 minutes) |
| Answer | no safe order | no safe order; both modes agree |

The computer was short of memory during all runs, so the times are only a rough guide. Preparing took much longer than running: choosing the release, reading the code, building both versions and writing three scenarios.

## What this release taught the tool

Three things had to be changed before the reported runs:

1. Elements can be named by a CSS selector, because Umami has no `data-testid` attributes.
2. The tool waits until an opened page is idle. Clicks on server-drawn pages were lost before. The first version of this wait had a mistake with redirecting pages, which showed up in the evidence and was fixed.
3. Ids, times and tokens are ignored when answers are compared.

One scenario was also changed after the first try: it now clicks into a form field before typing, as Umami's own tests do.

The short results are in [results](results). Repeat the rehearsal with `./prepare.sh` and then `rehearse run real-world/umami/rehearsal.yaml`.
