/**
 * Internal functions that give existing and imported lot photos their small
 * versions, behind `scripts/backfill-photo-sizes.ts` and the importer. Every
 * function here is `internal*`: it needs the deployment's admin key.
 *
 * They only add files, `uploads` rows for those files and `lots.photoSizes`
 * entries. A row is never added or changed for an original (that would make a
 * kept file deletable), and the only files deleted are versions this run has
 * just registered and could not attach.
 *
 * A version row carries `versionOf`, so it can never be saved as a photo,
 * video or report, and no `checkedAs`. See docs/runbooks/backfill-photo-sizes.md.
 */

import { v } from "convex/values";

import { internalMutation, internalQuery } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { collectImageRefs } from "./lib/lotSpecs";
import { isSizesKey } from "./lib/photoSizes";
import { safeDelete } from "./lib/storage";
import { getUploadRow, photoSizesValidator, versionIds } from "./lib/uploads";
import { isRetiredDemoLot } from "./lib/wbtImport";

/** The most lots one page reads. */
const MAX_PAGE_SIZE = 50;

/**
 * How long a registered version counts as just uploaded: the run that made it
 * may still attach or remove it.
 */
const FRESH_UPLOAD_MS = 60 * 60 * 1000;

const lotPhotosValidator = v.object({
  lotId: v.id("lots"),
  seedId: v.optional(v.string()),
  /** The photos without versions, each with where to download it. */
  photos: v.array(v.object({ ref: v.string(), url: v.string() })),
  alreadySized: v.number(),
  /** Refs that aren't stored files, so they can't have versions. */
  skipped: v.number(),
  /** A retired demo lot, which is left alone. */
  demo: v.boolean(),
});

/**
 * What a lot still needs.
 *
 * @param ctx - Query context.
 * @param lot - The lot.
 * @returns Its photos without versions, and counts of the rest.
 */
async function describeLot(ctx: QueryCtx, lot: Doc<"lots">) {
  const result = {
    lotId: lot._id,
    seedId: lot.seedId,
    photos: [] as { ref: string; url: string }[],
    alreadySized: 0,
    skipped: 0,
    demo: isRetiredDemoLot(lot),
  };
  if (result.demo) return result;
  for (const ref of new Set(collectImageRefs(lot.images))) {
    if (lot.photoSizes?.[ref]) {
      result.alreadySized++;
      continue;
    }
    const storageId = isSizesKey(ref)
      ? ctx.db.system.normalizeId("_storage", ref)
      : null;
    const url = storageId === null ? null : await ctx.storage.getUrl(storageId);
    if (url === null) result.skipped++;
    else result.photos.push({ ref, url });
  }
  return result;
}

