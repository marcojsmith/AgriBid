import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import {
  ConditionChecklistValidator,
  LotPhotoValidator,
  resolveLotPhotos,
} from "../auctions/helpers";
import { resolveSizedUrl } from "../lib/photoViews";
import { requireAdmin } from "../lib/auth";
import {
  collectImageRefs,
  driveValidator,
  REQUIRED_PHOTO_ANGLES,
  sellerTypeValidator,
} from "../lib/lotSpecs";
import { provinceValidator } from "../lib/provinces";
import { sellerLabelFor, sellerLabelValidator } from "../lib/sellerLabel";
import { resolveDisplayNames } from "../lib/userNames";
import {
  getLotApprovalBusinessDays,
  readProclaimedHolidays,
  getMinPhotosPerLot,
} from "./platformSettings";

const PAGE_LIMIT = 50;
const COUNT_LIMIT = 100;
const reportSummaryValidator = v.object({
  count: v.number(),
  reasons: v.array(
    v.union(
      v.literal("misleading"),
      v.literal("inappropriate"),
      v.literal("suspicious"),
      v.literal("other")
    )
  ),
});

async function pendingReports(ctx: QueryCtx, lotId: Id<"lots">) {
  const reports = await ctx.db
    .query("lotFlags")
    .withIndex("by_lot_status", (q) =>
      q.eq("lotId", lotId).eq("status", "pending")
    )
    .take(COUNT_LIMIT + 1);
  return {
    count: reports.length,
    reasons: [...new Set(reports.map((report) => report.reason))],
  };
}

const lotPlace = {
  _id: v.id("lots"),
  title: v.string(),
  location: v.string(),
  province: v.optional(provinceValidator),
};
const pageFields = {
  isDone: v.boolean(),
  continueCursor: v.string(),
  pageStatus: v.optional(
    v.union(v.literal("SplitRequired"), v.literal("SplitRecommended"), v.null())
  ),
  splitCursor: v.optional(v.union(v.string(), v.null())),
};

/** Queue settings and bounded counts for the review filters. */
export const getReviewSettings = query({
  args: {},
  returns: v.object({
    approvalBusinessDays: v.number(),
    /** One-off holidays the review deadline skips (`YYYY-MM-DD`). */
    proclaimedHolidays: v.array(v.string()),
    minPhotos: v.number(),
    pending: v.number(),
    returned: v.number(),
    approved: v.number(),
    drafts: v.number(),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const [
      approvalBusinessDays,
      minPhotos,
      pending,
      returned,
      drafts,
      approved,
      proclaimedHolidays,
    ] = await Promise.all([
      getLotApprovalBusinessDays(ctx),
      getMinPhotosPerLot(ctx),
      ctx.db
        .query("lots")
        .withIndex("by_status", (q) => q.eq("status", "pending_review"))
        .take(COUNT_LIMIT + 1),
      ctx.db
        .query("lots")
        .withIndex("by_status_and_rejectedAt", (q) =>
          q.eq("status", "rejected").gt("rejectedAt", undefined)
        )
        .take(COUNT_LIMIT + 1),
      ctx.db
        .query("lots")
        .withIndex("by_status", (q) => q.eq("status", "draft"))
        .take(COUNT_LIMIT + 1),
      ctx.db
        .query("lots")
        .withIndex("by_reviewDecision_and_reviewedAt", (q) =>
          q.eq("reviewDecision", "approved")
        )
        .take(COUNT_LIMIT + 1),
      readProclaimedHolidays(ctx),
    ]);
    return {
      approvalBusinessDays,
      proclaimedHolidays,
      minPhotos: Math.max(REQUIRED_PHOTO_ANGLES.length, minPhotos),
      pending: pending.length,
      returned: returned.length,
      drafts: drafts.length,
      approved: approved.length,
    };
  },
});

/** Paginated review, returned and draft rows, with a single thumbnail each. */
export const listReviewLots = query({
  args: {
    view: v.union(
      v.literal("pending"),
      v.literal("legacy"),
      v.literal("hidden"),
      v.literal("approved"),
      v.literal("returned"),
      v.literal("drafts")
    ),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    ...pageFields,
    page: v.array(
      v.object({
        ...lotPlace,
        date: v.union(v.number(), v.null()),
        thumbnail: v.optional(v.string()),
        reason: v.optional(v.string()),
        reviewer: v.optional(v.string()),
        reports: v.optional(reportSummaryValidator),
        photoCount: v.number(),
      })
    ),
  }),
  handler: async (ctx, { view, paginationOpts }) => {
    await requireAdmin(ctx);
    const lots = ctx.db.query("lots");
    const ordered = (() => {
      switch (view) {
        case "pending":
          return lots
            .withIndex("by_status_and_submittedAt", (q) =>
              q.eq("status", "pending_review").gt("submittedAt", undefined)
            )
            .filter((q) => q.neq(q.field("hiddenByFlags"), true));
        case "legacy":
          return lots
            .withIndex("by_status_and_submittedAt", (q) =>
              q.eq("status", "pending_review").eq("submittedAt", undefined)
            )
            .filter((q) => q.neq(q.field("hiddenByFlags"), true));
        case "hidden":
          return lots.withIndex(
            "by_status_and_hiddenByFlags_and_hiddenByFlagsAt",
            (q) => q.eq("status", "pending_review").eq("hiddenByFlags", true)
          );
        case "returned":
          return lots
            .withIndex("by_status_and_rejectedAt", (q) =>
              q.eq("status", "rejected").gt("rejectedAt", undefined)
            )
            .order("desc");
        case "approved":
          return lots
            .withIndex("by_reviewDecision_and_reviewedAt", (q) =>
              q.eq("reviewDecision", "approved")
            )
            .order("desc");
        case "drafts":
          return lots
            .withIndex("by_status_and_updatedAt", (q) =>
              q.eq("status", "draft")
            )
            .order("desc");
      }
    })();
    const results = await ordered.paginate({
      ...paginationOpts,
      numItems: Math.min(PAGE_LIMIT, paginationOpts.numItems),
      maximumRowsRead: PAGE_LIMIT,
    });
    const reviewers = await resolveDisplayNames(
      ctx,
      view === "approved" || view === "returned"
        ? results.page.flatMap((lot) =>
            lot.reviewedBy ? [lot.reviewedBy] : []
          )
        : []
    );
    const page = await Promise.all(
      results.page.map(async (lot) => {
        const refs = collectImageRefs(lot.images);
        return {
          _id: lot._id,
          title: lot.title,
          location: lot.location,
          province: lot.province,
          date:
            {
              pending: lot.submittedAt,
              legacy: lot.submittedAt,
              hidden: lot.hiddenByFlagsAt,
              returned: lot.rejectedAt,
              approved: lot.reviewedAt,
              drafts: lot.updatedAt,
            }[view] ?? null,
          reviewer: lot.reviewedBy ? reviewers.get(lot.reviewedBy) : undefined,
          reports:
            view === "hidden" ? await pendingReports(ctx, lot._id) : undefined,
          thumbnail: await resolveSizedUrl(ctx.storage, lot, refs[0], "small"),
          reason: view === "returned" ? lot.rejectionReason : undefined,
          photoCount: refs.length,
        };
      })
    );
    return { ...results, page };
  },
});

