import { ConvexError } from "convex/values";

import { getErrorMessage } from "@/lib/utils";

/** Where the seller fixes a listing the server refused. */
export interface SubmitErrorHelp {
  /** The server's message, shown as is. */
  message: string;
  /** The wizard step to open, when the fix is in the wizard. */
  step?: number;
  /** True when the fix is in Account → Seller details. */
  inAccount?: boolean;
}

/** Wizard step indexes (see `STEPS`). */
const STEP_GENERAL = 0;
const STEP_MACHINE = 1;
const STEP_PHOTOS = 3;
const STEP_PRICE = 4;

/** Server refusals and where each is fixed, checked in order. */
const RULES: [RegExp, Omit<SubmitErrorHelp, "message">][] = [
  [/where (the|this) machine stands/i, { inAccount: true }],
  [/photo|upload|file/i, { step: STEP_PHOTOS }],
  [/machine type|the make|the model/i, { step: STEP_MACHINE }],
  [/the year|hours on the meter/i, { step: STEP_GENERAL }],
  [/opening bid|reserve/i, { step: STEP_PRICE }],
];

/**
 * Explains an expected refusal from save or submit (a `ConvexError`): the
 * server's message plus where to fix it. Unexpected errors return null so
 * the caller reports them as before.
 *
 * @param error - The caught error.
 * @returns The message and the fix location, or null.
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
    return { message, inAccount: true };
  }
  const rule = RULES.find(([pattern]) => pattern.test(message));
  return rule ? { message, ...rule[1] } : null;
}
