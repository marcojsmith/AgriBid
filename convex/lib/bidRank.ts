/**
 * Which of two bids on a lot leads, and which bids count for its sale.
 */

import type { Doc } from "../_generated/dataModel";

/**
 * Whether `candidate` ranks above `current`: the higher amount; at equal amounts
 * the automatic reply made for an earlier bidder's maximum (`winsTie`), which is
 * written after the bid it ties; otherwise the earlier bid.
 *
 * @param candidate - The bid being compared
 * @param current - The best bid so far
 * @returns True when `candidate` leads
 */
export function outranksBid(
  candidate: Pick<Doc<"bids">, "amount" | "timestamp" | "winsTie">,
  current: Pick<Doc<"bids">, "amount" | "timestamp" | "winsTie">
): boolean {
  if (candidate.amount !== current.amount) {
    return candidate.amount > current.amount;
  }
  const candidateWins = candidate.winsTie === true;
  if (candidateWins !== (current.winsTie === true)) return candidateWins;
  return candidate.timestamp < current.timestamp;
}

/**
 * Whether a bid was placed in the lot's latest sale assignment (ADR 0060). A lot
 * with no stamp (from before sale tagging) counts all its bids.
 *
 * @param bid - The bid
 * @param lot - The lot it is on
 * @returns True when the bid belongs to the lot's latest assignment
 */
export function isCurrentSaleBid(
  bid: Pick<Doc<"bids">, "saleAssignedAt">,
  lot: Pick<Doc<"lots">, "saleAssignedAt">
): boolean {
  return (
    lot.saleAssignedAt === undefined ||
    bid.saleAssignedAt === lot.saleAssignedAt
  );
}
