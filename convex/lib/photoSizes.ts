/**
 * Small versions of lot photos (thumbnail, card and large), made by the browser
 * at upload.
 *
 * They are first recorded on the original's `uploads` row. A save that puts the
 * original on a lot binds the version rows to that lot and writes
 * `lots.photoSizes`, keyed by the ref exactly as `images` holds it. Every write
 * of `lots.images` must be followed by {@link syncLotPhotoSizes}; deleting a lot
 * deletes the versions with `deleteLotVersionFiles`.
 */

import {
  deleteLotVersionFiles,
  getUploadRow,
  versionIds,
  type PhotoSizes,
} from "./uploads";
import { collectImageRefs } from "./lotSpecs";
import { safeDelete } from "./storage";
import { isLotEditableStatus } from "../lots/mutations/helpers";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** Printable ASCII that doesn't start with `$` or `_`: a legal record key. */
const FIELD_NAME = /^(?![$_])[\x20-\x7e]{1,1024}$/;

/**
 * Whether a photo ref can be a key of `lots.photoSizes`.
 *
 * @param ref - The ref.
 * @returns True when it can.
 */
export function isSizesKey(ref: string): boolean {
  return FIELD_NAME.test(ref);
}

/**
 * The version rows of an original, when all three can still be used: the file
 * exists, and the row is the owner's, made for this original, and unbound or on
 * the given lot.
 *
 * @param ctx - Mutation context.
 * @param original - The original's registry row.
 * @param sizes - The versions recorded on it.
 * @param lotId - The lot they would go on.
 * @returns The rows, or null when any of them can't be used.
 */
async function usableVersionRows(
  ctx: MutationCtx,
  original: Doc<"uploads">,
  sizes: PhotoSizes,
  lotId: Id<"lots">
): Promise<Doc<"uploads">[] | null> {
  const rows: Doc<"uploads">[] = [];
  for (const id of versionIds(sizes)) {
    const row = await getUploadRow(ctx, id);
    if (
      row?.userId !== original.userId ||
      row.versionOf !== original._id ||
      (row.lotId !== undefined && row.lotId !== lotId) ||
      row.ticketId !== undefined ||
      (await ctx.db.system.get("_storage", id)) === null
    ) {
      return null;
    }
    rows.push(row);
  }
  return rows;
}

/**
 * The versions to put on a lot for one of its photos, binding their rows to
 * the lot. A record that can no longer be used is dropped from the original.
 *
 * @param ctx - Mutation context.
 * @param lot - The lot.
 * @param ref - The photo's ref.
 * @returns The versions, or null when the photo gets none.
 */
async function claimSizes(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  ref: string
): Promise<PhotoSizes | null> {
  const storageId = ctx.db.system.normalizeId("_storage", ref);
  if (storageId === null) return null;
  const original = await getUploadRow(ctx, storageId);
  if (!original?.photoSizes) return null;
  if (original.userId !== lot.sellerId || original.lotId !== lot._id) {
    return null;
  }
  const rows = await usableVersionRows(
    ctx,
    original,
    original.photoSizes,
    lot._id
  );
  if (rows === null) {
    await ctx.db.patch("uploads", original._id, { photoSizes: undefined });
    return null;
  }
  for (const row of rows) {
    await ctx.db.patch("uploads", row._id, { lotId: lot._id });
  }
  return original.photoSizes;
}

/**
 * Makes a lot's `photoSizes` match its `images`: adds the versions recorded for
 * its photos, and removes the entries of photos it no longer has, deleting
 * their files. Never throws over a version, so a save can't fail on one.
 *
 * Only the lot says whether an entry is orphaned: photos without an upload row
 * (imported and older ones) keep their entry while they are on the lot.
 *
 * @param ctx - Mutation context.
 * @param lotId - The lot, after its images were written.
 */
export async function syncLotPhotoSizes(
  ctx: MutationCtx,
  lotId: Id<"lots">
): Promise<void> {
  const lot = await ctx.db.get("lots", lotId);
  if (!lot) return;
  const refs = new Set(collectImageRefs(lot.images));
  const current = Object.entries(lot.photoSizes ?? {});
  const kept = current.filter(([ref]) => refs.has(ref));
  const removed = current.filter(([ref]) => !refs.has(ref));
  const next = new Map(kept);
  for (const ref of refs) {
    if (next.has(ref) || !isSizesKey(ref)) continue;
    const sizes = await claimSizes(ctx, lot, ref);
    if (sizes) next.set(ref, sizes);
  }
  if (removed.length === 0 && next.size === kept.length) return;

  await ctx.db.patch("lots", lotId, {
    photoSizes: next.size > 0 ? Object.fromEntries(next) : undefined,
  });
  await deleteLotVersionFiles(
    ctx,
    lot,
    removed.map(([, sizes]) => sizes),
    new Set([...refs, ...[...next.values()].flatMap(versionIds)])
  );
}

