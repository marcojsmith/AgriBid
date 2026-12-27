# 0038 - Stored bidder numbers

Date: 2026-12-24 | Status: Accepted

## Context

The public bid history labels bidders "Bidder N" in first-bid order, voided bids included. It read a lot's 500 oldest bids on every new bid to work the numbers out.

## Decision

- A `lotBidders` table holds one row per lot and bidder: `{lotId, bidderId, number}`. `insertBid` (`convex/lib/bidderNumbers.ts`) writes it in the bid's transaction, and every bid is written through it. Two bids at once both read the lot's highest number, so Convex retries the second.
- A number on each bid row was not used: finding the next number needs the lot's highest one, which `by_lot` cannot give.
- A lot is numbered from its first bid or not at all. A lot that already had unnumbered bids stores nothing, and the history numbers it from its bids as before. If any bidder on screen has no row, the whole answer is worked out that way.
- Deleting a lot or its bids normally deletes all the lot's rows (`clearBidderNumbers`), so remaining history uses the old read. Demo retiming has a bounded exception for completely numbered real histories; see ADR 0064.
- Voiding a bid changes nothing.
- No backfill. The weekly demo reset clears demo bids, so those lots are numbered again once no bid is left.

## Consequences

- A numbered lot's history reads the rows it shows plus one row per bidder among them.
- Re-timing demo lots no longer relabels: a stored number stays when demo bid times are shifted, where the old read would reorder. This is intended.
- A bidder who first bids after a lot's 500th bid now gets their "Bidder N" instead of "Bidder" (approved in coordination, 2026-12-24). No existing number changes.
- Bids written by older code during a rollback are not numbered. A bidder numbered after such a bid could get the number that bidder should have had; clearing the lot's `lotBidders` rows restores the old read.
- Numbers follow the order bids are written; the old read follows timestamps. They could differ only for an automatic (proxy) bid and a later bid written in the same millisecond, because the automatic bid is stamped one millisecond ahead.
- A rollback to an old backend also deletes bids without clearing numbers. After rolling forward, clear the `lotBidders` rows of lots whose bids changed meanwhile.
