/**
 * Upload registry API. Screens upload a file and then call
 * `uploadChecks.checkUpload`, which claims it for the caller and checks its
 * contents before any lot or sale can use it.
 */

import { ConvexError, v } from "convex/values";

import { internalMutation, mutation } from "./_generated/server";
import { UPLOAD_CANT_BE_USED } from "./constants";
import { getAuthenticatedUserId } from "./lib/auth";
import { recordPhotoSizesFor } from "./lib/photoSizes";
import {
  getUploadRow,
  photoSizesValidator,
  registerUploadFor,
  uploadKindValidator,
} from "./lib/uploads";
import { limitCaller } from "./lib/rateLimit";

/**
 * Registers a file the caller just uploaded. Idempotent for the uploader;
 * refuses someone else's file and old unregistered (legacy) files.
 *
 * Kept for tabs opened before `uploadChecks.checkUpload`: it does not check
 * the contents, so their files are refused when saved, with a reload message.
 */
export const registerUpload = mutation({
  args: { storageId: v.id("_storage"), kind: uploadKindValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    await limitCaller(ctx, "upload_register");
    const userId = await getAuthenticatedUserId(ctx);
    const row = await registerUploadFor(ctx, userId, args.storageId, args.kind);
    if (row === null) throw new ConvexError(UPLOAD_CANT_BE_USED);
    return null;
  },
});

/**
 * Records the small versions the caller made of one of their photos. All four
 * files must be the caller's own, checked as lot photos.
 *
 * @returns False when the versions are refused; the photo is used without them.
 */
export const recordPhotoSizes = mutation({
  args: { storageId: v.id("_storage"), sizes: photoSizesValidator },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    await limitCaller(ctx, "upload_sizes");
    const userId = await getAuthenticatedUserId(ctx);
    return await recordPhotoSizesFor(ctx, userId, args.storageId, args.sizes);
  },
});

/**
 * First half of the content check: claims the file for the caller and returns
 * what `_storage` knows about it.
 */
export const claimForCheck = internalMutation({
  args: { storageId: v.id("_storage"), kind: uploadKindValidator },
  returns: v.object({
    checked: v.boolean(),
    size: v.number(),
    contentType: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    await limitCaller(ctx, "upload_register");
    const userId = await getAuthenticatedUserId(ctx);
    const row = await registerUploadFor(ctx, userId, args.storageId, args.kind);
    const file = await ctx.db.system.get("_storage", args.storageId);
    if (row === null || file === null)
      throw new ConvexError(UPLOAD_CANT_BE_USED);
    return {
      checked: row.checkedAs === args.kind,
      size: file.size,
      contentType: file.contentType,
    };
  },
});

/** Second half: records that the caller's file passed the check for `kind`. */
export const markChecked = internalMutation({
  args: { storageId: v.id("_storage"), kind: uploadKindValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthenticatedUserId(ctx);
    const row = await getUploadRow(ctx, args.storageId);
    if (row?.userId !== userId) throw new ConvexError(UPLOAD_CANT_BE_USED);
    await ctx.db.patch("uploads", row._id, { checkedAs: args.kind });
    return null;
  },
});