/**
 * Whether a registry row is a lot photo the user uploaded and had checked, and
 * not a support attachment.
 *
 * @param row - The row.
 * @param userId - The user.
 * @returns True when it is.
 */
function isOwnCheckedPhoto(
  row: Doc<"uploads"> | null,
  userId: string
): row is Doc<"uploads"> {
  return (
    row?.userId === userId &&
    row.kind === "lot_photo" &&
    row.checkedAs === "lot_photo" &&
    row.ticketId === undefined
  );
}

/**
 * The rows of three files offered as new versions, when each is the user's own
 * checked photo that nothing else has: on no lot, not another photo's version
 * and without versions of its own.
 *
 * @param ctx - Mutation context.
 * @param userId - The caller.
 * @param sizes - The files.
 * @returns The rows, or null when any of them is refused.
 */
async function freeVersionRows(
  ctx: MutationCtx,
  userId: string,
  sizes: PhotoSizes
): Promise<Doc<"uploads">[] | null> {
  const rows: Doc<"uploads">[] = [];
  for (const id of versionIds(sizes)) {
    const row = await getUploadRow(ctx, id);
    if (
      !isOwnCheckedPhoto(row, userId) ||
      row.lotId !== undefined ||
      row.versionOf !== undefined ||
      row.photoSizes !== undefined ||
      (await ctx.db.system.get("_storage", id)) === null
    ) {
      return null;
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Deletes versions that were refused. A row is removed only once its file is,
 * so the orphan sweep can retry.
 *
 * @param ctx - Mutation context.
 * @param rows - Rows from {@link freeVersionRows}.
 */
async function discardVersions(
  ctx: MutationCtx,
  rows: Doc<"uploads">[]
): Promise<void> {
  for (const row of rows) {
    if (await safeDelete(ctx, row.storageId, "refused photo version")) {
      await ctx.db.delete("uploads", row._id);
    }
  }
}

/**
 * Records the versions of a photo the user uploaded. When the photo is already
 * on a lot the versions go straight onto it, but only while it is still one of
 * its photos and the seller may still edit the lot, so what was approved can't
 * be changed afterwards. Versions that arrive too late, or for a photo that
 * already has some, are deleted.
 *
 * @param ctx - Mutation context.
 * @param userId - The caller.
 * @param storageId - The original photo.
 * @param sizes - Its versions.
 * @returns True when the versions are recorded.
 */
export async function recordPhotoSizesFor(
  ctx: MutationCtx,
  userId: string,
  storageId: Id<"_storage">,
  sizes: PhotoSizes
): Promise<boolean> {
  const original = await getUploadRow(ctx, storageId);
  if (
    !isOwnCheckedPhoto(original, userId) ||
    original.versionOf !== undefined ||
    new Set([storageId, ...versionIds(sizes)]).size !== 4
  ) {
    return false;
  }
  const recorded = original.photoSizes;
  if (recorded && versionIds(recorded).join() === versionIds(sizes).join()) {
    return true;
  }
  const rows = await freeVersionRows(ctx, userId, sizes);
  if (rows === null) return false;

  const lot =
    original.lotId === undefined
      ? null
      : await ctx.db.get("lots", original.lotId);
  const tooLate =
    original.lotId !== undefined &&
    (lot?.sellerId !== userId ||
      !isLotEditableStatus(lot.status) ||
      !collectImageRefs(lot.images).includes(storageId));
  if (recorded || tooLate || lot?.photoSizes?.[storageId]) {
    await discardVersions(ctx, rows);
    return false;
  }

  await ctx.db.patch("uploads", original._id, { photoSizes: sizes });
  for (const row of rows) {
    await ctx.db.patch("uploads", row._id, { versionOf: original._id });
  }
  if (lot) await syncLotPhotoSizes(ctx, lot._id);
  return true;
}
