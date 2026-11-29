import { v } from "convex/values";

import type { SellerType } from "./lotSpecs";

/**
 * The public seller label on the lot page and the seller page (owner decision,
 * 2026-11-29; ADR 0017). It says nothing about VAT: a seller's VAT status
 * changes no amount and is kept in Account for the seller's own records.
 */
export type SellerLabel = "Dealer" | "Private seller";

/** Validator for {@link SellerLabel}. */
export const sellerLabelValidator = v.union(
  v.literal("Dealer"),
  v.literal("Private seller")
);

/**
 * The public label for a seller type: "Dealer" for dealers, "Private seller"
 * for every other type (private farmer, farming business) and when the type
 * is not set.
 *
 * @param sellerType - The seller's type, if known
 * @returns The label
 */
export function sellerLabelFor(
  sellerType: SellerType | undefined
): SellerLabel {
  return sellerType === "dealer" ? "Dealer" : "Private seller";
}

/**
 * Resolves the seller type a lot displays: the type snapshotted on the lot at
 * assignment (or set by an admin through `adminSetLotSellerVat`) when there is
 * one, else the seller's live profile. The label changes no amount, so a lot
 * assigned before the seller set a type follows the profile, and the lot page
 * then agrees with the seller page.
 *
 * @param lot - The lot's snapshotted seller type
 * @param lot.sellerType - The type snapshotted at assignment, if any
 * @param profile - The seller's live profile (or null when it is missing)
 * @returns The seller type, or undefined when not known
 */
export function resolveLotSellerType(
  lot: { sellerType?: SellerType },
  profile: { sellerType?: SellerType } | null | undefined
): SellerType | undefined {
  return lot.sellerType ?? profile?.sellerType;
}
