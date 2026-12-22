/**
 * Upload registry API: the Sell wizard registers each file right after it
 * uploads it, so the file is the seller's before any lot uses it.
 */

import { ConvexError, v } from "convex/values";

import { mutation } from "./_generated/server";
import { getAuthenticatedUserId } from "./lib/auth";
import { registerUploadFor, uploadKindValidator } from "./lib/uploads";
import { limitCaller } from "./lib/rateLimit";

/**
 * Registers a file the caller just uploaded. Idempotent for the uploader;
 * refuses someone else's file and old unregistered (legacy) files.
 */
export const registerUpload = mutation({
  args: { storageId: v.id("_storage"), kind: uploadKindValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    await limitCaller(ctx, "upload_register");
    const userId = await getAuthenticatedUserId(ctx);
    const row = await registerUploadFor(ctx, userId, args.storageId, args.kind);
    if (row === null) {
      throw new ConvexError(
        "This upload can't be used. Upload the file again."
      );
    }
    return null;
  },
});
