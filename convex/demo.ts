/**
 * The demo tool: keeps sales marked as demo data (`auctions.demoRole`) looking
 * current. It never changes a sale without that mark.
 *
 * `seed:weeklyReset` and `seed:runSeed` call {@link scheduleRetime}, which moves
 * every demo sale to its place on the timeline relative to now, resets bidding
 * on the live and upcoming sales, then decorates a few live lots with demo bids
 * and watchers.
 *
 * The reset is not safe for sales with real bidding. See the safety hold in
 * docs/runbooks/demo-data.md before running seed operations.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getCounter, updateCounter } from "./admin_utils";
import { reconcileBrowseProjection } from "./browseProjection";
import { isCurrentSaleBid, outranksBid } from "./lib/bidRank";
import { insertBid } from "./lib/bidderNumbers";
import {
  bidCounterName,
  syncAuctionLotCount,
  watcherCounterName,
} from "./lib/lotCounters";
import { DEMO_BIDDER_IDS, isDemoBidder } from "./lib/demoData";
import {
  FEATURED_DEMO_BID_COUNT,
  countLotImages,
  pickShowcaseLots,
  planDemoBids,
  saleWindow,
  shiftTimestamp,
} from "./lib/demoTimeline";

/** Nominal batch size; dense histories can approach transaction limits. */
const LOTS_PER_BATCH = 100;

/** How many live lots get demo bids and watchers. */
const DEMO_LOT_COUNT = 12;

/** How many lots of a live sale are scanned for showcase machines. */
const SHOWCASE_SCAN_LIMIT = 300;

const statusValidator = v.union(v.literal("published"), v.literal("closed"));
const roleValidator = v.union(
  v.literal("live"),
  v.literal("upcoming"),
  v.literal("closed")
);

/**
 * Schedules a re-time of every demo sale relative to `now`. Cheap: it only
 * reads sale rows (demo sales carry a `seedId`) and schedules one batch chain
 * per sale.
 *
 * @param ctx - Mutation context
 * @param now - Current time (ms)
 * @returns How many sales were scheduled
 */
export async function scheduleRetime(
  ctx: MutationCtx,
  now: number
): Promise<number> {
  const sales = await ctx.db
    .query("auctions")
    .withIndex("by_seedId", (q) => q.gte("seedId", ""))
    .filter((q) => q.neq(q.field("demoRole"), undefined))
    .take(50);
  let scheduled = 0;
  for (const sale of sales) {
    if (!sale.demoRole) continue;
    const window = saleWindow(sale.demoRole, sale.demoOrder ?? 0, now);
    await ctx.scheduler.runAfter(0, internal.demo.retimeBatch, {
      auctionId: sale._id,
      role: sale.demoRole,
      startTime: window.startTime,
      endTime: window.endTime,
      status: window.status,
      cursor: null,
    });
    scheduled++;
  }
  return scheduled;
}

/**
 * Removes the demo bidders' bids and watches from a live or upcoming lot and
 * puts the lot back to its opening state unless a real person has bid on it.
 *
 * @param ctx - Mutation context
 * @param lot - The lot to reset
 */
