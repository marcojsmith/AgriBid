import { updateCounter, logAudit } from "../../admin_utils";
import { deleteOwnedLotFiles } from "../../lib/uploads";
import { clearBidderNumbers } from "../../lib/bidderNumbers";
import { removeLotWatchData } from "../../lib/lotCounters";
import {
  DRAFT_RETENTION_MS,
  CLEANUP_BATCH_SIZE,
  DRAFT_RETENTION_DAYS,
} from "../../constants";
import type { MutationCtx } from "../../_generated/server";

/**
 * Handler for cleaning up abandoned draft lots.
 * Uses batching to stay within Convex mutation limits.
 *
 * @param ctx - The mutation context.
 * @param args - The arguments for the cleanup.
 * @param args.system - Whether this is a system-initiated cleanup (default: true).
 * @returns Object containing the number of deleted lots and errors encountered.
 */
export const cleanupDraftsHandler = async (
  ctx: MutationCtx,
  args: { system?: boolean } = { system: true }
) => {
  const cutoffTime = Date.now() - DRAFT_RETENTION_MS;

  // Process in batches to avoid hitting Convex limits. A draft is abandoned
  // when its last seller save (`updatedAt`, set by the Sell wizard, withdraw
  // and reopening a rejected lot) is past the cutoff, not just its creation:
  // a lot created long ago and withdrawn yesterday must survive. Rows from
  // before `updatedAt` existed fall back to their creation time. Both reads
  // are index ranges, so recently saved drafts are never scanned.
  const legacyDrafts = await ctx.db
    .query("lots")
    .withIndex("by_status_and_updatedAt", (q) =>
      q
        .eq("status", "draft")
        .eq("updatedAt", undefined)
        .lte("_creationTime", cutoffTime)
    )
    .take(CLEANUP_BATCH_SIZE);
  const savedDrafts =
    legacyDrafts.length < CLEANUP_BATCH_SIZE
      ? await ctx.db
          .query("lots")
          .withIndex("by_status_and_updatedAt", (q) =>
            q
              .eq("status", "draft")
              .gte("updatedAt", 0)
              .lte("updatedAt", cutoffTime)
          )
          .take(CLEANUP_BATCH_SIZE - legacyDrafts.length)
      : [];
  const oldDrafts = [...legacyDrafts, ...savedDrafts];

  let deleted = 0;
  let errors = 0;

  for (const lot of oldDrafts) {
    try {
      // Only files this lot owns are deleted; legacy or shared files stay.
      await deleteOwnedLotFiles(ctx, lot);

      await removeLotWatchData(ctx, lot._id);
      await clearBidderNumbers(ctx, lot._id);
      await ctx.db.delete("lots", lot._id);
      deleted++;
    } catch (e) {
      console.error(`Failed to delete draft lot: ${lot._id}`, e);
      errors++;
    }
  }

  if (deleted > 0) {
    await logAudit(ctx, {
      action: "CLEANUP_DRAFT_LOTS",
      targetType: "system",
      system: args.system ?? true,
      details: JSON.stringify({
        deletedCount: deleted,
        errorCount: errors,
        cutoffTime: new Date(cutoffTime).toISOString(),
        retentionDays: DRAFT_RETENTION_DAYS,
      }),
    });

    await updateCounter(ctx, "lots", "total", -deleted);
    await updateCounter(ctx, "lots", "draft", -deleted);
  }

  console.warn(
    `Cleanup: deleted ${deleted.toString()} draft lots, ${errors.toString()} errors`
  );

  return { deleted, errors };
};
