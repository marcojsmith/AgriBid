/**
 * Admin panel query functions.
 *
 * This module consolidates all read-only admin operations:
 * - Bid monitoring: getRecentBids
 * - Support: getTickets
 * - Audit: getAuditLogs
 * - Announcements: listAnnouncements
 *
 * Re-exports from specialized sub-modules:
 * - kyc.ts: getPendingKYC
 * - statistics.ts: getFinancialStats, getAdminStats, getAnnouncementStats, getSupportStats
 * - settings.ts: getSystemConfig, getSeoSettings
 * - faq.ts: getAllFaqItems
 */

import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import { query } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { provinceValidator } from "../lib/provinces";
import { MAX_RESULTS_CAP } from "../constants";
import { countUpTo, countQuery } from "../admin_utils";
import { batchFetchReadCounts, toLegacyNotification } from "../notifications";
import type { Doc, Id } from "../_generated/dataModel";

// --- Re-export specialized query modules ---

export { getPendingKYC } from "./kyc";

export {
  getFinancialStats,
  getAdminStats,
  getAnnouncementStats,
  getSupportStats,
} from "./statistics";

export {
  getSystemConfig,
  getSeoSettings,
  getBusinessInfo,
  getVatRate,
} from "./settings";

export { getAllFaqItems } from "./faq";

export {
  getPlatformFees,
  getFeeStats,
  getLotFees,
  getLotFeesForUser,
} from "./fees";

// --- Bid Monitoring ---

/**
 * Query recent bids across all lots.
 *
 * Returns a paginated list with lot titles for context.
 * Only accessible to admin users.
 */
export const getRecentBids = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("bids"),
        _creationTime: v.number(),
        lotId: v.id("lots"),
        bidderId: v.string(),
        amount: v.number(),
        timestamp: v.number(),
        status: v.optional(v.union(v.literal("valid"), v.literal("voided"))),
        auctionTitle: v.optional(v.string()),
        auctionLookupStatus: v.union(
          v.literal("FOUND"),
          v.literal("NOT_FOUND"),
          v.literal("ERROR")
        ),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
    totalCount: v.number(),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRequired"),
        v.literal("SplitRecommended"),
        v.null()
      )
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const [bidsResult, totalCount] = await Promise.all([
      ctx.db
        .query("bids")
        .withIndex("by_timestamp")
        .order("desc")
        .paginate(args.paginationOpts),
      countQuery(ctx.db.query("bids")),
    ]);

    if (bidsResult.page.length === 0) {
      return {
        ...bidsResult,
        page: [],
        totalCount,
      };
    }

    const uniqueLotIds = [...new Set(bidsResult.page.map((b) => b.lotId))];

    const lotMap = new Map<Id<"lots">, Doc<"lots"> | null | { _error: true }>();
    const failedLotIds: Id<"lots">[] = [];
    await Promise.all(
      uniqueLotIds.map(async (id) => {
        try {
          const lot = await ctx.db.get("lots", id);
          lotMap.set(id, lot);
        } catch {
          failedLotIds.push(id);
          lotMap.set(id, { _error: true });
        }
      })
    );

    if (failedLotIds.length > 0) {
      console.error(
        `Admin Monitor: Failed to fetch lot context for ${String(failedLotIds.length)} IDs:`,
        failedLotIds.slice(0, 5)
      );
    }

    const page = bidsResult.page.map((bid) => {
      const lot = lotMap.get(bid.lotId);
      let auctionTitle: string | undefined;
      let auctionLookupStatus: "FOUND" | "NOT_FOUND" | "ERROR" = "NOT_FOUND";

      if (lot) {
        if ("_error" in lot) {
          auctionLookupStatus = "ERROR";
        } else {
          // Field names are legacy (`auctionTitle`/`auctionLookupStatus`) and
          // now carry lot data; kept for compatibility with BidMonitor.
          auctionTitle = lot.title;
          auctionLookupStatus = "FOUND";
        }
      }
      return {
        _id: bid._id,
        _creationTime: bid._creationTime,
        lotId: bid.lotId,
        bidderId: bid.bidderId,
        amount: bid.amount,
        timestamp: bid.timestamp,
        status: bid.status,
        auctionTitle,
        auctionLookupStatus,
      };
    });

    return {
      ...bidsResult,
      page,
      totalCount,
    };
  },
});

// --- Support / Disputes ---

/**
 * Query support tickets by status.
 *
 * Returns paginated support tickets with filtering by status (open, resolved, closed).
 * Only accessible to admin users.
 */