async function resetOpenLot(ctx: MutationCtx, lot: Doc<"lots">): Promise<void> {
  const bids = await ctx.db
    .query("bids")
    .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
    .take(500);
  // A full page cannot prove that all history was examined. Preserve the lot;
  // this does not undo the sale timing change or repair an earlier batch.
  if (bids.length === 500) return;
  const watchers = await ctx.db
    .query("watchlist")
    .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
    .take(500);
  if (watchers.length === 500) return;
  const hasDemoBids = bids.some(
    (bid) => isDemoBidder(bid.bidderId) && bid.status !== "voided"
  );
  // Unstamped real history cannot be scoped safely after the sale moves.
  if (
    lot.saleAssignedAt === undefined &&
    bids.some((bid) => !isDemoBidder(bid.bidderId) && bid.status !== "voided")
  )
    return;
  const numbers = hasDemoBids
    ? await ctx.db
        .query("lotBidders")
        .withIndex("by_lotId_and_number", (q) => q.eq("lotId", lot._id))
        .take(501)
    : [];
  if (numbers.length > 500) return;
  let realBids = 0;
  let removed = 0;
  for (const bid of bids) {
    if (isDemoBidder(bid.bidderId) && bid.status !== "voided") {
      await ctx.db.delete("bids", bid._id);
      removed++;
    } else if (bid.status !== "voided" && isCurrentSaleBid(bid, lot)) {
      realBids++;
    }
  }
  if (removed > 0) {
    // A partly numbered history must use the fallback for every visible page.
    // A completely numbered one keeps its numbers, including reserved demo
    // numbers, so later bidders cannot reuse them.
    const storedIds = new Set(numbers.map((row) => row.bidderId));
    const realHistory = bids.filter(
      (bid) => !isDemoBidder(bid.bidderId) || bid.status === "voided"
    );
    if (
      realHistory.length === 0 ||
      realHistory.some((bid) => !storedIds.has(bid.bidderId))
    ) {
      for (const row of numbers) await ctx.db.delete("lotBidders", row._id);
    }
  }
  await updateCounter(ctx, bidCounterName(lot._id), "total", realBids, true);

  let realWatchers = 0;
  for (const row of watchers) {
    if (isDemoBidder(row.userId)) {
      await ctx.db.delete("watchlist", row._id);
    } else {
      realWatchers++;
    }
  }
  await updateCounter(
    ctx,
    watcherCounterName(lot._id),
    "total",
    realWatchers,
    true
  );

  if (realBids === 0) {
    await ctx.db.patch("lots", lot._id, {
      status: "assigned",
      currentPrice: lot.startingPrice,
      winnerId: undefined,
      settledAt: undefined,
      extendedEndTime: undefined,
      closingSoonNotifiedAt: undefined,
      closingSoonCursor: undefined,
      considerationDeadline: undefined,
    });
    if (lot.status === "under_consideration") {
      // Settlement released the lot's `active` slot when it entered
      // consideration; reopening it takes the slot back.
      await updateCounter(ctx, "lots", "active", 1);
    }
    await syncAuctionLotCount(ctx, lot, {
      status: "assigned",
      auctionId: lot.auctionId,
      hiddenByFlags: lot.hiddenByFlags,
    });
  } else if (
    removed > 0 &&
    (lot.status === "under_consideration" || lot.status === "assigned")
  ) {
    // The removed demo bid may have been the leader on either kind of lot.
    const candidates = bids.filter(
      (bid) =>
        !isDemoBidder(bid.bidderId) &&
        bid.status !== "voided" &&
        isCurrentSaleBid(bid, lot)
    );
    const top = candidates.reduce<Doc<"bids"> | undefined>(
      (best, bid) => (!best || outranksBid(bid, best) ? bid : best),
      undefined
    );
    if (top) {
      await ctx.db.patch("lots", lot._id, {
        currentPrice: top.amount,
        winnerId: top.bidderId,
      });
    }
  }
}

/**
 * Shifts a closed lot's settle time and its single winning bid by the amount
 * the sale moved, keeping the real sold/unsold outcome untouched.
 *
 * @param ctx - Mutation context
 * @param lot - The closed lot
 * @param delta - How far the sale moved (ms)
 */
async function shiftClosedLot(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  delta: number
): Promise<void> {
  await ctx.db.patch("lots", lot._id, {
    settledAt: shiftTimestamp(lot.settledAt, delta),
    // A lot under consideration keeps its 48h window relative to the close.
    considerationDeadline: shiftTimestamp(lot.considerationDeadline, delta),
  });
  const bids = await ctx.db
    .query("bids")
    .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
    .take(10);
  for (const bid of bids) {
    if (isDemoBidder(bid.bidderId)) {
      await ctx.db.patch("bids", bid._id, { timestamp: bid.timestamp + delta });
    }
  }
}