/** One page of every lot, with the photos that have no versions yet. */
export const listPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()), numItems: v.number() },
  returns: v.object({
    lots: v.array(lotPhotosValidator),
    continueCursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const numItems = Math.max(
      1,
      Math.min(Math.floor(args.numItems), MAX_PAGE_SIZE)
    );
    const page = await ctx.db
      .query("lots")
      .paginate({ numItems, cursor: args.cursor });
    const lots = [];
    for (const lot of page.page) lots.push(await describeLot(ctx, lot));
    return {
      lots,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/** The same for the named lots, for the importer. */
export const listForSeeds = internalQuery({
  args: { seedIds: v.array(v.string()) },
  returns: v.array(lotPhotosValidator),
  handler: async (ctx, args) => {
    const lots = [];
    for (const seedId of args.seedIds.slice(0, MAX_PAGE_SIZE)) {
      const lot = await ctx.db
        .query("lots")
        .withIndex("by_seedId", (q) => q.eq("seedId", seedId))
        .first();
      if (lot) lots.push(await describeLot(ctx, lot));
    }
    return lots;
  },
});

/**
 * Every file a lot refers to.
 *
 * @param lot - The lot, or null when it is gone.
 * @returns Their refs.
 */
function lotFiles(lot: Doc<"lots"> | null): Set<string> {
  if (!lot) return new Set();
  return new Set(
    [
      ...collectImageRefs(lot.images),
      ...Object.values(lot.photoSizes ?? {}).flatMap(versionIds),
      lot.conditionReportUrl,
      lot.coldStartVideo,
    ].filter((ref): ref is string => ref !== undefined)
  );
}

/**
 * Registers one version the caller has just uploaded, before it is attached,
 * so a run that stops leaves a row the orphan sweep can act on. `versionOf`
 * points at the original's row, or, when it has none (imported and old
 * photos), at the first version's row.
 *
 * @returns The new row, or null when the file or lot can't take one.
 */
export const addVersion = internalMutation({
  args: {
    lotId: v.id("lots"),
    ref: v.string(),
    storageId: v.id("_storage"),
    groupRowId: v.optional(v.id("uploads")),
  },
  returns: v.union(v.id("uploads"), v.null()),
  handler: async (ctx, args) => {
    const lot = await ctx.db.get("lots", args.lotId);
    if (!lot || isRetiredDemoLot(lot)) return null;
    const file = await ctx.db.system.get("_storage", args.storageId);
    const now = Date.now();
    if (
      !file ||
      file._creationTime < now - FRESH_UPLOAD_MS ||
      lotFiles(lot).has(args.storageId) ||
      (await getUploadRow(ctx, args.storageId)) !== null
    ) {
      return null;
    }
    const originalId = ctx.db.system.normalizeId("_storage", args.ref);
    const original =
      originalId === null ? null : await getUploadRow(ctx, originalId);
    const group =
      args.groupRowId === undefined
        ? null
        : await ctx.db.get("uploads", args.groupRowId);
    const versionOf =
      original?._id ??
      (group?.versionOf !== undefined && group.lotId === lot._id
        ? group._id
        : undefined);
    const rowId = await ctx.db.insert("uploads", {
      storageId: args.storageId,
      userId: lot.sellerId,
      kind: "lot_photo",
      lotId: lot._id,
      createdAt: now,
      versionOf,
    });
    if (versionOf === undefined) {
      await ctx.db.patch("uploads", rowId, { versionOf: rowId });
    }
    return rowId;
  },
});

/**
 * Deletes versions that were just registered and are on no lot. Anything else
 * is left: an original, a checked file, another lot's file, one the lot refers
 * to, or one from an earlier run.
 *
 * @param ctx - Mutation context.
 * @param lotId - The lot they were registered for.
 * @param storageIds - The files.
 * @returns How many were deleted.
 */
async function discardVersions(
  ctx: MutationCtx,
  lotId: Id<"lots">,
  storageIds: readonly Id<"_storage">[]
): Promise<number> {
  const used = lotFiles(await ctx.db.get("lots", lotId));
  let deleted = 0;
  for (const id of new Set(storageIds)) {
    const row = await getUploadRow(ctx, id);
    if (
      row?.lotId !== lotId ||
      row.versionOf === undefined ||
      row.checkedAs !== undefined ||
      row.createdAt < Date.now() - FRESH_UPLOAD_MS ||
      used.has(id) ||
      !(await safeDelete(ctx, id, "unattached photo version"))
    ) {
      continue;
    }
    await ctx.db.delete("uploads", row._id);
    deleted++;
  }
  return deleted;
}

/** Removes the versions of a photo the run could not finish. */
export const discard = internalMutation({
  args: { lotId: v.id("lots"), storageIds: v.array(v.id("_storage")) },
  returns: v.number(),
  handler: async (ctx, args) =>
    await discardVersions(ctx, args.lotId, args.storageIds),
});

/**
 * Puts three registered versions on a lot, while the photo is still one of its
 * photos and has none. Otherwise they are deleted.
 *
 * @returns "attached" (also when these versions are already there), or
 *   "refused".
 */
export const attach = internalMutation({
  args: {
    lotId: v.id("lots"),
    ref: v.string(),
    sizes: photoSizesValidator,
  },
  returns: v.union(v.literal("attached"), v.literal("refused")),
  handler: async (ctx, args) => {
    const lot = await ctx.db.get("lots", args.lotId);
    const ids = versionIds(args.sizes);
    const current = lot?.photoSizes?.[args.ref];
    if (current && versionIds(current).join() === ids.join()) {
      return "attached";
    }
    let usable =
      lot !== null &&
      !isRetiredDemoLot(lot) &&
      !current &&
      isSizesKey(args.ref) &&
      collectImageRefs(lot.images).includes(args.ref) &&
      new Set(ids).size === ids.length;
    const used = lotFiles(lot);
    for (const id of usable ? ids : []) {
      const row = await getUploadRow(ctx, id);
      usable &&=
        row !== null &&
        row.userId === lot?.sellerId &&
        row.lotId === args.lotId &&
        row.versionOf !== undefined &&
        !used.has(id) &&
        (await ctx.db.system.get("_storage", id)) !== null;
    }
    if (lot && usable) {
      await ctx.db.patch("lots", args.lotId, {
        photoSizes: { ...lot.photoSizes, [args.ref]: args.sizes },
      });
      return "attached";
    }
    await discardVersions(ctx, args.lotId, ids);
    return "refused";
  },
});
