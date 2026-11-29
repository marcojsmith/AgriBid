/**
 * Buyer- and seller-side VAT helpers for the client.
 *
 * Pure functions with no React or Convex dependencies, so the lot page, the
 * pre-bid panel and the fee breakdown all share one calculation with the
 * backend (`convex/lib/buyerTotal.ts`).
 *
 * VAT applies only to AgriBid's own fees (owner decision, 2026-11-29; ADR
 * 0017): the buyer's premium and the seller's commission. No VAT is added to
 * the bid, whatever the seller's VAT status.
 */

/** VAT rate (percent) used when no admin has set one. Mirrors `convex/constants.ts`. */
export const DEFAULT_VAT_RATE_PCT = 15;

export {
  calculateBuyerTotal,
  calculateSellerPayout,
  premiumFromRate,
} from "../../convex/lib/buyerTotal";
export type {
  BuyerTotal,
  BuyerTotalInput,
  SellerPayout,
  SellerPayoutInput,
} from "../../convex/lib/buyerTotal";

/**
 * Parses an admin's text input into a VAT rate.
 *
 * @param raw - The text typed into the field
 * @returns The rate (0-100), or `null` when the text is not a valid rate
 */
export function parseVatRate(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  return value;
}
