import { formatRandToCent } from "../../convex/lib/money.js";

/**
 * Groups digit characters with an ASCII space every three digits from the right.
 *
 * @param digits - Digit characters only (no sign, no decimal separator)
 * @returns The grouped digit string (e.g., "1 234 567")
 */
function groupThousands(digits: string): string {
  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end));
  }
  return groups.join(" ");
}

/**
 * Formats a numeric value as a plain number with space-grouped thousands.
 *
 * Deterministic across platforms and ICU builds: no Intl/locale dependencies.
 * The fractional part (if present) is left as-is and only the integer part is
 * grouped.
 *
 * @param amount - The numeric value to format
 * @returns The grouped number string (e.g., "150 000" or "1 234.5")
 */
export function formatNumber(amount: number): string {
  const raw = String(amount);
  const dotIndex = raw.indexOf(".");
  if (dotIndex === -1) {
    return groupThousands(raw);
  }
  return `${groupThousands(raw.slice(0, dotIndex))}.${raw.slice(dotIndex + 1)}`;
}

/**
 * Formats a numeric value as ZAR currency (South African Rand).
 *
 * Output is deterministic across platforms and ICU builds (no Intl/locale
 * dependencies): an ASCII space is used as the thousands separator and a comma
 * as the decimal separator, matching the en-ZA convention used throughout the
 * app's UI. The value is always rendered with exactly 2 decimal places.
 *
 * @param amount - The numeric value to format
 * @returns A deterministic currency string (e.g., "R 1 234,56"); negative
 *   amounts are prefixed with "-" before the symbol (e.g., "-R 100,00")
 */
export function formatCurrency(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  const [integerPart, fractionalPart = ""] = Math.abs(amount)
    .toFixed(2)
    .split(".");
  return `${sign}R ${groupThousands(integerPart)},${fractionalPart}`;
}

const NBSP = " ";

/**
 * Formats a numeric value as whole Rand for display: `R 200 000`.
 *
 * Uses no-break spaces (U+00A0) for both the symbol gap and the
 * thousands groups so a price never wraps, and drops cents (rounded to the
 * nearest rand). Deterministic: no Intl/locale dependencies. Use this for
 * display of bids, prices and fees; `formatCurrency` keeps cents for
 * statements.
 *
 * @param amount - The numeric value in rand
 * @returns The display string (e.g. "R 200 000"); negatives are "-R 100"
 */
export function formatRand(amount: number): string {
  const rounded = Math.round(Math.abs(amount));
  const sign = amount < 0 && rounded !== 0 ? "-" : "";
  return `${sign}R${NBSP}${groupThousands(String(rounded)).replace(/ /g, NBSP)}`;
}

/**
 * Formats a seller payout amount: whole rand like {@link formatRand}, with
 * cents only when there are some (`R 2 835,68`). U+00A0 spaces, so it never
 * wraps. The one helper for every payout display (ADR 0023); buyer amounts
 * stay whole rand.
 *
 * @param amount - The amount in rand
 * @returns The display string
 */
export function formatRandCents(amount: number): string {
  return formatRandToCent(amount, NBSP);
}

/** What {@link parseRands} read: a whole-rand amount, nothing, or why not. */
export interface ParsedRands {
  /** Whole rands; absent for a blank field or an error. */
  value?: number;
  /** Why the text isn't an amount. */
  error?: string;
}

/** Shown for text that isn't an amount in rands. */
export const RANDS_UNREADABLE =
  "Enter the amount in rands, for example 400 000.";
/** Shown for an amount with cents. */
export const RANDS_NO_CENTS = "Enter whole rands, without cents.";

/**
 * Reads an amount in whole rands as typed or pasted: "400000", "R 400 000",
 * "400,000", "1.250.000" and "R 400 000.00" are all R 400 000. Thousand
 * separators ("," or ".") must group by three. A decimal part ("." or ","
 * then 1 or 2 digits) of zero is dropped; any other cents are refused rather
 * than rounded, so the amount is never different from what the seller typed.
 *
 * @param text - The field text
 * @returns The amount, `{}` for a blank field, or an error
 */
export function parseRands(text: string): ParsedRands {
  const clean = text.trim().replace(/^R/i, "").replace(/\s/g, ""); // \s includes no-break spaces
  if (clean === "") return {};
  // A trailing separator is what is typed before the cents.
  const decimal = /^(.+?)[.,](\d{1,2})?$/.exec(clean);
  const whole = decimal ? decimal[1] : clean;
  const cents = decimal?.[2] ?? "";
  if (!/^\d{1,3}([.,]\d{3})*$/.test(whole) && !/^\d+$/.test(whole)) {
    return { error: RANDS_UNREADABLE };
  }
  if (/[1-9]/.test(cents)) return { error: RANDS_NO_CENTS };
  return { value: Number(whole.replace(/[.,]/g, "")) };
}
