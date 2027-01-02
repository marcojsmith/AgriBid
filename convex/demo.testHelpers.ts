/**
 * Fixtures for tests of demo data: a demo sale and its lots, written straight
 * to the database.
 */
import type { TestConvex } from "convex-test";

import type { Id } from "./_generated/dataModel";
import { updateCounter } from "./admin_utils";
import { reconcileBrowseProjection } from "./browseProjection";
import { insertBid } from "./lib/bidderNumbers";
import { DEMO_BIDDER_IDS, DEMO_CATALOGUE_SEED_PREFIX } from "./lib/demoData";
import { saleWindow, type SaleRole } from "./lib/demoTimeline";
import { bidCounterName, syncAuctionLotCount } from "./lib/lotCounters";
import type schema from "./schema";

type Context = TestConvex<typeof schema>;

/**
 * Stores a tiny file so lots can hold real storage ids.
 *
 * @param t - Test context
 * @returns The storage id
 */
export async function storePhoto(t: Context): Promise<string> {
  return await t.run(async (ctx) => ctx.storage.store(new Blob(["x"])));
}

/**
 * Creates a demo sale of the given role at its place on the timeline.
 *
 * @param t - Test context
 * @param role - Timeline role
 * @param key - Distinguishes the sale's `seedId`
 * @param closedOrder - Closed order
 * @returns The auction id
 */
export async function makeDemoSale(
  t: Context,
  role: SaleRole,
  key: string,
  closedOrder = 0
): Promise<Id<"auctions">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("auctions", {
      title: `Sale ${key}`,
      description: "d",
      ...saleWindow(role, closedOrder, now),
      defaultBuyerPremiumPct: 0.12,
      defaultSellerCommissionPct: 0.05,
      seedId: `${DEMO_CATALOGUE_SEED_PREFIX}auction:${key}`,
      demoRole: role,
      demoOrder: closedOrder,
      createdBy: "system:test",
      createdAt: now,
      updatedAt: now,
    });
  });
}

/** One demo lot to insert. */
export interface DemoLotSpec {
  title?: string;
  /** Storage ids, lead photo first. */
  photos?: string[];
  /** A closed lot with its one winning demo bid; otherwise open. */
  sold?: boolean;
  sellerId?: string;
}

/** The opening price of every fixture lot. */
const OPENING_PRICE = 100_000;

/**
 * Inserts lots into a demo sale, numbered from 1, in the "Tractor" category.
 *
 * @param t - Test context
 * @param saleId - The sale
 * @param specs - One per lot
 * @returns The lot ids, in order
 */
export async function insertDemoLots(
  t: Context,
  saleId: Id<"auctions">,
  specs: DemoLotSpec[]
): Promise<Id<"lots">[]> {
  return await t.run(async (ctx) => {
    const sale = await ctx.db.get("auctions", saleId);
    if (!sale) throw new Error("Missing sale");
    const category =
      (await ctx.db
        .query("equipmentCategories")
        .withIndex("by_name", (q) => q.eq("name", "Tractor"))
        .first()) ?? null;
    const categoryId =
      category?._id ??
      (await ctx.db.insert("equipmentCategories", {
        name: "Tractor",
        isActive: true,
      }));
    const ids: Id<"lots">[] = [];
    for (const [index, spec] of specs.entries()) {
      const photos = spec.photos ?? [];
      const winnerId = spec.sold ? DEMO_BIDDER_IDS[0] : undefined;
      const status = spec.sold ? "sold" : "assigned";
      const lotId = await ctx.db.insert("lots", {
        title: spec.title ?? `Tractor ${index.toString()}`,
        make: "Massey Ferguson",
        model: "290",
        year: 0,
        operatingHours: 0,
        location: "Pretoria, Gauteng",
        categoryId,
        sellerId: spec.sellerId ?? "demo-seller",
        status,
        auctionId: saleId,
        lotNumber: index + 1,
        images:
          photos.length > 0
            ? { front: photos[0], additional: photos.slice(1) }
            : { additional: [] },
        startingPrice: OPENING_PRICE,
        currentPrice: OPENING_PRICE,
        reservePrice: OPENING_PRICE,
        minIncrement: 2_500,
        settledAt: spec.sold ? sale.endTime : undefined,
        winnerId,
        resolvedBuyerPremiumPct: 0.12,
        premiumSource: "auction",
        seedId: `${DEMO_CATALOGUE_SEED_PREFIX}lot:${saleId}:${index.toString()}`,
        createdAt: Date.now(),
      });
      await syncAuctionLotCount(ctx, null, {
        status,
        auctionId: saleId,
        hiddenByFlags: undefined,
      });
      if (winnerId) {
        await insertBid(ctx, {
          lotId,
          bidderId: winnerId,
          amount: OPENING_PRICE,
          timestamp: sale.endTime - 60_000,
          status: "valid",
        });
        await updateCounter(ctx, bidCounterName(lotId), "total", 1, true);
      }
      await reconcileBrowseProjection(ctx, lotId);
      ids.push(lotId);
    }
    return ids;
  });
}
