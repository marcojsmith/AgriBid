# 0052 - Bound import bid cleanup conservatively

Date: 2026-12-26 | Status: Accepted

## Context

A partial read cannot establish that the remaining bids are demo bids, and an unbounded cleanup can exceed a transaction limit in a full import batch with photos.

## Decision

Read at most 21 bids and bidder-number rows per lot in the import transaction. Only replace history when both reads contain at most 20 rows and every bid is non-voided and from a demo bidder. Otherwise retain the existing bidding state and all history while refreshing the same fields as the existing real-bid guard. The index reads and writes remain in one Convex transaction.

## Consequences

Large demo-only histories are conservatively retained, even when they could otherwise be replaced. This avoids partial cleanup; no automatic backfill is introduced. The limit leaves room for a batch of ten lots and photo maintenance, but is not a guarantee against every transaction size limit.
