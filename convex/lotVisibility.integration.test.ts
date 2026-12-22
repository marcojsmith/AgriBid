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
const NO_PROFILE = "no-profile-1";
/** Everyone who bids on, holds a maximum bid on and watches every lot. */
const BIDDERS = [SELLER, WINNER, ADMIN, OTHER, NO_PROFILE];
const PAGE = { numItems: 20, cursor: null };
const HOUR = 60 * 60 * 1000;

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

type LotName =
  | "normal"
  | "draftSale"
  | "hidden"
  | "pending"
  | "unsold"
  | "closedSale"
  | "missingSale"
  | "sold";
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
    const sale = async (status: "published" | "draft" | "closed") =>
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
    const closed = await sale("closed");
    const missing = await sale("published");
    await ctx.db.delete("auctions", missing);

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
      closedSale: await lot("Closed sale lot", { auctionId: closed }),
      missingSale: await lot("Missing sale lot", { auctionId: missing }),
      sold: await lot("Sold lot", {
        status: "sold",
        auctionId: closed,
        winnerId: WINNER,
      }),
      hiddenInSale: await lot("Hidden in sale", {
        auctionId: published,
        lotNumber: 1,
        hiddenByFlags: true,
      }),
      lost: await lot("Draft neighbour", { auctionId: draft, lotNumber: 2 }),
      next: await lot("Next", { auctionId: published, lotNumber: 3 }),
    };

    for (const lotId of Object.values(ids)) {
      for (const userId of BIDDERS) {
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
  { name: "a caller without a profile", userId: NO_PROFILE },
] as const;

const LOTS = [
  "normal",
  "draftSale",
  "hidden",
  "pending",
  "unsold",
  "closedSale",
  "missingSale",
  "sold",
] as const;

/** Lots anyone may see. */
const OPEN_LOTS: readonly LotName[] = [
  "normal",
  "unsold",
  "closedSale",
  "sold",
];

/** Statuses whose bid history and neighbours are public at all. */
const PUBLIC_STATUS_LOTS: readonly LotName[] = [
  "normal",
  "draftSale",
  "unsold",
  "closedSale",
  "missingSale",
  "sold",
];

/**
 * The expected access rule.
 *
 * @param userId - The caller, or null
 * @param name - The lot
 * @returns True when the caller may see the lot
 */
function maySee(userId: string | null, name: LotName): boolean {
  if (OPEN_LOTS.includes(name)) return true;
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
      const total = allowed ? BIDDERS.length : 0;
      expect(bids.page.length).toBe(total);
      expect(bids.totalCount).toBe(total);
      expect(await caller.query(api.auctions.getLotBidCount, { lotId })).toBe(
        total
      );

      const history = await caller.query(api.auctions.getLotBidHistory, {
        lotId,
      });
      expect(history.bids.length).toBe(allowedPublic ? BIDDERS.length : 0);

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
      expect(await caller.query(api.watchlist.getWatchedCount, {})).toBe(
        watched.page.length
      );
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

describe("past bidders of a withheld lot", () => {
  let t: TestContext;
  let ids: Ids;

  beforeEach(async () => {
    t = createTestContext();
    ids = await seed(t);
  });

  /**
   * Stores an outbid notice about a lot.
   *
   * @param recipientId - Who it is for
   * @param lotId - The lot
   */
  async function lotNotice(recipientId: string, lotId: Id<"lots">) {
    await t.run((ctx) =>
      ctx.db.insert("notifications", {
        recipientId,
        type: "warning",
        title: "You were outbid",
        message: "Someone bid higher",
        link: `/auction/${lotId}`,
        isRead: false,
        createdAt: Date.now(),
        kind: "outbid",
        category: "bids",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "Saved title" },
      })
    );
  }

  /**
   * The caller's inbox.
   *
   * @param userId - The caller
   * @returns The rows
   */
  async function inbox(userId: string) {
    const result = await as(t, userId).query(api.notifications.listInbox, {
      filter: "all",
      paginationOpts: PAGE,
    });
    return result.page;
  }

  it.each(["draftSale", "hidden"] as const)(
    "keeps the notice about the %s lot but drops the lot and the link",
    async (name) => {
      await lotNotice(OTHER, ids[name]);
      const [row] = await inbox(OTHER);
      expect(row.title).toBe("You were outbid");
      expect(row.message).toBe("Someone bid higher");
      expect(row.resolution).toBe("none");
      expect(row.card).toEqual({ title: "Saved title" });
      expect(row.action).toBeUndefined();
      expect(row.link).toBeUndefined();
    }
  );

  it("shows the seller the live lot", async () => {
    await lotNotice(SELLER, ids.draftSale);
    const [row] = await inbox(SELLER);
    expect(row.resolution).toBe("current");
    expect(row.card?.title).toBe("Draft sale lot");
    expect(row.link).toBe(`/auction/${ids.draftSale}`);
  });

  it("keeps a winner's payment and collection notices working", async () => {
    await lotNotice(WINNER, ids.sold);
    await t.run(async (ctx) => {
      const paymentId = await ctx.db.insert("lotPayments", {
        lotId: ids.sold,
        buyerId: WINNER,
        sellerId: SELLER,
        reference: "PAY-1",
        bid: 200,
        premium: 0,
        vat: 0,
        total: 200,
        depositCredit: 0,
        amountDue: 200,
        status: "confirmed",
        confirmedAt: Date.now(),
        payBy: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.insert("notifications", {
        recipientId: WINNER,
        type: "success",
        title: "Payment confirmed",
        message: "Arrange collection",
        isRead: false,
        createdAt: Date.now() + 1,
        kind: "paymentClaimed",
        category: "bids",
        target: { type: "payment", paymentId, lotId: ids.sold },
      });
    });

    const [payment, lot] = await inbox(WINNER);
    expect(payment.card?.title).toBe("Sold lot");
    expect(payment.action?.label).toBe("Collection details");
    expect(lot.card?.title).toBe("Sold lot");
    expect(lot.action?.href).toBe(`/auction/${ids.sold}`);
    expect(
      await as(t, WINNER).query(api.lotPayments.getMyCollectionDetails, {
        lotId: ids.sold,
      })
    ).not.toBeNull();
  });

  it("offers only the lots the caller may see for a new ticket", async () => {
    const titles = async (userId: string) =>
      (await as(t, userId).query(api.support.getTicketLots, {})).map(
        (lot) => lot.title
      );
    const bidder = await titles(OTHER);
    expect(bidder).toContain("Normal");
    for (const title of [
      "Draft sale lot",
      "Hidden lot",
      "Pending lot",
      "Missing sale lot",
    ]) {
      expect(bidder).not.toContain(title);
    }
    expect(await titles(SELLER)).toContain("Draft sale lot");
  });

  it("keeps a ticket readable without its withheld lot", async () => {
    const ticketId = await t.run((ctx) =>
      ctx.db.insert("supportTickets", {
        userId: OTHER,
        lotId: ids.draftSale,
        subject: "Bidding",
        message: "A question",
        status: "open",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
    );
    const other = as(t, OTHER);
    const list = await other.query(api.support.getMyTickets, {
      paginationOpts: PAGE,
    });
    expect(list.page[0].lot).toBeNull();
    const mine = await other.query(api.support.getMyTicket, { ticketId });
    expect(mine?.message).toBe("A question");
    expect(mine?.lot).toBeNull();

    const admin = as(t, ADMIN);
    const detail = await admin.query(api.support.adminGetTicket, { ticketId });
    expect(detail?.lot?.title).toBe("Draft sale lot");
    const queue = await admin.query(api.support.adminQueue, {
      status: "open",
      paginationOpts: PAGE,
    });
    expect(queue.page[0].lot?.title).toBe("Draft sale lot");
  });
});
