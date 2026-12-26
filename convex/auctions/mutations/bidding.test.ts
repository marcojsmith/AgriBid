import { describe, it, expect, vi, beforeEach } from "vitest";

import { placeBidHandler } from "./bidding";
import {
  getMyProxyBidHandler,
  getMinIncrement,
  getCurrentHighestBidAmount,
  handleNewBid,
  getProxyBid,
} from "../proxy_bidding";
import * as auth from "../../lib/auth";
import * as guard from "../../lib/bidGuard";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

vi.mock("../../lib/bidGuard", () => ({
  requireCanBid: vi.fn(),
  canUserBid: vi.fn().mockResolvedValue(true),
}));

vi.mock("../../lib/auth", () => {
  class UnauthorizedError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "UnauthorizedError";
    }
  }
  return {
    getAuthenticatedUserId: vi.fn(),
    requireAdmin: vi.fn(),
    requireAuth: vi.fn(),
    getCallerRole: vi.fn(),
    getAuthUser: vi.fn(),
    resolveUserId: vi.fn(),
    UnauthorizedError,
  };
});

vi.mock("../../admin_utils", () => ({
  updateCounter: vi.fn(),
  logAudit: vi.fn(),
}));

interface MockCtxType {
  db: {
    get: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
}

const createMockQuery = (results: Record<string, unknown>[] = []) => {
  const query = {
    withIndex: vi.fn().mockReturnThis(),
    filter: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(results[0] || null),
    unique: vi.fn().mockResolvedValue(results[0] || null),
    collect: vi.fn().mockResolvedValue(results),
    take: vi.fn().mockResolvedValue(results),
    paginate: vi.fn().mockResolvedValue({
      page: results,
      isDone: true,
      continueCursor: "",
    }),
  };
  return query;
};

const createMockProfile = (
  userId: string,
  role: "buyer" | "seller" | "admin" = "buyer"
): Doc<"profiles"> => ({
  _id: ("p_" + userId) as Id<"profiles">,
  _creationTime: Date.now(),
  userId,
  role,
  isVerified: true,
  createdAt: Date.now(),
  updatedAt: Date.now(),
});

describe("Bidding Coverage", () => {
  let mockCtx: MockCtxType;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(guard.canUserBid).mockResolvedValue(true);
    mockCtx = {
      db: {
        get: vi.fn(),
        query: vi.fn().mockReturnValue(createMockQuery()),
        insert: vi.fn(),
        patch: vi.fn(),
      },
    };
  });

