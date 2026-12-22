/// <reference types="vite/client" />

/**
 * Who may read (and act on) a lot by id: every caller against a normal lot, a
 * lot of a draft sale, a lot hidden by reports and a lot waiting for review.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import schema from "./schema";
import type { Doc, Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "seller-secret";
const WINNER = "winner-1";
const ADMIN = "admin-1";
const OTHER = "other-1";
const PAGE = { numItems: 20, cursor: null };
const HOUR = 60 * 60 * 1000;

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

type LotName = "normal" | "draftSale" | "hidden" | "pending" | "unsold";
type Ids = Record<LotName, Id<"lots">> &
  Record<"hiddenInSale" | "lost" | "next", Id<"lots">>;

/**
 * Seeds the profiles, two sales, the lots and, for every signed-in caller, a
 * bid, a proxy bid and a watch row on each lot.
 *
 * @param t - Test context
 * @returns The lot ids
 */
async function seed(t: TestContext): Promise<Ids> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role] of [
      [SELLER, "seller"],
      [WINNER, "buyer"],
      [ADMIN, "admin"],
      [OTHER, "buyer"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    const sale = async (status: "published" | "draft") =>
      await ctx.db.insert("auctions", {
        title: `${status} sale`,
        status,
        startTime: now - HOUR,
        endTime: now + HOUR,
        createdBy: ADMIN,
        createdAt: now,
        updatedAt: now,
      });
    const published = await sale("published");
    const draft = await sale("draft");

    const lot = async (title: string, extra: Partial<Doc<"lots">>) =>
      await ctx.db.insert("lots", {
        title,
        make: "John Deere",
        model: "8R",
        year: 2020,
        operatingHours: 100,
        location: "Malmesbury",
        reservePrice: 300,
        startingPrice: 100,
        currentPrice: 200,
        minIncrement: 10,
        sellerId: SELLER,
        status: "assigned",
        images: { front: "https://img.example/front.jpg" },
        ...extra,
      });
    const ids: Ids = {
      normal: await lot("Normal", { auctionId: published, lotNumber: 2 }),
      draftSale: await lot("Draft sale lot", {
        auctionId: draft,
        lotNumber: 1,
        winnerId: WINNER,
      }),
      hidden: await lot("Hidden lot", {
        status: "pending_review",
        hiddenByFlags: true,
        winnerId: WINNER,
      }),
      pending: await lot("Pending lot", {
        status: "pending_review",
        winnerId: WINNER,
      }),
      unsold: await lot("Unsold lot", { status: "unsold" }),
      hiddenInSale: await lot("Hidden in sale", {
        auctionId: published,
        lotNumber: 1,
        hiddenByFlags: true,
      }),
      lost: await lot("Draft neighbour", { auctionId: draft, lotNumber: 2 }),
      next: await lot("Next", { auctionId: published, lotNumber: 3 }),
    };

    for (const lotId of Object.values(ids)) {
      for (const userId of [SELLER, WINNER, ADMIN, OTHER]) {
        await ctx.db.insert("bids", {
          lotId,
          bidderId: userId,
          amount: 200,
          timestamp: now,
          status: "valid",
        });
        await ctx.db.insert("proxy_bids", {
          lotId,
          bidderId: userId,
          maxBid: 500,
          updatedAt: now,
        });
        await ctx.db.insert("watchlist", { userId, lotId });
      }
    }
    return ids;
  });
}

const VIEWERS = [
  { name: "a signed-out visitor", userId: null },
  { name: "an unrelated user", userId: OTHER },
  { name: "the seller", userId: SELLER },
  { name: "an admin", userId: ADMIN },
  { name: "the winner", userId: WINNER },
] as const;

const LOTS = ["normal", "draftSale", "hidden", "pending", "unsold"] as const;

/** Statuses whose bid history and neighbours are public at all. */
const PUBLIC_STATUS_LOTS: readonly LotName[] = [
  "normal",
  "draftSale",
  "unsold",
];

/**
 * The expected access rule.
 *
 * @param userId - The caller, or null
 * @param name - The lot
 * @returns True when the caller may see the lot
 */
function maySee(userId: string | null, name: LotName): boolean {
  if (name === "normal" || name === "unsold") return true;
  if (userId === ADMIN || userId === SELLER) return true;
  return name === "hidden" && userId === WINNER;
}

/**
 * The context to call as.
 *
 * @param t - Test context
 * @param userId - The caller, or null
 * @returns A context with that identity
 */
