# 0063 - Bound import bid cleanup conservatively

Date: 2026-12-26 | Status: Accepted

## Context

A partial read cannot establish that the remaining bids are demo bids, and an unbounded cleanup can exceed a transaction limit in a full import batch with photos.

## Decision

Read at most 21 bids and bidder-number rows per lot in the import transaction. Only replace history when both reads contain at most 20 rows and every bid is non-voided and from a demo bidder. Otherwise retain the existing bidding state and all history while refreshing the same fields as the existing real-bid guard. The index reads and writes remain in one Convex transaction.

## Consequences

Large demo-only histories are conservatively retained, even when they could otherwise be replaced. This avoids partial cleanup; no automatic backfill is introduced. The limit leaves room for a batch of ten lots and photo maintenance, but is not a guarantee against every transaction size limit.

The guarantee applies only to `upsertLots`, not the complete import. `finalizeImport` schedules the same retime as `weeklyReset`; its bounded 500-bid read can miss real bids, delete demo and voided bids, reset bidding state and change sale timing. Do not run either workflow on sales with real bidding until retiming is fixed and verified. Automatic settlement must remain off for these sales.

Before real bidding, confirm `weekly_mock_data_reset` is off and keep it off: the `weeklyMockDataReset` cron invokes the weekly reset when enabled (default off).
