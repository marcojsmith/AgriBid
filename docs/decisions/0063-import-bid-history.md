# 0063 - Bound import bid cleanup conservatively

Date: 2026-12-26 | Status: Accepted

## Context

A partial read cannot establish that the remaining bids are demo bids, and an unbounded cleanup can exceed a transaction limit in a full import batch with photos.

## Decision

Read at most 21 bids and bidder-number rows per lot in the import transaction. Only replace history when both reads contain at most 20 rows and every bid is non-voided and from a demo bidder. Otherwise retain the existing bidding state and all history while refreshing the same fields as the existing real-bid guard. The index reads and writes remain in one Convex transaction.

## Consequences

Large demo-only histories are conservatively retained, even when they could otherwise be replaced. This avoids partial cleanup; no automatic backfill is introduced. The limit leaves room for a batch of ten lots and photo maintenance, but is not a guarantee against every transaction size limit.

The guarantee applies only to `upsertLots`, not the complete import. `finalizeImport` and `seed:runSeed` schedule retiming; `upsertSale` also changes sale times before finalization. ADR 0064 limits bidder-number cleanup and holds lots at bounded scan limits, but retiming can still change sale timing before all batches finish, retain a deleted demo bid's price, and delete voided demo bids. Existing scheduled jobs and older deployments can still use the earlier reset. Do not run these workflows on sales with real bidding until retiming is fixed and verified. Automatic settlement must remain off deployment-wide; all sales need manual closure while it is off. The hold is documentation only; `setAllCronJobsEnabled` can enable reset and settlement. Deployment settings have not been verified here.

Before real bidding, confirm the Weekly mock data reset switch on `/admin/performance` (stored key `cron_enabled_weekly_mock_data_reset`, job key `weekly_mock_data_reset`) is off and keep it off: the `weeklyMockDataReset` cron invokes the weekly reset when enabled (default off).
