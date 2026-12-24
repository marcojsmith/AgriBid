/**
 * Which of two bids on a lot leads.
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
