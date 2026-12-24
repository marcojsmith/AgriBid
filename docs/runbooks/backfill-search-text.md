# Runbook: fill lot search text

Lots saved before v0.78.0 have no `lots.searchText`, so search finds them by title only (ADR 0045). This fills it in.

## What it may change

Only `lots.searchText`, and only where it is missing or out of date. It reads 50 lots per batch and schedules itself until done. It is safe to stop and run again.

## Run it

1. Deploy the functions (the production Vercel build does).
2. Point the Convex CLI at the deployment with its admin key. Never echo or commit the key.
3. Start the backfill:

```bash
bunx convex run lotSearch:backfillSearchText '{}'
```

It returns after the first batch; the rest run in the background. The logs end with `Search text backfill done: N lots updated`.

## Check it

```bash
bunx convex run lotSearch:verifySearchText '{}'
```

| Field                       | Meaning                                              |
| --------------------------- | ---------------------------------------------------- |
| `lots`                      | Lots read                                            |
| `stale`                     | Missing or out of date. Should be 0                  |
| `titledOnlyTractor`         | Titled only "Tractor" with no make, model or year    |
| `titledOnlyTractorImported` | Of those, imported ones. Search cannot improve these |

Then search the site for a word that appears only in a lot's description.

Running the backfill again should log `0 lots updated`.
