"use node";

/**
 * The content check every new lot file and sale banner passes before it can
 * be attached: the attach mutations refuse a file this action has not marked.
 * It is a Node action because a video can be larger than the default
 * runtime's memory.
 */

import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import { UPLOAD_CANT_BE_USED } from "./constants";
import { contentRefusal, metadataRefusal, SNIFF_BYTES } from "./lib/mediaSniff";
import { uploadKindValidator } from "./lib/uploads";

/**
 * Claims a file the caller just uploaded and checks its size and contents.
 * A refused file is left unmarked, so nothing can attach it, and the orphan
 * sweep removes it later.
 *
 * @returns The message to show when the file is refused, or null when it may
 *   be used.
 */
export const checkUpload = action({
  args: { storageId: v.id("_storage"), kind: uploadKindValidator },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args): Promise<string | null> => {
    const file: { checked: boolean; size: number; contentType?: string } =
      await ctx.runMutation(internal.uploads.claimForCheck, args);
    if (file.checked) return null;
    const early = metadataRefusal(args.kind, file.size, file.contentType);
    if (early !== null) return early;

    const blob = await ctx.storage.get(args.storageId);
    if (blob === null) {
      throw new ConvexError(UPLOAD_CANT_BE_USED);
    }
    const head = new Uint8Array(await blob.slice(0, SNIFF_BYTES).arrayBuffer());
    const refusal = contentRefusal(args.kind, head);
    if (refusal !== null) return refusal;

    await ctx.runMutation(internal.uploads.markChecked, args);
    return null;
  },
});
