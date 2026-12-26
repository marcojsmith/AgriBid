# 0060 - A relisted lot starts afresh

Date: 2026-12-26 | Status: Accepted

## Context

Assigning an unsold lot to a new sale kept its old price, leader and bid count. The first bid in the new sale had to reach the earlier sale's top bid, and the lot page, My bids and the winner sync mixed bids of both sales.

## Decision

The owner approved the price reset on 2026-12-26.

- Assigning a lot to a sale sets its current price to its starting price, clears its leader and sets its bid count to 0.
- A bid belongs to the sale whose `saleAssignedAt` it carries (`isCurrentSaleBid` in `convex/lib/bidRank.ts`). The lot page's history and count, My bids and the winner sync use only the bids of the lot's latest assignment.
- Bids of earlier sales are kept. Admins still see them in the lot's full bid list.

## Consequences

- A relisted lot can be taken out of its new sale until someone bids in it. It keeps its `saleAssignedAt`, so the earlier bids stay out.
- "Bidder N" numbers stay with the lot (ADR 0038), so the first bidder of a new sale may be Bidder 2.
- Between sales, an unsold lot keeps the price, count and history of its last sale.
- A lot relisted and then sold is not under Lost for someone who bid only in its earlier sale.
- A price an admin typed over an approved lot is replaced by the starting price at assignment. Change the starting price instead.
- Lots with no `saleAssignedAt` (from before sale tagging) still count all their bids until they are next assigned.
