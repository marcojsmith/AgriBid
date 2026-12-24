# Runbook: backfill the admin fee and error totals

Admin > Fees and Admin > Error reports serve totals from `adminTotals` (ADR 0051) once this has run. Until then they recount the tables as before, so there is no hurry and nothing looks wrong.

## What it may change

It adds rows to `adminTotals` and sets `counted: true` on `lotFees` and `errorReports` rows not yet counted. It changes no amount, status or other field and deletes nothing. It reads 200 ledger rows or 50 reports per batch and schedules itself until done. It is safe while the app is writing, and safe to run again: counted rows are skipped.

## Run it

1. Deploy the functions first (the production Vercel build does).
2. Use a checkout **without** `.env.local` (that file points at a dev backend). Set, in your shell only, `CONVEX_SELF_HOSTED_URL` (`http://127.0.0.1:3230` on the backend's machine) and `CONVEX_SELF_HOSTED_ADMIN_KEY`. Never echo or commit the key. `CONVEX_DEPLOY_KEY` and `CONVEX_DEPLOYMENT` must be unset.
3. Confirm the target: `bunx convex data auctions` lists the sales the live site shows.
4. Back up:

```bash
bunx convex export --include-file-storage --path <zip>
```

5. Note what both admin screens show.
6. Start both backfills:

```bash
bunx convex run adminTotals:backfillLotFeeTotals '{}'
bunx convex run adminTotals:backfillErrorReportTotals '{}'
```

Each returns after its first batch. The last batch logs `Lot fee totals backfill done` or `Error report totals backfill done` (dashboard Logs page).

## Check it

```bash
bunx convex run adminTotals:verifyLotFeeTotals '{}'
bunx convex run adminTotals:verifyErrorReportTotals '{}'
```

Both must show `ready: true`, `matches: true` and `uncounted: 0`. `nonCentRows` should be 0: it counts ledger amounts that are not whole cents, which the totals hold rounded. A report written during the error check can show as a mismatch; run it again. Then compare both screens with what you noted.

`verifyLotFeeTotals` reads the whole ledger in one query, so it stops working near Convex's per-transaction read limit (16,000 rows).

## If the totals do not match

Delete the `ready` row of that screen's `scope` in the `adminTotals` table (dashboard). The screen recounts the table again at once. Report the mismatch; running the backfill again marks the screen ready but does not correct a drifted total.

## Stop it

In the dashboard open Schedules > Scheduled Functions and cancel the pending run. The screens keep recounting. Running it again picks up the rest.
