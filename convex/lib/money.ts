/**
 * Seller payout money: rounding to cents and the rand text that shows cents
 * only when there are some (ADR 0023). Pure, with no Convex runtime imports,
 * so the server (notifications) and `src/` (amount rows, Mark paid) share it.
 *
 * Buyer amounts stay whole rand (`calculateBuyerTotal`); this is the seller
 * side only.
 */

/**
 * Converts rand to whole cents.
 *
 * @param amount - Rand
 * @returns Cents, rounded
 */
export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

/**
 * A percentage of an amount in cents, rounded half up to the cent, exactly.
 * The one rounding rule for seller payout money (ADR 0023): the commission on
 * a sale price and the VAT on that commission both go through it, so every
 * surface gets the same cents.
 *
 * Plain floating point lands a cent low on half cents (1.5% of R 1 001 is
 * 1 501.5 cents, but `1001 * 0.015 * 100` is 1501.4999…), so this works in
 * integers: the percentage is taken to four decimal places (float noise such
 * as `0.07 * 100` disappears) and the product is a `BigInt`, exact at any
 * size. Negative or non-finite inputs give 0.
 *
 * @param cents - The amount in whole cents
 * @param pct - The percentage (1.5 = 1.5%)
 * @returns The share in whole cents
 */
export function percentOfCents(cents: number, pct: number): number {
  if (!Number.isFinite(cents) || !Number.isFinite(pct)) return 0;
  if (cents <= 0 || pct <= 0) return 0;
  const perMillion = BigInt(Math.round(pct * 10_000));
  const product = BigInt(Math.round(cents)) * perMillion;
  return Number((product + BigInt(500_000)) / BigInt(1_000_000));
}

/**
 * Rounds rand to the cent.
 *
 * @param amount - Rand
 * @returns The amount, rounded to two decimals
 */
export function roundToCents(amount: number): number {
  return toCents(amount) / 100;
}

/**
 * Groups digits in threes from the right with `space`.
 *
 * @param digits - Digit characters only
 * @param space - The group separator
 * @returns The grouped digits
 */
function group(digits: string, space: string): string {
  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end));
  }
  return groups.join(space);
}

/**
 * Formats rand with cents only when there are some: `R 47 216`, or
 * `R 2 835,68` (comma decimal, as `formatCurrency`). Deterministic, no Intl.
 *
 * @param amount - Rand
 * @param space - The symbol gap and thousands separator: an ASCII space
 *   (notifications) or U+00A0 (UI, so an amount never wraps)
 * @returns The text; negatives are "-R 100,50"
 */
export function formatRandToCent(amount: number, space = " "): string {
  const cents = Math.abs(toCents(amount));
  const sign = amount < 0 && cents !== 0 ? "-" : "";
  const whole = group(String(Math.floor(cents / 100)), space);
  const fraction = cents % 100;
  return fraction === 0
    ? `${sign}R${space}${whole}`
    : `${sign}R${space}${whole},${String(fraction).padStart(2, "0")}`;
}
