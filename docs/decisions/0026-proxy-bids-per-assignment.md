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
- **Re-arming.** A row from the same assignment is patched in place and keeps
  its place in the tie-break. A row from any other assignment, or one written
  before stamping, is deleted and inserted. Patching it would keep its old
  `_creationTime`, so a proxy re-armed in this sale would be ranked by an
  earlier sale's arming order.
- **Scope in the index.** Ranking reads `by_lotId_and_saleAssignedAt_and_maxBid`
  with `eq(lotId)` and `eq(saleAssignedAt, lot.saleAssignedAt)`, descending by
  `maxBid`, bounded to 10 rows. A proxy from another assignment is outside the
  range, so it never ranks, and no exit has to clear anything.
- **Rows from before stamping.** A row without a stamp belongs to a lot without
  one. On a legacy lot it still ranks. On a stamped lot it ranks only if its
  owner wrote it during the current assignment (`updatedAt >=
lot.saleAssignedAt`). The same rule (`isStandingForAssignment`) decides what
  the owner sees in `getMyProxyBid`. Ranking reads the lot's pre-stamp rows in
  one bounded read of up to `UNSTAMPED_PROXY_LIMIT + 1` (101) rows, filters
  that whole set, and only then chooses the top candidates, so stale rows
  cannot hide a valid one. If the read finds more than 100 rows, the bid is
  refused: a partial set is never ranked.
- **Clearing at assignment.** Assigning a lot (draft or published) deletes its
  pre-stamp rows that do not stand for the new assignment, using the same
  bounded read, inside the assignment's transaction. If there are more than
  100, the assignment is refused and nothing is deleted.
- **Voids on a live lot.** Voiding a bid on an assigned lot whose ranking
  cannot be verified is refused. The error says the void was refused, that the
  admin can end the lot as Unsold or wait for settlement review. The throw rolls
  back the bid status, the bid count and the displayed price and winner. This
  supersedes the first-round behaviour, which kept a voided bid as the live
  price and leader. Verifiable live lots, sold lots and under-consideration lots
  keep their existing void behaviour.
- **No migration.** The new optional field and index are additive. Old rows
  keep working during the sale they were written in, and assignment clears what
  remains.

## Consequences

- Good: a relisted lot cannot be bid on by a stale instruction, and nothing has
  to run on exit paths.
- Good: deploy needs no backfill. Old rows keep working during an active sale.
- Good: a re-armed proxy ranks by this assignment's arming order.
- Good: stale pre-stamp rows cannot hide a valid instruction, because the
  filter runs on the whole bounded set.
- Cost: a stamped lot with more than 100 pre-stamp rows refuses bids until they
  are cleared. Such rows can only be left from before this change, on a lot
  assigned before it. Assigning the lot clears them. A lot that already has bids
  cannot be unassigned, so it stays blocked until a developer clears the rows;
  there is no admin tool for that yet.
- Cost: a live assigned lot whose ranking cannot be verified cannot take a void
  until it is ended as Unsold or settles to review.
- Cost: an unstamped row of an unrelated earlier sale on a stamped lot is
  excluded only by the timestamp comparison. A same-millisecond write at the
  assignment boundary is treated as current; this is accepted.
- Cost: the pre-stamp read is one bounded read of up to 101 rows per bid on a
  stamped lot. After assignment has cleared the lot, it normally finds none.
- Deploy: `bunx convex deploy` (new field and index). The old `by_lot_maxBid`
index is removed.
</content>