export const getTickets = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(v.string()),
  },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("supportTickets"),
        _creationTime: v.number(),
        userId: v.string(),
        lotId: v.optional(v.id("lots")),
        subject: v.string(),
        message: v.string(),
        status: v.string(),
        priority: v.optional(v.string()),
        createdAt: v.number(),
        updatedAt: v.number(),
        resolvedBy: v.optional(v.string()),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
    totalCount: v.number(),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRequired"),
        v.literal("SplitRecommended"),
        v.null()
      )
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const allowedStatuses = ["open", "resolved", "closed"] as const;
    type TicketStatus = (typeof allowedStatuses)[number];

    const statusFilter = args.status as TicketStatus | undefined;
    if (statusFilter !== undefined && !allowedStatuses.includes(statusFilter)) {
      throw new Error(`Invalid status: ${statusFilter}`);
    }
    const base = () =>
      statusFilter === undefined
        ? ctx.db.query("supportTickets").withIndex("by_updatedAt")
        : ctx.db
            .query("supportTickets")
            .withIndex("by_status", (q) => q.eq("status", statusFilter));
    const [results, total] = await Promise.all([
      base()
        .order("desc")
        .paginate({
          ...args.paginationOpts,
          numItems: Math.min(args.paginationOpts.numItems, 50),
          maximumRowsRead: 100,
        }),
      countUpTo(base(), 100),
    ]);
    return {
      ...results,
      totalCount: total.count,
      page: results.page.map(
        ({
          _id,
          _creationTime,
          userId,
          lotId,
          subject,
          message,
          status,
          priority,
          createdAt,
          updatedAt,
          resolvedBy,
        }) => ({
          _id,
          _creationTime,
          userId,
          lotId,
          subject,
          message,
          status,
          priority,
          createdAt,
          updatedAt,
          resolvedBy,
        })
      ),
    };
  },
});

// --- Transport quote requests ---

/**
 * Query transport quote requests (newest first), optionally by status.
 *
 * Returns paginated rows with a total count. Only accessible to admin users.
 */
export const getTransportQuotes = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(v.union(v.literal("new"), v.literal("handled"))),
  },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("transportQuoteRequests"),
        _creationTime: v.number(),
        userId: v.optional(v.string()),
        lotId: v.optional(v.id("lots")),
        lotLabel: v.optional(v.string()),
        pickup: v.string(),
        deliveryTown: v.string(),
        deliveryProvince: provinceValidator,
        name: v.string(),
        phone: v.string(),
        notes: v.optional(v.string()),
        status: v.union(v.literal("new"), v.literal("handled")),
        createdAt: v.number(),
        handledBy: v.optional(v.string()),
        handledAt: v.optional(v.number()),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
    totalCount: v.number(),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRequired"),
        v.literal("SplitRecommended"),
        v.null()
      )
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { status } = args;
    const base = () =>
      status
        ? ctx.db
            .query("transportQuoteRequests")
            .withIndex("by_status_and_createdAt", (q) => q.eq("status", status))
        : ctx.db.query("transportQuoteRequests").withIndex("by_createdAt");
    // Bounded count: a guest-fed table must not be read in full.
    const [results, counted] = await Promise.all([
      base().order("desc").paginate(args.paginationOpts),
      base().take(MAX_RESULTS_CAP),
    ]);
    const totalCount = counted.length;
    return { ...results, totalCount };
  },
});

// --- Audit Logs ---

/**
 * Query audit logs of admin actions.
 *
 * Returns a paginated set of recent audit logs for admin review with total count.
 * Only accessible to admin users.
 */
export const getAuditLogs = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("auditLogs"),
        _creationTime: v.number(),
        adminId: v.string(),
        action: v.string(),
        targetId: v.optional(v.string()),
        targetType: v.optional(v.string()),
        details: v.optional(v.string()),
        targetCount: v.optional(v.number()),
        timestamp: v.number(),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
    totalCount: v.number(),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRequired"),
        v.literal("SplitRecommended"),
        v.null()
      )
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const [logsResult, totalCount] = await Promise.all([
      ctx.db
        .query("auditLogs")
        .withIndex("by_timestamp")
        .order("desc")
        .paginate(args.paginationOpts),
      countQuery(ctx.db.query("auditLogs")),
    ]);

    return {
      page: logsResult.page,
      isDone: logsResult.isDone,
      continueCursor: logsResult.continueCursor,
      totalCount,
      pageStatus: logsResult.pageStatus,
      splitCursor: logsResult.splitCursor,
    };
  },
});

// --- Announcements ---

/**
 * List all announcements with read counts.
 *
 * Returns paginated announcements with metadata about how many users have read them.
 * Only accessible to admin users.
 */
export const listAnnouncements = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("notifications"),
        _creationTime: v.number(),
        recipientId: v.string(),
        type: v.string(),
        title: v.string(),
        message: v.string(),
        isRead: v.boolean(),
        createdAt: v.number(),
        link: v.optional(v.string()),
        readCount: v.number(),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
    totalCount: v.number(),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRequired"),
        v.literal("SplitRecommended"),
        v.null()
      )
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const [announcementsResult, totalCount] = await Promise.all([
      // Range on the index, not a filter: a filter walked every user's
      // notifications to find the few announcements.
      ctx.db
        .query("notifications")
        .withIndex("by_recipient", (q) => q.eq("recipientId", "all"))
        .order("desc")
        .paginate(args.paginationOpts),
      countQuery(
        ctx.db
          .query("notifications")
          .withIndex("by_recipient", (q) => q.eq("recipientId", "all"))
      ),
    ]);

    if (announcementsResult.page.length === 0) {
      return {
        ...announcementsResult,
        page: [],
        totalCount,
      };
    }

    const announcementIds = announcementsResult.page.map((a) => a._id);
    const readCounts = await batchFetchReadCounts(ctx, announcementIds);

    // Only the legacy fields, so an announcement with kind and category
    // still matches this validator.
    const page = announcementsResult.page.map((announcement) => ({
      ...toLegacyNotification(announcement),
      readCount: readCounts.get(announcement._id) ?? 0,
    }));

    return {
      ...announcementsResult,
      page,
      totalCount,
    };
  },
});
