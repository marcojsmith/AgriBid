/**
 * Test support (not a Convex module: the extra dot keeps it out of the deploy).
 */

import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { CheckedKind } from "./lib/mediaSniff";

/**
 * Registers files as `userId`'s uploads that passed the content check, as
 * `uploadChecks.checkUpload` leaves them.
 *
 * @param ctx - A `t.run` context.
 * @param userId - The uploader.
 * @param storageIds - The stored files.
 * @param kind - What they were checked as.
 */
export async function markUploadsChecked(
  ctx: MutationCtx,
  userId: string,
  storageIds: readonly string[],
  kind: CheckedKind = "lot_photo"
): Promise<void> {
  for (const id of storageIds) {
    await ctx.db.insert("uploads", {
      storageId: id as Id<"_storage">,
      userId,
      kind,
      checkedAs: kind,
      createdAt: Date.now(),
    });
  }
}
