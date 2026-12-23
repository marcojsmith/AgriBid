/**
 * Upload registry: who uploaded each lot file and which lot it is on.
 *
 * Storage ids are not secret (a public lot's photo URL contains one), so a
 * lot may only take files its seller uploaded, and lot cleanup only deletes
 * files bound to that lot. Files from before the registry have no row: they
 * stay usable on the lot they are on, can't be attached elsewhere, and are
 * never deleted by lot cleanup (they may be shared).
 */

import { ConvexError, v } from "convex/values";

import { extractImageStorageIds, safeDelete } from "./storage";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/** What a lot file is. */
export const uploadKindValidator = v.union(
  v.literal("lot_photo"),
  v.literal("condition_report"),
  v.literal("cold_start_video"),
  v.literal("sale_banner")
);
/** The three small versions of one lot photo. */
export const photoSizesValidator = v.object({
  thumb: v.id("_storage"),
  small: v.id("_storage"),
  large: v.id("_storage"),
});
/** The three small versions of one lot photo. */
export type PhotoSizes = typeof photoSizesValidator.type;

/**
 * The files of one photo's versions.
 *
 * @param sizes - The versions.
 * @returns Their storage ids.
 */
export function versionIds(sizes: PhotoSizes): Id<"_storage">[] {
  return [sizes.thumb, sizes.small, sizes.large];
}

/** What a lot file is. */
export type UploadKind = typeof uploadKindValidator.type | "ticket_photo";

/**
 * How long after upload an unregistered file may still be claimed by the
 * first user who registers or attaches it (clients that predate
 * `registerUpload`). Older unregistered files are legacy and never claimable.
 */
export const UNREGISTERED_UPLOAD_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Shown when a lot is sent a file that is not the caller's own upload. */
export const NOT_YOUR_UPLOAD = "This file can't be used. Upload it again.";

/** Shown when the caller's upload is already on a different lot. */
export const UPLOAD_ON_ANOTHER_LOT =
  "That file is already on another listing. Upload it again.";

/**
 * Shown when a file's contents were never checked: an upload from a page
 * opened before the check existed, or a client that skipped it.
 */
export const UPLOAD_NOT_CHECKED =
  "This file hasn't been checked. Reload the page and upload it again.";

/**
 * The registry row of a storage file, if any.
 *
 * @param ctx - Query or mutation context.
 * @param storageId - The storage file.
 * @returns The row, or null for an unregistered file.
 */
export async function getUploadRow(
  ctx: QueryCtx,
  storageId: Id<"_storage">
): Promise<Doc<"uploads"> | null> {
  return await ctx.db
    .query("uploads")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .unique();
}

/**
 * Records that `userId` uploaded a file. A file already registered stays
 * with its uploader; an unregistered file can be claimed only while fresh.
 *
 * @param ctx - Mutation context.
 * @param userId - The uploader.
 * @param storageId - The uploaded file.
 * @param kind - What the file is for.
 * @returns The caller's registry row, or null when the file is missing,
 *   someone else's, or a legacy (old, unregistered) file.
 */
export async function registerUploadFor(
  ctx: MutationCtx,
  userId: string,
  storageId: Id<"_storage">,
  kind: UploadKind
): Promise<Doc<"uploads"> | null> {
  const row = await getUploadRow(ctx, storageId);
  if (row) {
    const compatible =
      (row.kind === "ticket_photo") === (kind === "ticket_photo");
    return row.userId === userId && compatible ? row : null;
  }
  const file = await ctx.db.system.get("_storage", storageId);
  const now = Date.now();
  if (!file || file._creationTime < now - UNREGISTERED_UPLOAD_WINDOW_MS) {
    return null;
  }
  const id = await ctx.db.insert("uploads", {
    storageId,
    userId,
    kind,
    createdAt: now,
  });
  return await ctx.db.get("uploads", id);
}

/**
 * Binds the caller's uploads to a lot. Refs the lot already has are left
 * alone (legacy and imported refs included). A file new to the lot must have
 * passed the content check for this kind.
 *
 * @param ctx - Mutation context.
 * @param args - What to bind.
 * @param args.userId - The seller attaching the files.
 * @param args.lotId - The lot.
 * @param args.refs - The refs being saved on the lot.
 * @param args.existingRefs - The refs the lot already had.
 * @param args.kind - What the files are.
 * @param args.notOwnedMessage - Error shown for a file that isn't the caller's.
 * @throws ConvexError when a new ref is not the caller's upload, is a small
 *   version of a photo, is already on another lot, or was not checked.
 */
