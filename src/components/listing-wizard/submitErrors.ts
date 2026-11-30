import { ConvexError } from "convex/values";

import type { SellStep } from "@/lib/sellForm";
import { getErrorMessage } from "@/lib/utils";

/** Where the seller fixes a listing the server refused. */
export interface SubmitErrorHelp {
  /** The server's message, shown as is. */
  message: string;
  /** The wizard step to open. */
  step: SellStep;
}

/** Server refusals and the step each is fixed on, checked in order. */
const RULES: [RegExp, SellStep][] = [
  [/photo|upload|file|video/i, 1],
  [
    /stands|machine type|the make|the model|the year|hours on the meter|title|description/i,
    2,
  ],
  [/opening bid|reserve/i, 3],
];

/**
 * Explains an expected refusal from save or send (a `ConvexError`): the
 * server's message plus the step that fixes it. Missing seller details
 * (`SELLER_DETAILS_REQUIRED`: ID check, seller type, VAT) open Review, where
 * the seller-details gate links to the right page. Unexpected errors return
 * null so the caller reports them.
 *
 * @param error - The caught error.
 * @returns The message and the step, or null.
 */
export function explainSubmitError(error: unknown): SubmitErrorHelp | null {
  if (!(error instanceof ConvexError)) return null;
  const message = getErrorMessage(error);
  const data: unknown = error.data;
  if (
    typeof data === "object" &&
    data !== null &&
    "code" in data &&
    data.code === "SELLER_DETAILS_REQUIRED"
  ) {
    return { message, step: 4 };
  }
  const rule = RULES.find(([pattern]) => pattern.test(message));
  return rule ? { message, step: rule[1] } : null;
}