/** Evidence for one pending lot. The private address uses the audited mutation. */
export const getReviewLot = query({
  args: { lotId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      ...lotPlace,
      submittedAt: v.union(v.number(), v.null()),
      hiddenAt: v.optional(v.union(v.number(), v.null())),
      reports: v.optional(reportSummaryValidator),
      photos: v.array(LotPhotoValidator),
      category: v.optional(v.string()),
      make: v.string(),
      model: v.string(),
      year: v.number(),
      operatingHours: v.number(),
      drive: v.optional(driveValidator),
      powerKw: v.optional(v.number()),
      transmission: v.optional(v.string()),
      serialNumber: v.optional(v.string()),
      frontTyrePct: v.optional(v.number()),
      rearTyrePct: v.optional(v.number()),
      description: v.optional(v.string()),
      condition: v.optional(ConditionChecklistValidator),
      startingPrice: v.number(),
      reservePrice: v.number(),
      seller: v.object({
        name: v.string(),
        type: v.optional(sellerTypeValidator),
        vatRegistered: v.optional(v.boolean()),
        publicLabel: sellerLabelValidator,
        earlierLots: v.number(),
        earlierLotsCapped: v.boolean(),
      }),
    })
  ),
  handler: async (ctx, { lotId }) => {
    await requireAdmin(ctx);
    const id = ctx.db.normalizeId("lots", lotId);
    const lot = id ? await ctx.db.get("lots", id) : null;
    if (lot?.status !== "pending_review") return null;
    const [profile, earlier, category, photos, reports] = await Promise.all([
      ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", lot.sellerId))
        .unique(),
      ctx.db
        .query("lots")
        .withIndex("by_seller", (q) =>
          q.eq("sellerId", lot.sellerId).lt("_creationTime", lot._creationTime)
        )
        .take(COUNT_LIMIT + 1),
      lot.categoryId ? ctx.db.get("equipmentCategories", lot.categoryId) : null,
      resolveLotPhotos(ctx.storage, lot.images, lot.imageAngles),
      lot.hiddenByFlags === true ? pendingReports(ctx, lot._id) : undefined,
    ]);
    return {
      _id: lot._id,
      title: lot.title,
      location: lot.location,
      province: lot.province,
      submittedAt: lot.submittedAt ?? null,
      hiddenAt:
        lot.hiddenByFlags === true ? (lot.hiddenByFlagsAt ?? null) : undefined,
      reports,
      photos,
      category: category?.name,
      make: lot.make,
      model: lot.model,
      year: lot.year,
      operatingHours: lot.operatingHours,
      drive: lot.drive,
      powerKw: lot.powerKw,
      transmission: lot.transmission,
      serialNumber: lot.serialNumber,
      frontTyrePct: lot.frontTyrePct,
      rearTyrePct: lot.rearTyrePct,
      description: lot.description,
      condition: lot.conditionChecklist,
      startingPrice: lot.startingPrice,
      reservePrice: lot.reservePrice,
      seller: {
        name:
          [profile?.publicName, profile?.companyName, profile?.name].find(
            (name) => name?.trim()
          ) ?? "Unknown seller",
        type: profile?.sellerType,
        vatRegistered: profile?.vatRegistered,
        publicLabel: sellerLabelFor(profile?.sellerType),
        earlierLots: Math.min(earlier.length, COUNT_LIMIT),
        earlierLotsCapped: earlier.length > COUNT_LIMIT,
      },
    };
  },
});

/** Draft sale choices for approval, ordered by opening date. */
export const listDraftSales = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    ...pageFields,
    page: v.array(
      v.object({
        _id: v.id("auctions"),
        title: v.string(),
        startTime: v.number(),
      })
    ),
  }),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db
      .query("auctions")
      .withIndex("by_status_startTime", (q) => q.eq("status", "draft"))
      .paginate({
        ...paginationOpts,
        numItems: Math.min(PAGE_LIMIT, paginationOpts.numItems),
        maximumRowsRead: PAGE_LIMIT,
      });
    return {
      ...result,
      page: result.page.map(({ _id, title, startTime }) => ({
        _id,
        title,
        startTime,
      })),
    };
  },
});
