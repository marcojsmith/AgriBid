/**
 * Fee and VAT maths, shared by the lot page (via `src/lib/vat.ts`) and the
 * server-side won-lot payment record, so the amount a buyer was promised is the
 * amount they are asked to pay.
 *
 * Pure functions with no Convex runtime imports: safe to import from `src/`.
 *
 * VAT applies only to AgriBid's own fees (owner decision, 2026-11-29; ADR
 * 0017). It supersedes the 2026-11-23 rule that added VAT to the bid for
 * VAT-registered sellers:
 * - Buyer: bid + buyer's premium + VAT on the premium. No VAT is added to the
 *   bid, whatever the seller's VAT status (the seller's price includes their
 *   own VAT).
 * - Seller: payout = sale price − commission − VAT on the commission.
 */

import { percentOfCents, rateUnits, toCents, type RateForm } from "./money";

/** The amounts a buyer pays on a lot, each rounded to whole rand. */
export interface BuyerTotal {
  /** The hammer price / bid. */
  bid: number;
  /** Buyer's premium and other buyer fees, before VAT. */
  premium: number;
  /** VAT on `premium` only. */
  vat: number;
  /** `bid + premium + vat`. */
  total: number;
}

/** Inputs for {@link calculateBuyerTotal}. */
export interface BuyerTotalInput {
  /** The hammer price / bid in rand. */
  bid: number;
  /** Buyer's premium and other buyer fees in rand (before VAT). */
  premium: number;
  /** VAT rate as a percentage from 0 to 100 (15 = 15%). */
  vatRatePct: number;
}

/**
 * Converts the buyer's premium rate stored on a lot into rand.
 *
 * `lots.resolvedBuyerPremiumPct` and `auctions.defaultBuyerPremiumPct` are
 * named "Pct" but hold a fraction (`0.05` = 5%), matching how the backend
 * multiplies them straight onto the price.
 *
 * @param bid - The hammer price in rand
 * @param premiumFraction - The stored premium rate as a fraction (0.05 = 5%)
 * @returns The premium in rand, not yet rounded
 */
export function premiumFromRate(bid: number, premiumFraction: number): number {
  return bid * premiumFraction;
}

/**
 * Treats non-finite or negative amounts as 0.
 *
 * @param n - The amount
 * @returns The amount, or 0
 */
function clean(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * VAT on a fee, in whole rand. The rate is clamped to 0-100.
 *
 * @param fee - The fee in whole rand
 * @param vatRatePct - VAT rate as a percentage
 * @returns The VAT, rounded
 */
function vatOn(fee: number, vatRatePct: number): number {
  return Math.round((fee * Math.min(100, clean(vatRatePct))) / 100);
}

/**
 * Splits what a buyer pays into bid, premium, VAT and total, all in whole rand.
 *
 * VAT is charged on the premium (and other buyer fees) only, never on the bid.
 * Rounding happens only here: the bid and premium are rounded first, VAT is
 * then rounded on the premium, and the total is the sum of the three rounded
 * parts so the displayed lines always add up. Non-finite or negative inputs
 * are treated as 0, and the VAT rate is clamped to 0-100.
 *
 * Example: R 400 000 bid, 12% premium, 15% VAT → 400 000 + 48 000 + 7 200 =
 * R 455 200, for every seller.
 *
 * @param input - Bid, premium and VAT rate
 * @returns The rounded breakdown
 */
export function calculateBuyerTotal(input: BuyerTotalInput): BuyerTotal {
  const bid = Math.round(clean(input.bid));
  const premium = Math.round(clean(input.premium));
  const vat = vatOn(premium, input.vatRatePct);
  return { bid, premium, vat, total: bid + premium + vat };
}

/** What a seller is paid on a sold lot, each part rounded to the cent. */
export interface SellerPayout {
  /** The hammer price. */
  salePrice: number;
  /** Seller's commission and other seller fees, before VAT. */
  commission: number;
  /** VAT on `commission` only. */
  vat: number;
  /** `salePrice - commission - vat`. Can be negative if fees exceed the price. */
  payout: number;
}

/** Inputs for {@link calculateSellerPayout}. */
export interface SellerPayoutInput {
  /** The hammer price in rand. */
  salePrice: number;
  /**
   * Seller fees already worked out in rand (before VAT): the fee ledger's
   * rows, or fixed fees. Added to the {@link commissionPct} share.
   */
  commission?: number;
  /**
   * A commission as a percentage of the sale price (1.5 = 1.5%), worked out
   * here to the cent ({@link sellerPercentFee}'s rule).
   */
  commissionPct?: number;
  /** VAT rate as a percentage from 0 to 100 (15 = 15%). */
  vatRatePct: number;
}

/**
 * Works out a seller's payout: sale price less the commission and VAT on the
 * commission. No VAT line applies to the sale price itself (it includes the
 * seller's own VAT, which is the seller's business).
 *
 * Calculated in cents (adminlots-r1 notes, ADR 0023): the sale price and the
 * commission are rounded to the cent, VAT is then rounded to the cent on the
 * commission, and the payout is the difference, so the lines always add up
 * (R 3 123 − R 249,84 − R 37,48 = R 2 835,68). The buyer's side stays whole
 * rand ({@link calculateBuyerTotal}). Non-finite or negative inputs are
 * treated as 0, and the VAT rate is clamped to 0-100.
 *
 * @param input - Sale price, commission and VAT rate
 * @returns The breakdown, each part in rand to the cent
 */
export function calculateSellerPayout(input: SellerPayoutInput): SellerPayout {
  const saleCents = toCents(clean(input.salePrice));
  const commissionCents =
    toCents(clean(input.commission ?? 0)) +
    percentOfCents(saleCents, rateUnits(input.commissionPct ?? 0, "percent"));
  const vatCents = percentOfCents(
    commissionCents,
    rateUnits(Math.min(100, clean(input.vatRatePct)), "percent")
  );
  return {
    salePrice: saleCents / 100,
    commission: commissionCents / 100,
    vat: vatCents / 100,
    payout: (saleCents - commissionCents - vatCents) / 100,
  };
}

/**
 * A seller percentage fee on a sale price, in rand to the cent. Fee rows, sale
 * defaults and lot snapshots store the rate as a fraction (0.015 = 1.5%); the
 * commission setting stores a percentage (1.5). Either goes through
 * `rateUnits`, the one rate conversion. Settlement's ledger rows, the legacy
 * fee line, the payout's commission fallbacks and
 * {@link calculateSellerPayout} all round through {@link percentOfCents}, so
 * the Sell estimate, the fee breakdown, Sale details and the admin list show
 * the same cents (ADR 0023).
 *
 * @param salePrice - The sale price in rand
 * @param rate - The stored rate
 * @param form - Whether `rate` is a fraction or a percentage
 * @returns The fee in rand, to the cent
 */
export function sellerPercentFee(
  salePrice: number,
  rate: number,
  form: RateForm
): number {
  return percentOfCents(toCents(clean(salePrice)), rateUnits(rate, form)) / 100;
}