export async function bindUploadsToLot(
  ctx: MutationCtx,
  args: {
    userId: string;
    lotId: Id<"lots">;
    refs: Iterable<string>;
    existingRefs: Iterable<string>;
    kind: UploadKind;
    notOwnedMessage: string;
  }
): Promise<void> {
  const existing = new Set(args.existingRefs);
  for (const ref of new Set(args.refs)) {
    if (existing.has(ref)) continue;
    const storageId = ctx.db.system.normalizeId("_storage", ref);
    const row =
      storageId === null
        ? null
        : await registerUploadFor(ctx, args.userId, storageId, args.kind);
    if (row === null || row.versionOf !== undefined) {
      throw new ConvexError(args.notOwnedMessage);
    }
    if (row.lotId === args.lotId) {
      // Back on its own lot, but only as what it already is.
      if ((row.checkedAs ?? row.kind) === args.kind) continue;
      throw new ConvexError(UPLOAD_NOT_CHECKED);
    }
    if (row.lotId !== undefined) {
      throw new ConvexError(UPLOAD_ON_ANOTHER_LOT);
    }
    if (row.checkedAs !== args.kind) throw new ConvexError(UPLOAD_NOT_CHECKED);
    await ctx.db.patch("uploads", row._id, { lotId: args.lotId });
  }
}

/**
 * Deletes one lot file, but only when the registry says the lot's seller
 * uploaded it and it is bound to this lot. Anything else (legacy files,
 * other people's files, files on another lot) is left in storage.
 *
 * @param ctx - Mutation context.
 * @param lot - The lot the file is on.
 * @param ref - The file ref (a storage id or a URL).
 * @param label - Short description for the warning log on failure.
 * @returns True when the file was deleted. When the delete fails the registry
 *   row is kept, so the orphan sweep can try again.
 */
export async function deleteOwnedLotFile(
  ctx: MutationCtx,
  lot: Pick<Doc<"lots">, "_id" | "sellerId">,
  ref: string | undefined,
  label: string
): Promise<boolean> {
  if (!ref) return false;
  const storageId = ctx.db.system.normalizeId("_storage", ref);
  if (storageId === null) return false;
  const row = await getUploadRow(ctx, storageId);
  if (row?.userId !== lot.sellerId || row.lotId !== lot._id) return false;
  if (!(await safeDelete(ctx, storageId, label))) return false;
  await ctx.db.delete("uploads", row._id);
  return true;
}

/**
 * Deletes the files of photo versions that are no longer wanted, each by the
 * same ownership rule as {@link deleteOwnedLotFile}.
 *
 * @param ctx - Mutation context.
 * @param lot - The lot the versions are on.
 * @param sizes - The versions to delete.
 * @param keep - Files still in use on the lot, which are never deleted.
 */
export async function deleteLotVersionFiles(
  ctx: MutationCtx,
  lot: Pick<Doc<"lots">, "_id" | "sellerId">,
  sizes: readonly PhotoSizes[],
  keep: ReadonlySet<string> = new Set()
): Promise<void> {
  for (const id of new Set(sizes.flatMap(versionIds))) {
    if (!keep.has(id)) await deleteOwnedLotFile(ctx, lot, id, "photo version");
  }
}

/**
 * Deletes every file a lot owns (photos and their small versions, condition
 * report, cold start video)
 * when the lot itself is deleted. See {@link deleteOwnedLotFile}.
 *
 * @param ctx - Mutation context.
 * @param lot - The lot being deleted.
 */
export async function deleteOwnedLotFiles(
  ctx: MutationCtx,
  lot: Pick<
    Doc<"lots">,
    | "_id"
    | "sellerId"
    | "images"
    | "photoSizes"
    | "conditionReportUrl"
    | "coldStartVideo"
  >
): Promise<void> {
  await deleteLotVersionFiles(ctx, lot, Object.values(lot.photoSizes ?? {}));
  for (const ref of new Set(extractImageStorageIds(lot.images))) {
    await deleteOwnedLotFile(ctx, lot, ref, "lot photo");
  }
  await deleteOwnedLotFile(
    ctx,
    lot,
    lot.conditionReportUrl,
    "condition report"
  );
  await deleteOwnedLotFile(ctx, lot, lot.coldStartVideo, "cold start video");
}
