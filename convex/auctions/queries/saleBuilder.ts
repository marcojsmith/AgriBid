import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { query } from "../../_generated/server";
import type { Doc } from "../../_generated/dataModel";
import { getMinPhotosPerLot } from "../../admin/platformSettings";
import { countUpTo } from "../../admin_utils";
import { MAX_SALE_LOTS } from "../../constants";
import { requireAdmin } from "../../lib/auth";
import { collectImageRefs } from "../../lib/lotSpecs";
import { resolveSizedUrl } from "../../lib/photoViews";
import { countLotPhotos } from "../../lots/mutations/helpers";
import type { QueryCtx } from "../../_generated/server";
import { checkSaleDetails, checkSaleLot, readSaleLots } from "../saleBuilder";

const saleStatus = v.union(
  v.literal("draft"),
  v.literal("published"),
  v.literal("closed")
);
const saleFields = {
  _id: v.id("auctions"),
  title: v.string(),
  location: v.optional(v.string()),
  startTime: v.number(),
  endTime: v.number(),
  status: saleStatus,
};
const lotFields = {
  _id: v.id("lots"),
  title: v.string(),
  location: v.string(),
  image: v.union(v.string(), v.null()),
};
const saleLot = v.object({
  ...lotFields,
  lotNumber: v.optional(v.number()),
  reservePrice: v.number(),
  province: v.optional(v.string()),
  photoCount: v.number(),
  issues: v.array(v.string()),
  assigned: v.boolean(),
  hasBids: v.boolean(),
});

function saleSummary(auction: Doc<"auctions">) {
  const { _id, title, location, startTime, endTime, status } = auction;
  return { _id, title, location, startTime, endTime, status };
}

async function lotSummary(ctx: QueryCtx, lot: Doc<"lots">) {
  const [ref] = collectImageRefs(lot.images);
  const stored = ref ? ctx.db.system.normalizeId("_storage", ref) : null;
  const image = stored
    ? ((await resolveSizedUrl(ctx.storage, lot, ref, "thumb")) ?? null)
    : ref?.startsWith("https://")
      ? ref
      : null;
  return { _id: lot._id, title: lot.title, location: lot.location, image };
}

const pageFields = {
  continueCursor: v.string(),
  isDone: v.boolean(),
  splitCursor: v.optional(v.union(v.string(), v.null())),
  pageStatus: v.optional(
    v.union(v.literal("SplitRecommended"), v.literal("SplitRequired"), v.null())
  ),
};

/** Lists recent or upcoming sales with capped indexed lot counts. */
export const listSales = query({
  args: { status: saleStatus, paginationOpts: paginationOptsValidator },
  returns: v.object({
    ...pageFields,
    page: v.array(
      v.object({ ...saleFields, count: v.number(), capped: v.boolean() })
    ),
  }),
  handler: async (ctx, { status, paginationOpts }) => {
    await requireAdmin(ctx);
    const sales = await ctx.db
      .query("auctions")
      .withIndex("by_status_endTime", (q) => q.eq("status", status))
      .order(status === "closed" ? "desc" : "asc")
      .paginate({
        ...paginationOpts,
        maximumRowsRead: 24,
        numItems: Math.min(paginationOpts.numItems, 12),
      });
    return {
      ...sales,
      page: await Promise.all(
        sales.page.map(async (auction) => ({
          ...saleSummary(auction),
          ...(await countUpTo(
            ctx.db
              .query("lots")
              .withIndex("by_auctionId", (q) => q.eq("auctionId", auction._id)),
            MAX_SALE_LOTS
          )),
        }))
      ),
    };
  },
});

/** Reads the sale and its publication checklist without exposing collection addresses. */
export const getSaleBuilder = query({
  args: { auctionId: v.id("auctions") },
  returns: v.union(
    v.null(),
    v.object({
      ...saleFields,
      description: v.optional(v.string()),
      bannerImageUrl: v.union(v.string(), v.null()),
      defaultBuyerPremiumPct: v.optional(v.number()),
      defaultSellerCommissionPct: v.optional(v.number()),
      issues: v.array(v.string()),
      capped: v.boolean(),
      minPhotos: v.number(),
      lots: v.array(saleLot),
    })
  ),
  handler: async (ctx, { auctionId }) => {
    await requireAdmin(ctx);
    const auction = await ctx.db.get("auctions", auctionId);
    if (!auction) return null;
    const [lots, minPhotos] = await Promise.all([
      readSaleLots(ctx, auctionId),
      getMinPhotosPerLot(ctx),
    ]);
    const draft = auction.status === "draft";
    return {
      ...saleSummary(auction),
      description: auction.description,
      bannerImageUrl: auction.bannerImage
        ? await ctx.storage.getUrl(auction.bannerImage)
        : null,
      defaultBuyerPremiumPct: auction.defaultBuyerPremiumPct,
      defaultSellerCommissionPct: auction.defaultSellerCommissionPct,
      issues: draft ? checkSaleDetails(auction, lots.length, Date.now()) : [],
      minPhotos,
      capped: lots.length > MAX_SALE_LOTS,
      lots: await Promise.all(
        lots.slice(0, MAX_SALE_LOTS).map(async (lot, index) => ({
          ...(await lotSummary(ctx, lot)),
          ...(draft
            ? await checkSaleLot(ctx, lot, minPhotos)
            : { photoCount: countLotPhotos(lot.images), issues: [] }),
          lotNumber: draft ? index + 1 : lot.lotNumber,
          reservePrice: lot.reservePrice,
          province: lot.province,
          assigned: lot.status === "assigned",
          hasBids:
            auction.status === "published" &&
            (await ctx.db
              .query("bids")
              .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
              .first()) !== null,
        }))
      ),
    };
  },
});

/** Lists approved lots awaiting assignment using the same status pool as lot review. */
export const listSaleCandidates = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    ...pageFields,
    page: v.array(v.object({ ...lotFields, issues: v.array(v.string()) })),
  }),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const minPhotos = await getMinPhotosPerLot(ctx);
    const lots = await ctx.db
      .query("lots")
      .withIndex("by_status_auctionId", (q) =>
        q.eq("status", "approved").eq("auctionId", undefined)
      )
      .filter((q) => q.neq(q.field("hiddenByFlags"), true))
      .paginate({
        ...paginationOpts,
        maximumRowsRead: 80,
        numItems: Math.min(paginationOpts.numItems, 20),
      });
    return {
      ...lots,
      page: await Promise.all(
        lots.page.map(async (lot) => ({
          ...(await lotSummary(ctx, lot)),
          issues: (await checkSaleLot(ctx, lot, minPhotos)).issues,
        }))
      ),
    };
  },
});
