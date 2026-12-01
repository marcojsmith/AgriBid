/**
 * Awkward seller payout cases (ADR 0023), shared by the test of every surface
 * that shows a seller payout, so they all assert the same cents: the Sell
 * estimate, settlement's ledger row (what the fee breakdown shows), the payout
 * snapshot (the admin list and Sale details) and `calculateSellerPayout`
 * itself.
 *
 * Worked out by hand at 15% VAT, rounding half up to the cent: the commission
 * on the sale price, then VAT on that commission, and the payout is the
 * difference. The first three are prices where plain floating point lands a
 * cent low (1.5% of R 1 001 is R 15,015, which `1001 * 0.015 * 100` reads as
 * 1501.4999…). R 1 004 at 2.5% puts the VAT on an exact half cent. Rates
 * carry at most four decimal places of a percentage; 0.00645% is finer, as a
 * rate stored before input was limited may be, and every surface rounds it to
 * 0.0065% the same way, whether it is stored as a fraction or a percentage.
 */

/** One sale price and commission rate, with the cents every surface shows. */
export interface SellerPayoutCase {
  /** What makes the case awkward. */
  label: string;
  /** The hammer price (or Sell reserve) in whole rand. */
  salePrice: number;
  /** The seller commission as a percentage (1.5 = 1.5%). */
  commissionPct: number;
  /** The commission in rand, to the cent. */
  commission: number;
  /** VAT on the commission in rand, to the cent. */
  vat: number;
  /** What the seller receives in rand, to the cent. */
  payout: number;
}

/** The cases, each at 15% VAT. */
export const SELLER_PAYOUT_CASES: SellerPayoutCase[] = [
  {
    label: "R 1 001 at 1.5% (commission R 15,015, a half cent)",
    salePrice: 1001,
    commissionPct: 1.5,
    commission: 15.02,
    vat: 2.25,
    payout: 983.73,
  },
  {
    label: "R 1 079 at 1.5% (commission R 16,185, a half cent)",
    salePrice: 1079,
    commissionPct: 1.5,
    commission: 16.19,
    vat: 2.43,
    payout: 1060.38,
  },
  {
    label: "R 1 013 at 7.5% (commission R 75,975, a half cent)",
    salePrice: 1013,
    commissionPct: 7.5,
    commission: 75.98,
    vat: 11.4,
    payout: 925.62,
  },
  {
    label: "R 1 004 at 2.5% (VAT R 3,765, a half cent)",
    salePrice: 1004,
    commissionPct: 2.5,
    commission: 25.1,
    vat: 3.77,
    payout: 975.13,
  },
  {
    label: "R 3 123 at 8%",
    salePrice: 3123,
    commissionPct: 8,
    commission: 249.84,
    vat: 37.48,
    payout: 2835.68,
  },
  {
    label: "R 999 999 at 8%",
    salePrice: 999_999,
    commissionPct: 8,
    commission: 79_999.92,
    vat: 11_999.99,
    payout: 907_999.09,
  },
  {
    label: "R 1 000 000 at 8.0049% (four decimal places)",
    salePrice: 1_000_000,
    commissionPct: 8.0049,
    commission: 80_049,
    vat: 12_007.35,
    payout: 907_943.65,
  },
  {
    label: "R 1 001 at 12.3456% (four decimal places)",
    salePrice: 1001,
    commissionPct: 12.3456,
    commission: 123.58,
    vat: 18.54,
    payout: 858.88,
  },
  {
    label: "R 999 999 at 0.0001% (the smallest rate)",
    salePrice: 999_999,
    commissionPct: 0.0001,
    commission: 1,
    vat: 0.15,
    payout: 999_997.85,
  },
  {
    label: "R 1 000 000 at 0.00645% (finer than new input allows)",
    salePrice: 1_000_000,
    commissionPct: 0.00645,
    commission: 65,
    vat: 9.75,
    payout: 999_925.25,
  },
];
