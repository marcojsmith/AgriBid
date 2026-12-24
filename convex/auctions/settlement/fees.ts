import { updateCounter, logAudit } from "../../admin_utils";
import { insertLotFee } from "../../lib/adminTotals";
import { sellerPercentFee } from "../../lib/buyerTotal";
import {
  isBuyerPercentageFee,
  resolveBuyerPremium,
  type ResolvedBuyerPremium,
} from "../../lib/buyerPremium";
import {
  isSellerPercentageFee,
  resolveSellerCommission,
} from "../../lib/sellerCommission";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

/**
 * A fee line item derived from a lot's auction-level defaults (the values
 * snapshotted onto the lot at assignment time).
 */
export interface ResolvedDefaultFee {
  appliedTo: "buyer" | "seller";
  /** Where the rate came from: the auction snapshot or the platform default. */
  source: "auction" | "platform";
  /** Display name shared by live estimates and the persisted ledger row. */
  feeName: string;
  rate: number;
  calculatedAmount: number;
}

/** Ledger/display name of an auction-snapshot buyer premium. */
export const AUCTION_BUYER_FEE_NAME = "Auction Buyer Premium";
/** Ledger/display name of a seller commission from the auction snapshot. */
export const AUCTION_SELLER_FEE_NAME = "Auction Seller Commission";
/** Ledger/display name of the platform default buyer premium. */
export const PLATFORM_BUYER_FEE_NAME = "Buyer Premium";
/**
 * Ledger/display name of the commission taken from the admin commission
 * setting. Its row is written with the seller payout, not at settlement.
 */
export const PLATFORM_SELLER_FEE_NAME = "Seller Commission";

/**
 * Compute the buyer/seller fee line items implied by a lot's snapshotted
 * auction fee defaults (`resolvedBuyerPremiumPct`/`resolvedSellerCommissionPct`).
 *
 * Used for live (unsettled) estimates and by settlement, which persists each
 * returned line as a `lotFees` row (`source` "auction"/"platform", no `feeId`)
 * so a settled lot's fees are read back from the ledger, never re-derived.
 *
 * The buyer side comes from the single resolved premium
 * (`resolveBuyerPremium`): it is derived only when that premium has a rate
 * (auction snapshot or platform default), never when buyer percentage fee rows
 * are the premium.
 *
 * @param lot - The lot whose resolved defaults should be applied.
 * @param salePrice - The price the percentages are applied to.
 * @param buyerPremium - The lot's single resolved buyer premium.
 * @returns Zero, one, or two fee line items (buyer and/or seller).
 */
export function computeResolvedDefaultFees(
  lot: Doc<"lots">,
  salePrice: number,
  buyerPremium: ResolvedBuyerPremium
): ResolvedDefaultFee[] {
  const fees: ResolvedDefaultFee[] = [];

  if (buyerPremium.rate !== undefined) {
    const fromAuction = buyerPremium.source === "snapshot";
    fees.push({
      appliedTo: "buyer",
      source: fromAuction ? "auction" : "platform",
      feeName: fromAuction ? AUCTION_BUYER_FEE_NAME : PLATFORM_BUYER_FEE_NAME,
      rate: buyerPremium.rate,
      calculatedAmount: Math.round(salePrice * buyerPremium.rate * 100) / 100,
    });
  }

  const sellerCommission = resolveSellerCommission(lot);
  if (sellerCommission.rate !== undefined) {
    fees.push({
      appliedTo: "seller",
      source: "auction",
      feeName: AUCTION_SELLER_FEE_NAME,
      rate: sellerCommission.rate,
      calculatedAmount: sellerPercentFee(
        salePrice,
        sellerCommission.rate,
        "fraction"
      ),
    });
  }

  return fees;
}

/**
 * Calculate fees for a lot and persist them to the database.
 * Evaluates all active platform fees and creates lotFee records
 * based on each fee's configuration (percentage or fixed, buyer/seller/both).
 * Includes an idempotency guard to skip duplicate inserts.
 *
 * The buyer premium is applied exactly once (see `resolveBuyerPremium`): the
 * auction snapshot or the platform default, or, when neither applies, the
 * active buyer percentage `platformFees` rows. The seller commission is applied
 * exactly once the same way (see `resolveSellerCommission`): the auction
 * snapshot, or else the active seller percentage rows. Fixed fees stay
 * additive.
 *
 * Everything charged is persisted to `lotFees` (the ledger): fee-row charges
 * with `source` "fee_row" and a `feeId`, and the resolved snapshot/default
 * premium and commission with `source` "auction"/"platform" and no `feeId`.
 * Fee reads of a settled lot use only these rows, so later changes to fee
 * rows, `buyer_premium_pct` or auction defaults never alter them. Re-running
 * is idempotent (existing ledger rows are never re-inserted or re-counted).
 *
 * A lot whose commission came from the admin setting gets its seller row when
 * the payout is created (`lib/sellerPayouts`, ADR 0021). The payout is then
 * fixed, so a re-run charges that seller nothing more.
 *
 * Updates aggregate fee counters (buyerTotal, sellerTotal) for efficient
 * dashboard statistics without full-table scans.
 *
 * @param ctx - The mutation context for database operations.
 * @param lot - The lot document to calculate fees for.
 * @param salesVolume - Optional override for the sale price (e.g. actual winning amount).
 * @returns Promise<void>
 * Side effects: writes new lotFee records to the database, emits audit log entries.
 * @throws Error if database operations fail.
 */