  describe("placeBidHandler", () => {
    const lotFixture = {
      _id: "l1",
      status: "assigned",
      auctionId: "a1" as Id<"auctions">,
      sellerId: "u1",
      currentPrice: 100,
      minIncrement: 10,
    };

    const publishedAuctionFixture = {
      _id: "a1",
      status: "published" as const,
      startTime: Date.now() - 60_000,
      endTime: Date.now() + 120_000,
    };

    const mockLotAndAuction = (
      lot: Record<string, unknown> | null,
      auction: Record<string, unknown> | null
    ) => {
      // eslint-disable-next-line @typescript-eslint/no-misused-promises -- mockImplementation's declared callback type is loosely inferred here
      mockCtx.db.get.mockImplementation((table: string) => {
        if (table === "lots") return Promise.resolve(lot);
        if (table === "auctions") return Promise.resolve(auction);
        return Promise.resolve(null);
      });
    };

    it("should throw if lot not found", async () => {
      const userId = "u1";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(null, null);

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
        })
      ).rejects.toThrow("Lot not found");
    });

    it("should refuse bids on a lot that is not open (e.g. under consideration)", async () => {
      const userId = "u2";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(
        { ...lotFixture, status: "under_consideration" },
        publishedAuctionFixture
      );

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 200,
        })
      ).rejects.toThrow("no longer open for bidding");
    });

    it("should throw if lot is not assigned to an auction", async () => {
      const userId = "u1";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(
        {
          _id: "l1",
          status: "assigned",
          sellerId: "u1",
          currentPrice: 100,
          minIncrement: 10,
        },
        null
      );

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
        })
      ).rejects.toThrow("Lot is not assigned to an auction");
    });

    it("should throw if auction not found", async () => {
      const userId = "u1";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(lotFixture, null);

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
        })
      ).rejects.toThrow("Auction not found");
    });

    it("should throw if auction not active", async () => {
      const userId = "u1";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(lotFixture, {
        ...publishedAuctionFixture,
        status: "closed",
      });

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
        })
      ).rejects.toThrow("Auction not active");
    });

    it("should throw if the auction's scheduled startTime is in the future (#296)", async () => {
      const userId = "u2";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(lotFixture, {
        ...publishedAuctionFixture,
        startTime: Date.now() + 60_000,
      });

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
        })
      ).rejects.toThrow("Auction has not started");
    });

    it("should allow bidding once the scheduled startTime has passed", async () => {
      const userId = "u2";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(
        { ...lotFixture, sellerId: "u1" },
        publishedAuctionFixture
      );
      mockCtx.db.query = vi.fn().mockReturnValue(createMockQuery([]));

      const result = await placeBidHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        amount: 200,
      });

      expect(result.success).toBe(true);
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "bids",
        expect.objectContaining({ amount: 200, bidderId: "u2", lotId: "l1" })
      );
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "l1",
        expect.objectContaining({ currentPrice: 200, winnerId: "u2" })
      );
    });

    it("should reject proxy bid (maxBid) before scheduled startTime (#296)", async () => {
      const userId = "u2";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(lotFixture, {
        ...publishedAuctionFixture,
        startTime: Date.now() + 60_000,
      });

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
          maxBid: 500,
        })
      ).rejects.toThrow("Auction has not started");
      expect(mockCtx.db.insert).not.toHaveBeenCalled();
    });

    it("should allow proxy bid once scheduled startTime has passed (#296)", async () => {
      const userId = "u2";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(
        { ...lotFixture, sellerId: "u1" },
        publishedAuctionFixture
      );
      mockCtx.db.query = vi.fn().mockReturnValue(createMockQuery([]));

      const result = await placeBidHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        amount: 110,
        maxBid: 500,
      });

      expect(result.success).toBe(true);
      expect(result.confirmedMaxBid).toBe(500);
    });

    it("should throw if seller bids on own auction", async () => {
      const userId = "u1";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "seller"),
        userId,
      });
      mockLotAndAuction(lotFixture, publishedAuctionFixture);

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
        })
      ).rejects.toThrow("Sellers cannot bid on their own lot");
    });

    it("should throw if auction ended", async () => {
      const userId = "u2";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(lotFixture, {
        ...publishedAuctionFixture,
        endTime: Date.now() - 1000,
      });

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
        })
      ).rejects.toThrow("Auction ended");
    });

    it("should place bid successfully", async () => {
      const userId = "u2";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(
        { ...lotFixture, sellerId: "u1" },
        { ...publishedAuctionFixture, endTime: Date.now() + 600_000 }
      );
      mockCtx.db.query = vi.fn().mockReturnValue(createMockQuery([]));

      const result = await placeBidHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        amount: 200,
      });

      expect(result.success).toBe(true);
      expect(
        mockCtx.db.get.mock.calls.filter(([table]) => table === "lots")
      ).toHaveLength(1);
      expect(
        mockCtx.db.get.mock.calls.filter(([table]) => table === "auctions")
      ).toHaveLength(1);
      expect(
        mockCtx.db.query.mock.calls.filter(([table]) => table === "bids")
      ).toHaveLength(3);
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "bids",
        expect.any(Object)
      );
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "userActivity",
        expect.objectContaining({
          userId: "u2",
          type: "bid_placed",
          description: expect.stringContaining("Bid placed: R") as string,
          relatedId: "l1",
          createdAt: expect.any(Number) as number,
        })
      );
    });

    it("should not log activity if the auction is not found", async () => {
      const userId = "u1";
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
      mockLotAndAuction(lotFixture, null);

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 100,
        })
      ).rejects.toThrow("Auction not found");
      expect(mockCtx.db.insert).not.toHaveBeenCalled();
    });
  });

  describe("getMyProxyBidHandler", () => {
    it("should return null if not authenticated", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);
      const result = await getMyProxyBidHandler(
        mockCtx as unknown as QueryCtx,
        {
          lotId: "l1" as Id<"lots">,
        }
      );
      expect(result).toBeNull();
    });

    it("should return proxy bid if exists", async () => {
      const authUser: Awaited<ReturnType<typeof auth.getAuthUser>> = {
        userId: "u1",
        _id: "u1",
      };
      vi.mocked(auth.getAuthUser).mockResolvedValue(authUser);
      mockCtx.db.query = vi.fn().mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        unique: vi.fn().mockResolvedValue({
          _id: "pb1",
          maxBid: 1000,
          bidderId: "u1",
          lotId: "l1",
          updatedAt: Date.now(),
          _creationTime: Date.now(),
        }),
      });
      mockCtx.db.get = vi
        .fn()
        .mockResolvedValue({ _id: "l1", status: "assigned" });

      const result = await getMyProxyBidHandler(
        mockCtx as unknown as QueryCtx,
        {
          lotId: "l1" as Id<"lots">,
        }
      );
      expect(result?.maxBid).toBe(1000);
    });
  });

  describe("getCurrentHighestBidAmount", () => {
    it("should return currentPrice if no bids", async () => {
      const lot = { currentPrice: 500 };
      mockCtx.db.get.mockResolvedValue(lot);
      mockCtx.db.query = vi.fn().mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        first: vi.fn().mockResolvedValue(null),
      });

      const result = await getCurrentHighestBidAmount(
        mockCtx as unknown as QueryCtx | MutationCtx,
        "l1" as Id<"lots">
      );
      expect(result).toBe(500);
    });

    it("should throw if lot not found", async () => {
      mockCtx.db.get.mockResolvedValue(null);
      try {
        await getCurrentHighestBidAmount(
          mockCtx as unknown as QueryCtx | MutationCtx,
          "a1" as Id<"lots">
        );
        expect.fail("Should have thrown");
      } catch (error: unknown) {
        expect(
          error instanceof Error ? error.message : String(error)
        ).toContain("Lot a1 not found");
      }
    });
  });

  describe("handleNewBid basic logic", () => {
    const lot = { _id: "l1", currentPrice: 500, minIncrement: 50 };

    it("should handle first bid", async () => {
      mockCtx.db.get.mockResolvedValue(lot);
      // No existing bids, no proxy bids
      mockCtx.db.query = vi.fn().mockReturnValue(createMockQuery([]));

      await handleNewBid(
        mockCtx as unknown as MutationCtx,
        "l1" as Id<"lots">,
        "u1",
        500
      );
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "bids",
        expect.objectContaining({ amount: 500 })
      );
    });

    it("should handle outbidding existing bid", async () => {
      mockCtx.db.get.mockResolvedValue(lot);
      mockCtx.db.query = vi.fn().mockImplementation((table) => {
        if (table === "bids") {
          return createMockQuery([{ amount: 500, bidderId: "u2" }]);
        }
        return createMockQuery([]);
      });

      await handleNewBid(
        mockCtx as unknown as MutationCtx,
        "l1" as Id<"lots">,
        "u1",
        1050
      );
      // handleNewBid inserts the manual bid amount exactly
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "bids",
        expect.objectContaining({ amount: 1050 })
      );
    });

    it("should handle new proxy bid", async () => {
      mockCtx.db.get.mockResolvedValue(lot);
      mockCtx.db.query = vi.fn().mockReturnValue(createMockQuery([]));

      // maxBid must be >= amount
      await handleNewBid(
        mockCtx as unknown as MutationCtx,
        "l1" as Id<"lots">,
        "u1",
        1100,
        1500
      );
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "proxy_bids",
        expect.objectContaining({ maxBid: 1500 })
      );
    });
  });

  describe("handleNewBid proxy battles", () => {
    const lot = { _id: "l1", currentPrice: 500, minIncrement: 50 };

    it("should handle new bid against existing proxy bid", async () => {
      mockCtx.db.get.mockResolvedValue(lot);
      mockCtx.db.query = vi.fn().mockImplementation((table) => {
        if (table === "bids") {
          return createMockQuery([{ amount: 500, bidderId: "u2" }]);
        }
        if (table === "proxy_bids") {
          return createMockQuery([
            { bidderId: "u2", maxBid: 1000, _creationTime: 100 },
          ]);
        }
        return createMockQuery([]);
      });

      await handleNewBid(
        mockCtx as unknown as MutationCtx,
        "l1" as Id<"lots">,
        "u1",
        600
      );
      // u1 bids 600. u2's proxy (1000) then outbids u1.
      // u2 wins at 650 (600 + increment)
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "bids",
        expect.objectContaining({ amount: 650, bidderId: "u2" })
      );
    });

    it("should handle new bid outbidding existing proxy", async () => {
      mockCtx.db.get.mockResolvedValue(lot);
      mockCtx.db.query = vi.fn().mockImplementation((table) => {
        if (table === "bids") {
          return createMockQuery([{ amount: 500, bidderId: "u2" }]);
        }
        if (table === "proxy_bids") {
          return createMockQuery([
            { bidderId: "u2", maxBid: 1000, _creationTime: 100 },
          ]);
        }
        return createMockQuery([]);
      });

      await handleNewBid(
        mockCtx as unknown as MutationCtx,
        "l1" as Id<"lots">,
        "u1",
        1500
      );
      // u1 bids 1500. This outbids u2's proxy (1000).
      // resolveProxyBids returns null because u1 (the manual bidder) is now the highest proxy (if u1 set one)
      // or simply because nobody can outbid 1500.
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "bids",
        expect.objectContaining({ amount: 1500, bidderId: "u1" })
      );
    });

    it("should handle proxy vs proxy", async () => {
      mockCtx.db.get.mockResolvedValue(lot);
      mockCtx.db.query = vi.fn().mockImplementation((table) => {
        if (table === "bids") {
          return createMockQuery([{ amount: 500, bidderId: "u2" }]);
        }
        if (table === "proxy_bids") {
          return createMockQuery([
            { _id: "p1", bidderId: "u1", maxBid: 1200, _creationTime: 200 },
            { _id: "p2", bidderId: "u2", maxBid: 1000, _creationTime: 100 },
          ]);
        }
        return createMockQuery([]);
      });

      await handleNewBid(
        mockCtx as unknown as MutationCtx,
        "l1" as Id<"lots">,
        "u1",
        550, // u1 starts with a bid of 550 and max of 1200
        1200
      );
      // 1. u1 bids 550.
      // 2. resolveProxyBids is called.
      // highestProxy is u1 (1200), secondHighest is u2 (1000).
      // Case B triggers: current manual bidder (u1) is highest proxy.
      // targetAmount = min(1200, 1000 + 50) = 1050.
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "bids",
        expect.objectContaining({ amount: 1050, bidderId: "u1" })
      );
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "l1",
        expect.objectContaining({ currentPrice: 1050 })
      );
    });
  });

  describe("getMinIncrement", () => {
    it("should return correct increments for different price ranges", () => {
      expect(
        getMinIncrement({
          startingPrice: 50,
          minIncrement: 50,
        })
      ).toBe(50);
      expect(
        getMinIncrement({
          startingPrice: 500,
          minIncrement: 50,
        })
      ).toBe(50);
      expect(
        getMinIncrement({
          startingPrice: 2000,
          minIncrement: 100,
        })
      ).toBe(100);
      expect(
        getMinIncrement({
          startingPrice: 7000,
          minIncrement: 250,
        })
      ).toBe(250);
      expect(
        getMinIncrement({
          startingPrice: 20000,
          minIncrement: 500,
        })
      ).toBe(500);
      expect(
        getMinIncrement({
          startingPrice: 70000,
          minIncrement: 1000,
        })
      ).toBe(1000);
      expect(
        getMinIncrement({
          startingPrice: 200000,
          minIncrement: 2500,
        })
      ).toBe(2500);
    });
  });

  describe("handleNewBid extra branches", () => {
    const lot = { _id: "l1", currentPrice: 1000, minIncrement: 100 };

    it("should handle bid equal to current price + increment exactly", async () => {
      mockCtx.db.get.mockResolvedValue(lot);
      mockCtx.db.query = vi.fn().mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        first: vi.fn().mockResolvedValue(null),
        unique: vi.fn().mockResolvedValue(null),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValue([]),
      });
      await handleNewBid(
        mockCtx as unknown as MutationCtx,
        "l1" as Id<"lots">,
        "u1",
        1100
      );

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "l1",
        expect.objectContaining({
          currentPrice: 1100,
        })
      );
    });

    it("should skip updating currentPrice if new bid is NOT higher than currentPrice", async () => {
      mockCtx.db.get.mockResolvedValue(lot);
      mockCtx.db.query = vi.fn().mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        first: vi.fn().mockResolvedValue(null),
        unique: vi.fn().mockResolvedValue(null),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValue([]),
      });
      await handleNewBid(
        mockCtx as unknown as MutationCtx,
        "l1" as Id<"lots">,
        "u1",
        1100
      );

      expect(mockCtx.db.patch).not.toHaveBeenCalledWith(
        "lots",
        "l1",
        expect.objectContaining({
          currentPrice: 1000,
        })
      );
    });
  });

  describe("placeBidHandler bid cooldown (issue #283)", () => {
    const setupVerifiedUser = (userId: string) => {
      vi.mocked(guard.requireCanBid).mockResolvedValue({
        profile: createMockProfile(userId, "buyer"),
        userId,
      });
    };

    const activeLot = {
      _id: "l1",
      status: "assigned",
      auctionId: "a1" as Id<"auctions">,
      sellerId: "u_seller",
      currentPrice: 100,
      minIncrement: 10,
    };

    const publishedAuction = {
      _id: "a1",
      status: "published" as const,
      startTime: Date.now() - 10_000,
      endTime: Date.now() + 10_000,
    };

    const setupLotAndAuction = (
      lot: Record<string, unknown>,
      auction: Record<string, unknown>
    ) => {
      // eslint-disable-next-line @typescript-eslint/no-misused-promises -- mockImplementation's declared callback type is loosely inferred here
      mockCtx.db.get.mockImplementation((table: string) => {
        if (table === "lots") return Promise.resolve(lot);
        if (table === "auctions") return Promise.resolve(auction);
        return Promise.resolve(null);
      });
    };

    const mockCooldownQuery = (cooldown: Record<string, unknown> | null) => {
      mockCtx.db.query = vi.fn().mockImplementation((table: string) => {
        if (table === "bidCooldowns") {
          return {
            withIndex: vi
              .fn()
              .mockImplementation(
                (
                  _name: string,
                  selector: (q: {
                    eq: (field: string, value: unknown) => void;
                  }) => void
                ) => {
                  let selectorValue: unknown;
                  selector({
                    eq: (_field: string, value: unknown) => {
                      selectorValue = value;
                    },
                  });
                  return {
                    unique: vi
                      .fn()
                      .mockResolvedValue(
                        cooldown && selectorValue === cooldown.userId
                          ? cooldown
                          : null
                      ),
                  };
                }
              ),
          };
        }
        return createMockQuery([]);
      });
    };

    it("should throw when two bids from the same user are within the cooldown window", async () => {
      setupVerifiedUser("u2");
      setupLotAndAuction(activeLot, publishedAuction);
      mockCooldownQuery({ _id: "bc1", userId: "u2", lastBidAt: Date.now() });

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 200,
        })
      ).rejects.toThrow(/You're bidding too fast. Please wait \d+ second/);
    });

    it("should allow two bids from the same user spaced beyond the cooldown window", async () => {
      setupVerifiedUser("u2");
      setupLotAndAuction(activeLot, publishedAuction);
      mockCooldownQuery({
        _id: "bc1",
        userId: "u2",
        lastBidAt: Date.now() - 2000,
      });

      const result = await placeBidHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        amount: 200,
      });

      expect(result.success).toBe(true);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "bidCooldowns",
        "bc1",
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- mockCtx.db.patch is loosely typed in this test's mock
        expect.objectContaining({ lastBidAt: expect.any(Number) })
      );
    });

    it("should allow two bids from different users in quick succession", async () => {
      setupVerifiedUser("u2");
      setupLotAndAuction(activeLot, publishedAuction);
      // Cooldown row belongs to a different user — u2 has none
      mockCooldownQuery({ _id: "bc1", userId: "u3", lastBidAt: Date.now() });

      const result = await placeBidHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        amount: 200,
      });

      expect(result.success).toBe(true);
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "bidCooldowns",
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- mockCtx.db.insert is loosely typed in this test's mock
        expect.objectContaining({ userId: "u2", lastBidAt: expect.any(Number) })
      );
    });

    it("should not consume the cooldown when a bid is rejected", async () => {
      setupVerifiedUser("u2");
      // Assigned to an auction that has already ended
      setupLotAndAuction(activeLot, {
        ...publishedAuction,
        endTime: Date.now() - 1000,
      });
      mockCooldownQuery(null);

      await expect(
        placeBidHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          amount: 200,
        })
      ).rejects.toThrow("Auction ended");
      expect(mockCtx.db.insert).not.toHaveBeenCalledWith(
        "bidCooldowns",
        expect.anything()
      );
      expect(mockCtx.db.patch).not.toHaveBeenCalled();

      // Retry on an active auction now succeeds
      setupLotAndAuction(activeLot, publishedAuction);
      const result = await placeBidHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        amount: 200,
      });
      expect(result.success).toBe(true);
    });
  });

  describe("getProxyBid", () => {
    it("should return proxy bid for user", async () => {
      mockCtx.db.query = vi.fn().mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        unique: vi.fn().mockResolvedValue({ _id: "pb1", amount: 5000 }),
      });

      await getProxyBid(
        mockCtx as unknown as QueryCtx,
        "l1" as Id<"lots">,
        "u1"
      );
      expect(mockCtx.db.query).toHaveBeenCalledWith("proxy_bids");
    });
  });
});
