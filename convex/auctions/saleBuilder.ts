import { ConvexError } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { getMinPhotosPerLot } from "../admin/platformSettings";
import { MAX_SALE_LOTS } from "../constants";
import { updateCounter } from "../admin_utils";
import { lotNumberCounterName } from "../lib/lotCounters";
import { collectImageRefs } from "../lib/lotSpecs";
import { isProvince } from "../lib/provinces";
import { uploadedImageRefs } from "../lots/mutations/helpers";

/**
 * Loads sale members by lot number, including a sentinel for older oversized sales.
 * @param ctx - Query or mutation context.
 * @param auctionId - Target sale.
 * @returns Sale members in indexed order.
 */
export function readSaleLots(ctx: QueryCtx, auctionId: Id<"auctions">) {
  return ctx.db
    .query("lots")
    .withIndex("by_auctionId_lotNumber", (q) => q.eq("auctionId", auctionId))
    .take(MAX_SALE_LOTS + 1);
}

/**
 * Renumbers a draft and synchronises its next-number counter.
 * @param ctx - Mutation context.
 * @param auctionId - Draft sale.
 * @param lots - Complete list in the intended order.
 */
export async function numberDraftLots(
  ctx: MutationCtx,
  auctionId: Id<"auctions">,
  lots: Doc<"lots">[]
) {
  if (lots.length > MAX_SALE_LOTS) {
    throw new ConvexError("This sale has too many lots to reorder.");
  }
  await Promise.all(
    lots.map(async (lot, index) => {
      if (lot.lotNumber !== index + 1) {
        await ctx.db.patch("lots", lot._id, { lotNumber: index + 1 });
      }
    })
  );
  await updateCounter(
    ctx,
    lotNumberCounterName(auctionId),
    "total",
    lots.length,
    true
  );
}

/**
 * Checks whether a lot has a coherent reserve, including older lots with no explicit choice.
 * @param lot - Lot being checked.
 * @returns Whether the reserve and choice agree.
 */
function validSaleReserve(lot: Doc<"lots">) {
  if (!Number.isFinite(lot.reservePrice) || !Number.isFinite(lot.startingPrice))
    return false;
  if (lot.reservePrice === 0) return lot.reserveChoice !== "set";
  return (
    lot.reserveChoice !== "none" &&
    lot.reservePrice > 0 &&
    lot.reservePrice >= lot.startingPrice
  );
}

/**
 * Returns the photo count and grouped publication issues for a sale lot.
 * @param ctx - Query or mutation context.
 * @param lot - Lot being checked.
 * @param minPhotos - Configured photo minimum.
 * @returns Uploaded photo count and readiness issues.
 */
export async function checkSaleLot(
  ctx: QueryCtx,
  lot: Doc<"lots">,
  minPhotos: number
) {
  const photoCount = (await uploadedImageRefs(ctx, lot.images)).length;
  const issues: string[] = [];
  if (photoCount < minPhotos)
    issues.push(`${String(photoCount)} of ${String(minPhotos)} photos`);
  if (!validSaleReserve(lot)) {
    issues.push(
      lot.reservePrice > 0 && lot.reservePrice < lot.startingPrice
        ? "Reserve below opening bid"
        : "Invalid reserve choice or amount"
    );
  }
  if (
    !lot.collectionAddress ||
    !lot.location.trim() ||
    !isProvince(lot.province)
  ) {
    issues.push("Collection address or province missing");
  }
  if (lot.hiddenByFlags) issues.push("Hidden by reports");
  if (lot.auctionId && lot.status !== "assigned")
    issues.push("Lot is no longer assigned for bidding");
  return { photoCount, issues };
}

/**
 * Checks the sale information and lot capacity required for publication.
 * @param auction - Draft sale.
 * @param lotCount - Count including the capacity sentinel if present.
 * @param now - Current timestamp.
 * @returns Sale-level blockers.
 */
export function checkSaleDetails(
  auction: Doc<"auctions">,
  lotCount: number,
  now: number
) {
  const issues: string[] = [];
  if (!auction.title.trim()) issues.push("Add a sale name");
  if (!auction.location?.trim()) issues.push("Add a sale location");
  if (
    !Number.isFinite(auction.startTime) ||
    !Number.isFinite(auction.endTime) ||
    auction.startTime <= 0 ||
    auction.endTime <= auction.startTime ||
    auction.endTime <= now
  ) {
    issues.push("Choose valid opening and closing dates with a future close");
  }
  if (lotCount === 0) issues.push("Add at least one lot");
  if (lotCount > MAX_SALE_LOTS)
    issues.push("Reduce the sale to 100 lots or fewer");
  return issues;
}

/** Most draft sales one readiness read checks. */
export const DRAFT_SALES_CHECKED = 5;
/** Most photo references one readiness read looks up, across those sales. */
export const DRAFT_PHOTO_BUDGET = 1000;

/** Whether a draft would publish now; "unknown" when it was not checked. */
export type DraftReadiness = "ready" | "blocked" | "unknown";

/**
 * Runs the publish checks on draft sales within a fixed read budget: at most
 * {@link DRAFT_SALES_CHECKED} sales and {@link DRAFT_PHOTO_BUDGET} photo
 * lookups. Sales opening closest to now are checked first. Nothing is stored,
 * so the answer cannot go stale when a lot or setting changes.
 *
 * @param ctx - Query context
 * @param drafts - Draft sales
 * @param now - The clock (ms)
 * @returns One answer per draft id
 */
export async function checkDraftReadiness(
  ctx: QueryCtx,
  drafts: readonly Doc<"auctions">[],
  now: number
): Promise<Map<Id<"auctions">, DraftReadiness>> {
  const results = new Map<Id<"auctions">, DraftReadiness>(
    drafts.map((sale) => [sale._id, "unknown"])
  );
  const nearest = [...drafts]
    .sort((a, b) => Math.abs(a.startTime - now) - Math.abs(b.startTime - now))
    .slice(0, DRAFT_SALES_CHECKED);
  if (nearest.length === 0) return results;

  const minPhotos = await getMinPhotosPerLot(ctx);
  let budget = DRAFT_PHOTO_BUDGET;
  for (const sale of nearest) {
    const lots = await readSaleLots(ctx, sale._id);
    if (checkSaleDetails(sale, lots.length, now).length > 0) {
      results.set(sale._id, "blocked");
      continue;
    }
    let result: DraftReadiness = "ready";
    for (const lot of lots) {
      const photos = new Set(collectImageRefs(lot.images)).size;
      if (photos > budget) {
        result = "unknown";
        break;
      }
      budget -= photos;
      if ((await checkSaleLot(ctx, lot, minPhotos)).issues.length > 0) {
        result = "blocked";
        break;
      }
    }
    results.set(sale._id, result);
  }
  return results;
}
