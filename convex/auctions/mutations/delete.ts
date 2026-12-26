import { v, ConvexError } from "convex/values";

import { mutation } from "../../_generated/server";
import { requireAdmin, getAuthenticatedUserId } from "../../lib/auth";
import {
  deleteOwnedLotFile,
  deleteOwnedLotFiles,
  getUploadRow,
  UNREGISTERED_UPLOAD_WINDOW_MS,
} from "../../lib/uploads";
import { DELETE_UPLOAD_SCAN_CAP } from "../../constants";
import {
  describeCandidate,
  mentionsFile,
  type SweepCandidate,
} from "../../lib/storageReferences";
import { logAudit, updateCounter } from "../../admin_utils";
import { clearBidderNumbers } from "../../lib/bidderNumbers";
import { removeLotWatchData } from "../../lib/lotCounters";
import {
  assertLotOwnership,
  assertLotEditable,
} from "../../lots/mutations/helpers";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { rateLimited } from "../../lib/rateLimit";
import { reconcileBrowseProjection } from "../../browseProjection";

/**
 * Tables `deleteUpload` looks through for a use of the file, by id or URL.
 * None has an index on file ids.
 */
const USE_TABLES = [
  "auctions",
  "pendingPlainDeletes",
  "lots",
  "profiles",
  "legalPages",
  "faqItems",
  "settings",
] as const;

/**
 * Why an upload must stay in storage, or null when it may be deleted. It may
 * only when it is the caller's unattached upload (or a recent file with no
 * registry row) and nothing uses it. A registry row is not proof of that: any
 * signed-in user can claim a fresh unregistered file, such as an imported lot
 * photo.
 *
 * Each table is read newest first, up to `DELETE_UPLOAD_SCAN_CAP` rows. A table
 * with more keeps the file, except lots and profiles when the file has a
 * registry row: otherwise cleanup would stop once there were that many.
 *
 * @param ctx - Mutation context.
 * @param file - The file.
 * @param row - Its registry row, if any.
 * @param userId - The caller.
 * @returns The reason to keep it, or null.
 */
async function reasonToKeep(
  ctx: MutationCtx,
  file: SweepCandidate,
  row: Doc<"uploads"> | null,
  userId: string
): Promise<string | null> {
  if (row) {
    if (row.userId !== userId) return "uploaded by someone else";
    if (row.lotId !== undefined || row.ticketId !== undefined) {
      return "attached to a lot or ticket";
    }
  } else {
    const stored = await ctx.db.system.get("_storage", file.storageId);
    const oldest = Date.now() - UNREGISTERED_UPLOAD_WINDOW_MS;
    if (!stored || stored._creationTime < oldest) {
      return "no upload record and not a recent upload";
    }
  }

  const document = await ctx.db
    .query("registrationDocuments")
    .withIndex("by_storageId", (q) => q.eq("storageId", file.storageId))
    .first();
  if (document) return "a registration document";

  for (const table of USE_TABLES) {
    const rows = await ctx.db
      .query(table)
      .order("desc")
      .take(DELETE_UPLOAD_SCAN_CAP + 1);
    if (mentionsFile(rows, file)) return `in use in ${table}`;
    const mayBePartial =
      row !== null && (table === "lots" || table === "profiles");
    if (rows.length > DELETE_UPLOAD_SCAN_CAP && !mayBePartial) {
      return `too many rows in ${table} to check`;
    }
  }
  return null;
}

/**
 * Handler for deleting an upload that was never used, such as a sale banner
 * refused or not saved. A file that may be in use is kept (with a warning);
 * the orphan sweep removes it later if nothing uses it.
 *
 * @param ctx - The mutation context.
 * @param args - The arguments for the deletion.
 * @param args.storageId - The storage ID of the item to delete
 * @returns Promise<null>
 */
export const deleteUploadHandler = async (
  ctx: MutationCtx,
  args: { storageId: Id<"_storage"> }
) => {
  await requireAdmin(ctx);
  const userId = await getAuthenticatedUserId(ctx);

  const file = await describeCandidate(ctx, args.storageId);
  if (file.urlKey === null) {
    console.warn(
      `Attempted to delete non-existent storage item: ${args.storageId}`
    );
    return null;
  }

  const row = await getUploadRow(ctx, args.storageId);
  const reason = await reasonToKeep(ctx, file, row, userId);
  if (reason !== null) {
    console.warn(`Kept upload ${args.storageId}: ${reason}`);
    return null;
  }

  // A failure throws, so the registry row stays with the file.
  await ctx.storage.delete(args.storageId);
  if (row) await ctx.db.delete("uploads", row._id);
  return null;
};

export const deleteUpload = mutation({
  args: { storageId: v.id("_storage") },
  returns: v.null(),
  handler: deleteUploadHandler,
});

/**
 * Handler for deleting a draft lot.
 *
 * @param ctx - Mutation context
 * @param args - Arguments including the lot id
 * @param args.lotId - The ID of the lot to delete
 * @returns Object with success boolean
 */
export const deleteDraftHandler = async (
  ctx: MutationCtx,
  args: { lotId: Id<"lots"> }
) => {
  const userId = await getAuthenticatedUserId(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  assertLotOwnership(lot, userId);

  if (lot.status !== "draft") {
    throw new ConvexError("Only draft lots can be deleted");
  }

  // Only files this lot owns are deleted; legacy or shared files stay.
  await deleteOwnedLotFiles(ctx, lot);

  await removeLotWatchData(ctx, args.lotId);
  await clearBidderNumbers(ctx, args.lotId);
  await ctx.db.delete("lots", args.lotId);
  await reconcileBrowseProjection(ctx, args.lotId);
  await updateCounter(ctx, "lots", "draft", -1);
  await updateCounter(ctx, "lots", "total", -1);

  await logAudit(ctx, {
    action: "DELETE_DRAFT",
    targetId: args.lotId,
    targetType: "lot",
    details: JSON.stringify({
      sellerId: userId,
      title: lot.title,
    }),
  });

  return { success: true };
};

/**
 * Delete a draft lot.
 */
export const deleteDraft = mutation({
  args: { lotId: v.id("lots") },
  returns: v.object({ success: v.boolean() }),
  handler: rateLimited("draft_delete", deleteDraftHandler),
});

/**
 * Delete a condition report from a lot.
 * @param ctx - The mutation context.
 * @param args - The arguments for the deletion.
 * @param args.lotId - The ID of the lot
 * @returns Promise<{ success: boolean }>
 */
export const deleteConditionReportHandler = async (
  ctx: MutationCtx,
  args: { lotId: Id<"lots"> }
) => {
  const userId = await getAuthenticatedUserId(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  assertLotOwnership(lot, userId);
  assertLotEditable(lot);

  await deleteOwnedLotFile(
    ctx,
    lot,
    lot.conditionReportUrl,
    "condition report"
  );

  await ctx.db.patch("lots", args.lotId, {
    conditionReportUrl: undefined,
  });

  return { success: true };
};

export const deleteConditionReport = mutation({
  args: { lotId: v.id("lots") },
  returns: v.object({ success: v.boolean() }),
  handler: rateLimited("lot_edit", deleteConditionReportHandler),
});
