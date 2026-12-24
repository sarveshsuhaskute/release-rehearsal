# Expected result, written before the first rehearsal

Written on 24 December 2026 after reading the source code and the migrations of both versions, and before running the tool on them. It is kept unchanged, also where it turns out to be wrong.

**Why this release.** It was chosen because its migrations drop and rename columns, so problems are likely. It is therefore a test of whether the tool finds and explains real problems. It is *not* a random sample, and says nothing about how often real releases have such problems.

## What the code says

| Change in v2.18.0 | Expected effect |
|---|---|
| `08_add_utm_clid`: new nullable columns | harmless for the old backend |
| `09_update_hostname_region`: drops `session.hostname` and `session.subdivision2`, renames `session.subdivision1` to `region` | the old backend reads and writes these columns, so tracking and the visitor page break |
| `10_add_distinct_id`: new nullable column | harmless for the old backend; the new backend needs it |
| API of the visitor page: field `subdivision1` becomes `region` | old page + new backend (and the reverse) show an empty region without any error message |

## Expected result by combination

| Page + backend | Stage 0 | Stage 1 (after 08) | Stage 2 (after 09) | Stage 3 (after 10) |
|---|---|---|---|---|
| old + old | works | works | breaks | breaks |
| old + new | breaks | breaks | breaks | breaks (region empty) |
| new + old | breaks (region empty) | breaks (region empty) | breaks | breaks |
| new + new | breaks | breaks | breaks | works |

- No safe release order exists with the allowed steps.
- Adding a website works everywhere: its table is not changed.
- An automatic fix is **not** expected to succeed. The tool can split the rename of `subdivision1`, but the same migration also drops `hostname`, and Umami is not an Express app, so the adapter cannot be installed.