/**
 * One batch of a sale re-time. Uses the database cursor, including the
 * implicit tie-breaker, to walk numbered and unnumbered lots.
 *
 * The first batch (no `delta` yet) computes how far the sale moves and moves
 * the sale itself straight away, then hands `delta` to every later batch.
 * This does not coordinate overlapping chains or protect bidding and
 * settlement between batches. The operational hold remains in force.
 */
export const retimeBatch = internalMutation({
  args: {
    auctionId: v.id("auctions"),
    role: roleValidator,
    startTime: v.number(),
    endTime: v.number(),
    status: statusValidator,
    // A call without a cursor (the shape used before index cursors) stops
    // before writing; it is never converted to the new cursor.
    afterLotNumber: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    delta: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (args.cursor === undefined) {
      console.warn(
        "Stopped legacy demo retiming batch; inspect sale before recovery",
        { ...args, phase: args.delta === undefined ? "first" : "continuation" }
      );
      return null;
    }
    if ((args.cursor === null) !== (args.delta === undefined)) {
      throw new Error("Invalid demo retiming continuation");
    }
    const auction = await ctx.db.get("auctions", args.auctionId);
    if (!auction?.demoRole) return null;
    const delta = args.delta ?? args.endTime - auction.endTime;
    if (args.delta === undefined) {
      await ctx.db.patch("auctions", auction._id, {
        startTime: args.startTime,
        endTime: args.endTime,
        status: args.status,
        updatedAt: Date.now(),
      });
    }

    const page = await ctx.db
      .query("lots")
      .withIndex("by_auctionId_lotNumber", (q) =>
        q.eq("auctionId", args.auctionId)
      )
      .paginate({ cursor: args.cursor, numItems: LOTS_PER_BATCH });

    for (const lot of page.page) {
      if (args.role === "closed") {
        await shiftClosedLot(ctx, lot, delta);
      } else {
        await resetOpenLot(ctx, lot);
      }
      await reconcileBrowseProjection(ctx, lot._id);
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.demo.retimeBatch, {
        auctionId: args.auctionId,
        role: args.role,
        startTime: args.startTime,
        endTime: args.endTime,
        status: args.status,
        delta,
        cursor: page.continueCursor,
      });
      return null;
    }

    if (args.role === "live") {
      await ctx.scheduler.runAfter(0, internal.demo.seedLiveDemo, {
        auctionId: auction._id,
      });
    }
    return null;
  },
});

/**
 * Gives a few live lots a short demo bid history and some demo watchers so the
 * hero's "most engaged lot", bid counts and watcher counts are populated. Only
 * lots with a complete scan containing no non-voided bids are touched, and
 * every row uses a `mock-*` id so the
 * next reset can remove it again.
 */
