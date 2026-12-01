import type { FunctionReturnType } from "convex/server";
import type { api } from "convex/_generated/api";

/** One payout in the admin list. */
export type PayoutRow = FunctionReturnType<
  typeof api.admin.sellerPayouts.listPayouts
>["page"][number];

/**
 * The lot as the payout list names it: "Lot 1 · John Deere 1140", or the
 * title alone when the lot has no number.
 *
 * @param row - The payout row
 * @param row.lotNumber - The lot number, if any
 * @param row.lotTitle - The lot title
 * @returns The label
 */
export function lotLabel(
  row: Pick<PayoutRow, "lotNumber" | "lotTitle">
): string {
  return row.lotNumber === undefined
    ? row.lotTitle
    : `Lot ${String(row.lotNumber)} · ${row.lotTitle}`;
}