export async function calculateAndRecordFees(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  salesVolume?: number
): Promise<void> {
  const activeFees = await ctx.db
    .query("platformFees")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .collect();

  const salePrice = salesVolume ?? lot.currentPrice;
  // Exactly one buyer premium: the auction snapshot, the active buyer % fee
  // rows, or the platform default. Buyer % rows are skipped unless they are it.
  const buyerPremium = await resolveBuyerPremium(ctx, lot);
  const defaultFees = computeResolvedDefaultFees(lot, salePrice, buyerPremium);
  const chargeBuyerSide = (fee: Doc<"platformFees">): boolean =>
    buyerPremium.source === "feeRows" || !isBuyerPercentageFee(fee);
  // Likewise exactly one seller commission: the auction snapshot, or the active
  // seller % fee rows. Seller % rows are skipped when the snapshot applies.
  const sellerCommission = resolveSellerCommission(lot);
  const chargeSellerSide = (fee: Doc<"platformFees">): boolean =>
    !paidFromSetting &&
    (sellerCommission.source === "feeRows" || !isSellerPercentageFee(fee));

  if (activeFees.length === 0 && defaultFees.length === 0) {
    return;
  }

  const now = Date.now();
  let totalFees = 0;
  let buyerFeesAdded = 0;
  let sellerFeesAdded = 0;

  const existingRows = await ctx.db
    .query("lotFees")
    .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
    .collect();
  // Only the commission setting writes a "platform" row on the seller's side.
  const paidFromSetting = existingRows.some(
    (row) => row.appliedTo === "seller" && row.source === "platform"
  );

  for (const fee of activeFees) {
    const rawAmount =
      fee.feeType === "percentage" ? salePrice * fee.value : fee.value;
    const calculatedAmount = Math.round(rawAmount * 100) / 100;
    // The seller's share uses the payout's exact cents rule (ADR 0023); the
    // buyer's keeps its rounding, so buyer totals are unchanged.
    const sellerAmount =
      fee.feeType === "percentage"
        ? sellerPercentFee(salePrice, fee.value, "fraction")
        : calculatedAmount;

    if (
      (fee.appliesTo === "both" || fee.appliesTo === "seller") &&
      chargeSellerSide(fee)
    ) {
      const existing = await ctx.db
        .query("lotFees")
        .withIndex("by_lot_fee_applied", (q) =>
          q.eq("lotId", lot._id).eq("feeId", fee._id).eq("appliedTo", "seller")
        )
        .first();

      if (!existing) {
        await insertLotFee(ctx, {
          lotId: lot._id,
          feeId: fee._id,
          source: "fee_row",
          feeName: fee.name,
          appliedTo: "seller",
          feeType: fee.feeType,
          rate: fee.value,
          salePrice,
          calculatedAmount: sellerAmount,
          createdAt: now,
        });
        totalFees += sellerAmount;
        sellerFeesAdded += sellerAmount;
      }
    }

    if (
      (fee.appliesTo === "both" || fee.appliesTo === "buyer") &&
      chargeBuyerSide(fee)
    ) {
      const existing = await ctx.db
        .query("lotFees")
        .withIndex("by_lot_fee_applied", (q) =>
          q.eq("lotId", lot._id).eq("feeId", fee._id).eq("appliedTo", "buyer")
        )
        .first();

      if (!existing) {
        await insertLotFee(ctx, {
          lotId: lot._id,
          feeId: fee._id,
          source: "fee_row",
          feeName: fee.name,
          appliedTo: "buyer",
          feeType: fee.feeType,
          rate: fee.value,
          salePrice,
          calculatedAmount,
          createdAt: now,
        });
        totalFees += calculatedAmount;
        buyerFeesAdded += calculatedAmount;
      }
    }
  }

  for (const fee of defaultFees) {
    const alreadyRecorded = existingRows.some(
      (row) =>
        row.appliedTo === fee.appliedTo &&
        (row.source === "auction" || row.source === "platform")
    );
    if (alreadyRecorded) continue;

    await insertLotFee(ctx, {
      lotId: lot._id,
      source: fee.source,
      feeName: fee.feeName,
      appliedTo: fee.appliedTo,
      feeType: "percentage",
      rate: fee.rate,
      salePrice,
      calculatedAmount: fee.calculatedAmount,
      createdAt: now,
    });
    totalFees += fee.calculatedAmount;
    if (fee.appliedTo === "buyer") {
      buyerFeesAdded += fee.calculatedAmount;
    } else {
      sellerFeesAdded += fee.calculatedAmount;
    }
  }

  if (buyerFeesAdded > 0) {
    await updateCounter(ctx, "lotFees", "buyerTotal", buyerFeesAdded);
  }
  if (sellerFeesAdded > 0) {
    await updateCounter(ctx, "lotFees", "sellerTotal", sellerFeesAdded);
  }

  if (totalFees > 0) {
    await logAudit(ctx, {
      action: "CALCULATE_FEES",
      targetId: lot._id,
      targetType: "lot",
      details: `Calculated ${totalFees.toFixed(2)} in fees for lot ${lot.title}`,
    });
  }
}