function as(t: TestContext, userId: string | null) {
  return userId === null ? t : t.withIdentity({ subject: userId });
}

describe("lot visibility by id", () => {
  let t: TestContext;
  let ids: Ids;

  beforeEach(async () => {
    t = createTestContext();
    ids = await seed(t);
  });

  describe.each(VIEWERS)("$name", ({ userId }) => {
    it.each(LOTS)("reads of the %s lot", async (name) => {
      const lotId = ids[name];
      const caller = as(t, userId);
      const allowed = maySee(userId, name);
      const allowedPublic = allowed && PUBLIC_STATUS_LOTS.includes(name);

      const lot = await caller.query(api.auctions.getLotById, { lotId });
      if (allowed) expect(lot?._id).toBe(lotId);
      else expect(lot).toBeNull();

      const bids = await caller.query(api.auctions.getLotBids, {
        lotId,
        paginationOpts: PAGE,
      });
      expect(bids.page.length).toBe(allowed ? 4 : 0);
      expect(bids.totalCount).toBe(allowed ? 4 : 0);
      expect(await caller.query(api.auctions.getLotBidCount, { lotId })).toBe(
        allowed ? 4 : 0
      );

      const history = await caller.query(api.auctions.getLotBidHistory, {
        lotId,
      });
      expect(history.bids.length).toBe(allowedPublic ? 4 : 0);

      const state = await caller.query(api.auctions.getMyLotBidState, {
        lotId,
      });
      expect(state.myHighest).toBe(allowed && userId !== null ? 200 : null);

      const proxy = await caller.query(api.auctions.getMyProxyBid, { lotId });
      if (allowed && userId !== null) expect(proxy?.maxBid).toBe(500);
      else expect(proxy).toBeNull();

      const neighbours = await caller.query(api.auctions.getLotNeighbours, {
        lotId,
      });
      if (!allowedPublic) {
        expect(neighbours).toEqual({ prev: null, next: null });
      }
    });

    it("lists only the watched lots the caller may see", async () => {
      const caller = as(t, userId);
      const watched = await caller.query(api.watchlist.getWatchedLots, {
        paginationOpts: PAGE,
      });
      const listed = new Set(watched.page.map((lot) => lot._id));
      for (const name of LOTS) {
        expect(listed.has(ids[name])).toBe(
          userId !== null && maySee(userId, name)
        );
      }
      const overview = await caller.query(api.auctions.getMyBidsOverview, {});
      expect(overview.counts.watching).toBe(watched.page.length);
      if (userId !== null) {
        expect(overview.bidding.some((row) => row._id === ids.draftSale)).toBe(
          maySee(userId, "draftSale")
        );
      }
    });
  });

  it("keeps draft-sale neighbours to those who may see them", async () => {
    const lotId = ids.draftSale;
    const asSeller = await as(t, SELLER).query(api.auctions.getLotNeighbours, {
      lotId,
    });
    expect(asSeller.next?._id).toBe(ids.lost);
    const asOther = await as(t, OTHER).query(api.auctions.getLotNeighbours, {
      lotId,
    });
    expect(asOther).toEqual({ prev: null, next: null });
  });

  it("still skips hidden neighbours in a published sale", async () => {
    const result = await t.query(api.auctions.getLotNeighbours, {
      lotId: ids.normal,
    });
    expect(result.prev).toBeNull();
    expect(result.next?._id).toBe(ids.next);
  });

  it("refuses to watch a draft-sale lot, but can unwatch one", async () => {
    const other = as(t, OTHER);
    // The seeded row is removed (unwatching always works), then re-adding fails.
    expect(
      await other.mutation(api.watchlist.toggleWatchlist, {
        lotId: ids.draftSale,
      })
    ).toBe(false);
    await expect(
      other.mutation(api.watchlist.toggleWatchlist, { lotId: ids.draftSale })
    ).rejects.toThrow("Lot not found");
  });

  it.each(["draftSale", "hiddenInSale"] as const)(
    "refuses a report on the %s lot without saying it exists",
    async (name) => {
      await expect(
        as(t, OTHER).mutation(api.auctions.flagLot, {
          lotId: ids[name],
          reason: "other",
        })
      ).rejects.toThrow("Lot not found");
    }
  );

  it("counts no view for a draft-sale lot", async () => {
    expect(
      await as(t, OTHER).mutation(api.engagement.recordLotView, {
        lotId: ids.draftSale,
      })
    ).toEqual({ counted: false });
  });
});
