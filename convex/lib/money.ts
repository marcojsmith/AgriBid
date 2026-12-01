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
 * How a rate is stored: as a fraction (0.08, on fee rows, sale defaults and
 * lot snapshots) or as a percentage (8, in settings and the VAT rate).
 */
export type RateForm = "fraction" | "percent";

/**
 * A rate as a whole number of "percent × 10 000" units: 8% is 80 000 and
 * 0.0065% is 65. Only {@link rateUnits} makes one, and {@link percentOfCents}
 * takes nothing else, so every rate is converted in one place.
 */
export type RateUnits = number & { readonly rateUnits: unique symbol };

/** Decimal places of a percentage that a newly entered rate may carry. */
export const RATE_PCT_DECIMALS = 4;

/**
 * Moves a positive number's decimal point `places` to the right, working on
 * its decimal digits rather than multiplying in floating point. The number is
 * read to twelve significant digits, which is ample for any rate and drops the
 * noise float arithmetic adds (`1.1 / 100` is 0.011000000000000001).
 *
 * @param value - A positive, finite number
 * @param places - How far to move the decimal point
 * @returns The whole-number digits and the digits after the new point
 */
function shiftDecimal(
  value: number,
  places: number
): { whole: string; dropped: string } {
  const [mantissa = "0", exponent = "0"] = value.toPrecision(12).split("e");
  const [intDigits = "0", fracDigits = ""] = mantissa.split(".");
  const digits = intDigits + fracDigits;
  const point = intDigits.length + Number(exponent) + places;
  if (point <= 0) return { whole: "0", dropped: "0".repeat(-point) + digits };
  const padded = digits.padEnd(point, "0");
  return { whole: padded.slice(0, point), dropped: padded.slice(point) };
}

/**
 * The one conversion of a stored rate to {@link RateUnits} (ADR 0023). It
 * accepts either form and gives the same units for the same rate: 0.08 as a
 * fraction and 8 as a percentage are both 80 000. Rates are entered to at most
 * {@link RATE_PCT_DECIMALS} decimal places of a percentage; a finer rate
 * stored before that limit rounds half up to it (0.00645% gives 65), the same
 * from either form. Zero, negative or non-finite rates give 0.
 *
 * @param value - The stored rate
 * @param form - Whether it is a fraction or a percentage
 * @returns The rate units
 */
export function rateUnits(value: number, form: RateForm): RateUnits {
  if (!Number.isFinite(value) || value <= 0) return 0 as RateUnits;
  const { whole, dropped } = shiftDecimal(
    value,
    form === "fraction" ? RATE_PCT_DECIMALS + 2 : RATE_PCT_DECIMALS
  );
  const roundUp = (dropped[0] ?? "0") >= "5";
  return Number(BigInt(whole) + BigInt(roundUp ? 1 : 0)) as RateUnits;
}

/**
 * Whether a rate carries at most {@link RATE_PCT_DECIMALS} decimal places of
 * a percentage (8.0049% yes, 8.000049% no), so {@link rateUnits} takes it
 * without rounding. Float noise from dividing by 100 does not count. Negative
 * or non-finite rates fail.
 *
 * @param value - The rate
 * @param form - Whether it is a fraction or a percentage
 * @returns True when it is precise enough to store
 */
export function hasRatePrecision(value: number, form: RateForm): boolean {
  if (!Number.isFinite(value) || value < 0) return false;
  if (value === 0) return true;
  const { dropped } = shiftDecimal(
    value,
    form === "fraction" ? RATE_PCT_DECIMALS + 2 : RATE_PCT_DECIMALS
  );
  return /^0*$/.test(dropped);
}

/**
 * A rate's share of an amount in cents, rounded half up to the cent, exactly.
 * The one rounding rule for seller payout money (ADR 0023): the commission on
 * a sale price and the VAT on that commission both go through it, so every
 * surface gets the same cents.
 *
 * Plain floating point lands a cent low on half cents (1.5% of R 1 001 is
 * 1 501.5 cents, but `1001 * 0.015 * 100` is 1501.4999…), so this works in
 * integers: the rate arrives as whole {@link RateUnits} and the product is a
 * `BigInt`, exact at any size. A negative or non-finite amount gives 0.
 *
 * @param cents - The amount in whole cents
 * @param units - The rate, from {@link rateUnits}
 * @returns The share in whole cents
 */
export function percentOfCents(cents: number, units: RateUnits): number {
  if (!Number.isFinite(cents) || cents <= 0 || units <= 0) return 0;
  const product = BigInt(Math.round(cents)) * BigInt(units);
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
