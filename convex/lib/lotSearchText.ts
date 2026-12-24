/**
 * The text a lot is searched by (`lots.searchText`, ADR 0044). Every writer of
 * a lot's title, make, model, year, category or description must call
 * {@link syncLotSearchText} (or set `searchText` itself with
 * {@link buildLotSearchText}).
 */

import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

/** Longest search text kept, so a huge description cannot bloat lot rows. */
export const MAX_SEARCH_TEXT_LENGTH = 8000;

/** The lot fields search text is built from. Nothing else is ever indexed. */
export type SearchableLotFields = Pick<
  Doc<"lots">,
  "title" | "make" | "model" | "year" | "description"
>;

/**
 * Builds a lot's search text. Only public fields: never the address, serial
 * number, rejection reason or anything about the seller. A year of 0 means
 * unknown and is left out.
 *
 * @param lot - The lot's searchable fields
 * @param categoryName - The name of the lot's category, if it has one
 * @returns The non-empty parts joined by spaces
 */
export function buildLotSearchText(
  lot: SearchableLotFields,
  categoryName: string | undefined
): string {
  return [
    lot.title,
    lot.make,
    lot.model,
    lot.year > 0 ? String(lot.year) : "",
    categoryName,
    lot.description,
  ]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(" ")
    .slice(0, MAX_SEARCH_TEXT_LENGTH);
}

/**
 * Brings a lot's `searchText` up to date with its fields. Writes only when it
 * differs.
 *
 * @param ctx - Mutation context
 * @param lotId - The lot, after its fields were written
 * @returns True when the lot was changed
 */
export async function syncLotSearchText(
  ctx: MutationCtx,
  lotId: Id<"lots">
): Promise<boolean> {
  const lot = await ctx.db.get("lots", lotId);
  if (!lot) return false;
  const category = lot.categoryId
    ? await ctx.db.get("equipmentCategories", lot.categoryId)
    : null;
  const searchText = buildLotSearchText(lot, category?.name);
  if (lot.searchText === searchText) return false;
  await ctx.db.patch("lots", lotId, { searchText });
  return true;
}
