# Runbook: fill lot search text

Lots saved before v0.78.0 have no `lots.searchText`, so search finds them by title only (ADR 0045). This fills it in.

## What it may change

Only `lots.searchText`, and only where it is missing or out of date. It reads 50 lots per batch and schedules itself until done. It is safe to stop and run again; a rerun starts from the first lot and skips the rows already filled.

## Run it

Run it when no sale is closing: it rewrites lot rows, which bids on those lots also write.

1. Deploy the functions first (the production Vercel build does).
2. Use a checkout **without** `.env.local` (that file points at a dev backend). Set, in your shell only:
   - `CONVEX_SELF_HOSTED_URL`: the production backend, `http://127.0.0.1:3230` on its own machine
   - `CONVEX_SELF_HOSTED_ADMIN_KEY`: that backend's admin key. Never echo or commit it.

   `CONVEX_DEPLOY_KEY` and `CONVEX_DEPLOYMENT` must be unset.

3. Confirm the target. `echo $CONVEX_SELF_HOSTED_URL` (PowerShell: `$env:CONVEX_SELF_HOSTED_URL`) shows port 3230, there is no `.env.local` in the folder, and `bunx convex data auctions` lists the sales the live site shows.
4. Back up:

```bash
bunx convex export --include-file-storage --path <zip>
```

5. Start the backfill:

```bash
bunx convex run lotSearch:backfillSearchText '{}'
```

It returns after the first batch; the rest run in the background. The last batch logs `Search text backfill done: N lots updated`. Read it on the dashboard's Logs page (`http://localhost:6792`); `bunx convex logs --history 100` shows it too.

Without the admin key, `convex run` fails with a redacted server error that does not say why: check the two variables first.

### Stop it

In the dashboard open Schedules → Scheduled Functions and cancel the pending `lotSearch:backfillSearchText` run; a batch already running finishes and may schedule one more, so check again. Filled rows stay filled and are harmless. Running it again picks up the rest.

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