export const seedLiveDemo = internalMutation({
  args: { auctionId: v.id("auctions") },
  returns: v.number(),
  handler: async (ctx, args) => {
    const auction = await ctx.db.get("auctions", args.auctionId);
    if (!auction?.demoRole) return 0;
    const now = Date.now();
    const lots = await ctx.db
      .query("lots")
      .withIndex("by_auctionId_lotNumber", (q) =>
        q.eq("auctionId", args.auctionId)
      )
      .take(SHOWCASE_SCAN_LIMIT);
    const open = lots.filter((lot) => lot.status === "assigned");
    // Decorate the best machines, so the most-engaged (featured) lot is a
    // good showcase and not a non-runner.
    const categoryNames = new Map<Id<"equipmentCategories">, string>();
    for (const lot of open) {
      if (lot.categoryId && !categoryNames.has(lot.categoryId)) {
        const category = await ctx.db.get(
          "equipmentCategories",
          lot.categoryId
        );
        categoryNames.set(lot.categoryId, category?.name ?? "");
      }
    }
    const picks = pickShowcaseLots(
      open.map((lot) => ({
        title: lot.title,
        description: lot.description,
        startingPrice: lot.startingPrice,
        photoCount: countLotImages(lot.images),
        preferred:
          lot.categoryId !== undefined &&
          categoryNames.get(lot.categoryId) === "Tractor",
      })),
      DEMO_LOT_COUNT
    );

    let decorated = 0;
    for (const [position, openIndex] of picks.entries()) {
      const lot = open[openIndex];
      const existing = await ctx.db
        .query("bids")
        .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
        .take(500);
      // A full scan cannot prove that later valid bids are absent.
      if (
        existing.length === 500 ||
        existing.some(
          (bid) => bid.status !== "voided" || !isDemoBidder(bid.bidderId)
        )
      )
        continue;

      // Do not introduce partial stored labels over unnumbered retained history.
      if (existing.length > 0) {
        const numbers = await ctx.db
          .query("lotBidders")
          .withIndex("by_lotId_and_number", (q) => q.eq("lotId", lot._id))
          .take(501);
        const numbered = new Set(numbers.map((row) => row.bidderId));
        if (
          numbers.length > 500 ||
          existing.some((bid) => !numbered.has(bid.bidderId))
        )
          continue;
      }

      // Account for all planned additions before the bounded counter read.
      const watcherCount = Math.max(1, 6 - position);
      const watchers = await ctx.db
        .query("watchlist")
        .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
        .take(500);
      if (watchers.length + watcherCount > 500) continue;
      // A proxy row may be standing even without a visible non-voided bid.
      const proxy = await ctx.db
        .query("proxy_bids")
        .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
        .first();
      if (proxy) continue;

      // The best machine (position 0) gets the longest history
      // (FEATURED_DEMO_BID_COUNT bids) and the most watchers, so it is the most
      // engaged lot. Its bidder rotation keeps the seed it always had (2).
      const featured = position === 0;
      const plan = planDemoBids(
        lot.startingPrice,
        lot.minIncrement,
        featured ? 2 : position,
        featured ? FEATURED_DEMO_BID_COUNT : undefined,
        auction.incrementTable
      );
      for (const bid of plan) {
        await insertBid(ctx, {
          lotId: lot._id,
          bidderId: bid.bidderId,
          amount: bid.amount,
          timestamp: now - bid.agoMs,
          status: "valid",
          // Demo bids belong to the lot's current assignment, like real bids.
          saleAssignedAt: lot.saleAssignedAt,
        });
      }
      await ctx.db.patch("lots", lot._id, {
        currentPrice: plan[plan.length - 1].amount,
      });
      await updateCounter(
        ctx,
        bidCounterName(lot._id),
        "total",
        plan.length,
        true
      );
      await addDemoWatchers(ctx, lot._id, watcherCount);
      decorated++;
    }
    await ctx.scheduler.runAfter(
      0,
      internal.engagement.refreshEngagementScores,
      {}
    );
    return decorated;
  },
});

/**
 * Adds demo watchers to a lot and sets its watcher counter to the real count.
 *
 * @param ctx - Mutation context
 * @param lotId - The lot
 * @param count - How many demo watchers to add
 */
async function addDemoWatchers(
  ctx: MutationCtx,
  lotId: Id<"lots">,
  count: number
): Promise<void> {
  for (const userId of DEMO_BIDDER_IDS.slice(0, count)) {
    const existing = await ctx.db
      .query("watchlist")
      .withIndex("by_user_lot", (q) =>
        q.eq("userId", userId).eq("lotId", lotId)
      )
      .first();
    if (!existing) await ctx.db.insert("watchlist", { userId, lotId });
  }
  const rows = await ctx.db
    .query("watchlist")
    .withIndex("by_lot", (q) => q.eq("lotId", lotId))
    .take(500);
  const counter = await getCounter(ctx, watcherCounterName(lotId));
  if ((counter?.total ?? 0) !== rows.length) {
    await updateCounter(
      ctx,
      watcherCounterName(lotId),
      "total",
      rows.length,
      true
    );
  }
}
