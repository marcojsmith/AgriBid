import { ConvexError } from "convex/values";

import { hasRatePrecision, RATE_PCT_DECIMALS, type RateForm } from "./money";

/**
 * Refuses a newly entered rate finer than {@link RATE_PCT_DECIMALS} decimal
 * places of a percentage (8.0049% is fine, 8.000049% is not), so the payout's
 * rate units never round a rate an admin chose (ADR 0023). Used on new writes
 * only: the seller commission setting, sale fee defaults, percentage fee rows
 * and the lot's commission snapshot. Rows stored earlier are not rewritten.
 * Range checks run first; this only checks precision.
 *
 * @param label - What the rate is, to start the message ("Seller commission")
 * @param value - The rate
 * @param form - Whether it is a fraction or a percentage
 * @throws ConvexError when the rate is too fine
 */
export function assertRatePrecision(
  label: string,
  value: number,
  form: RateForm
): void {
  if (!hasRatePrecision(value, form)) {
    throw new ConvexError(
      `${label} can have at most ${String(RATE_PCT_DECIMALS)} decimal places, such as 8.0125%.`
    );
  }
}
