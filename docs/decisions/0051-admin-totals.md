# 0051 - Maintained totals for the admin fee and error screens

Date: 2026-12-24 | Status: Accepted

## Context

`admin.getFeeStats` read the whole `lotFees` ledger and `getErrorReportStats` read every error report, stack traces included, each time the screen was open and again on each change. The existing `lotFees` counter holds only a buyer and a seller float sum, has no per-name breakdown, is wiped by seeds, and is filled by a recompute that resets it to zero first.

## Decision

- A new table, `adminTotals`, holds one row per fee name and side, one per report status, and a "ready" row per screen. Money is whole cents. It is separate from `counters`, which seeds clear.
- Every `lotFees` and `errorReports` write that changes a total goes through `convex/lib/adminTotals.ts`. A counted row carries `counted: true`, so the backfill counts each row once, whatever is written while it runs, and a delete subtracts only what was added.
- Until the "ready" row exists, both queries recount as before, so a deploy never shows partial totals.
- The return shapes are unchanged. The fee breakdown keeps the order in which fee names first appeared.
- The totals are updated in the writing transaction. A fee total is written only by settlement and payout confirmation, which already write the single `lotFees` counter row. A status total is written by each new report and by the report processor. New reports therefore serialise on the one pending totals row and Convex retries the conflicts. The rate limit does not firmly bound this: `checkRateLimit` caches its count per process, so a burst can exceed 10 a minute. This is an accepted risk, with no sharding.

## Consequences

- The fee screen reads one row per fee name and side plus the marker, and the error screen at most five rows.
- A new write path must use the module. A direct insert leaves the row uncounted (the backfill picks it up); a direct delete or status patch leaves the totals wrong. `adminTotals:verifyLotFeeTotals` and `verifyErrorReportTotals` show this.
- Deleting the "ready" row makes a screen recount again. There is no rebuild: correcting drifted totals needs a new change.
- A rollback must keep the `adminTotals` table and the `counted` fields in the schema, or the deploy fails on the stored rows. Old code does not count new rows, so run the backfill again after rolling forward, then verify (old code's deletes and status changes are not repaired). Old code also fails the return validation of `getLotFees` on counted rows, so the admin per-lot fee view errors until rolled forward.
- A name whose first row was deleted keeps its place in the breakdown, where a recount might move it.
- Amounts are summed as cents, so a total can differ from the old floating-point sum by less than a cent.
- The Admin statistics page still reads the old `lotFees` counter.
