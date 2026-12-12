# 0026 - Standing proxy bids belong to one sale assignment

Date: 2026-12-12 | Status: Accepted

## Context

A standing proxy (`proxy_bids`) was keyed only by lot and bidder. Settlement
and admin unassignment never removed it, so an instruction given in one sale
could bid for its owner after the lot was unsold, relisted and sold again
(#478 known follow-up). Clearing rows on every exit (unsold, decline, expiry,
review, unassign) would have to succeed on each path; a missed path leaves a
live bid for a stale instruction.

## Decision

- **Stamp.** `proxy_bids.saleAssignedAt` records the lot's `saleAssignedAt`
  when the proxy is written (insert or replace). Bids already carry the same
  stamp in `bids.saleAssignedAt`, so proxies and bids share one scope.
- **Scope in the index.** Ranking reads `by_lotId_and_saleAssignedAt_and_maxBid`
  with `eq(lotId)` and `eq(saleAssignedAt, lot.saleAssignedAt)`, descending by
  `maxBid`, bounded to 10 rows. A proxy from another assignment is outside the
  range, so it never ranks, and no exit has to clear anything.
- **Rows from before stamping.** A row without a stamp belongs to a legacy lot
  that has no stamp, so it still ranks there (compatible legacy assignments are
  unchanged). On a stamped lot, an unstamped row ranks only if its owner wrote
  it during the current assignment (`updatedAt >= lot.saleAssignedAt`). This
  keeps standing instructions alive across deploy without a data migration.
  The same rule (`isStandingForAssignment`) decides what the owner sees in
  `getMyProxyBid`.
- **No migration.** The new optional field and index are additive. Rows are
  stamped as owners bid again.

## Consequences

- Good: a relisted lot cannot be bid on by a stale instruction, and nothing has
  to run on exit paths.
- Good: deploy needs no backfill. Old rows keep working during an active sale.
- Cost: an unstamped row of an unrelated earlier sale on a stamped lot is
  excluded only by the timestamp comparison. A same-millisecond write at the
  assignment boundary is treated as current; this is accepted.
- Cost: the unstamped read is a second bounded read per bid on stamped lots.
  Unstamped rows are pre-deploy only and expire as owners bid again.
- Deploy: `bunx convex deploy` (new field and index). The old `by_lot_maxBid`
  index is removed.
