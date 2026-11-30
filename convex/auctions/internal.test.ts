import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  calculateAndRecordFees,
  cleanupDraftsHandler,
  settleExpiredLotsHandler,
} from "./internal";
import * as adminUtils from "../admin_utils";
import { deleteAuctionEngagementScores } from "../lib/lotCounters";
import type { MutationCtx } from "../_generated/server";
import type { Id, Doc } from "../_generated/dataModel";

// Every lot file counts as this lot's own upload here; the ownership rules
// themselves are covered in uploads.test.ts and sell.integration.test.ts.
vi.mock("../lib/uploads", async () => {
  const storage = await import("../lib/storage");
  type Ctx = Parameters<typeof storage.safeDelete>[0];
  type Ref = Parameters<typeof storage.safeDelete>[1];
  const deleteOwnedLotFile = async (
    ctx: Ctx,
    _lot: unknown,
    ref: string | undefined,
    label: string
  ): Promise<boolean> => {
    if (!ref) return false;
    await storage.safeDelete(ctx, ref as Ref, label);
    return true;
  };
  return {
    NOT_YOUR_UPLOAD: "This file can't be used. Upload it again.",
    bindUploadsToLot: vi.fn().mockResolvedValue(undefined),
    deleteOwnedLotFile,
    deleteOwnedLotFiles: async (
      ctx: Ctx,
      lot: {
        images: Parameters<typeof storage.extractImageStorageIds>[0];
        conditionReportUrl?: string;
        coldStartVideo?: string;
      }
    ): Promise<void> => {
      for (const ref of storage.extractImageStorageIds(lot.images)) {
        await deleteOwnedLotFile(ctx, lot, ref, "storage item");
      }
      await deleteOwnedLotFile(
        ctx,
        lot,
        lot.conditionReportUrl,
        "condition report"
      );
      await deleteOwnedLotFile(
        ctx,
        lot,
        lot.coldStartVideo,
        "cold start video"
      );
    },
  };
});

vi.mock("../lib/lotCounters", () => ({
  removeLotWatchData: vi.fn().mockResolvedValue(undefined),
  deleteAuctionEngagementScores: vi.fn().mockResolvedValue(0),
  syncAuctionLotCount: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../admin_utils", () => ({
  updateCounter: vi.fn(),
  logAudit: vi.fn(),
}));

interface MockCtxType {
  db: {
    query: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  storage: {
    delete: ReturnType<typeof vi.fn>;
  };
  auth: {
    getUserIdentity: ReturnType<typeof vi.fn>;
  };
  scheduler: {
    runAfter: ReturnType<typeof vi.fn>;
  };
}

function createAsyncIterable<T>(items: T[]): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      let index = 0;
      return {
        next: () => {
          if (index < items.length) {
            return Promise.resolve({ done: false, value: items[index++] });
          }
          return Promise.resolve({ done: true, value: undefined });
        },
      };
    },
  };
}

interface IndexQuery {
  eq: ReturnType<typeof vi.fn>;
  lte: ReturnType<typeof vi.fn>;
  gt: ReturnType<typeof vi.fn>;
  lt: ReturnType<typeof vi.fn>;
  gte: ReturnType<typeof vi.fn>;
}

interface QueryMock {
  withIndex: ReturnType<typeof vi.fn>;
  filter: ReturnType<typeof vi.fn>;
  collect: ReturnType<typeof vi.fn>;
  first: ReturnType<typeof vi.fn>;
  unique: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  take: ReturnType<typeof vi.fn>;
}

const mockQuery = (): QueryMock => {
  const query: QueryMock = {
    withIndex: vi.fn((_index: string, cb?: (q: IndexQuery) => void) => {
      if (cb) {
        cb({
          eq: vi.fn().mockReturnThis(),
          lte: vi.fn().mockReturnThis(),
          gt: vi.fn().mockReturnThis(),
          lt: vi.fn().mockReturnThis(),
          gte: vi.fn().mockReturnThis(),
        });
      }
      return query;
    }),
    filter: vi.fn().mockReturnThis(),
    collect: vi.fn().mockResolvedValue([]),
    first: vi.fn().mockResolvedValue(null),
    unique: vi.fn().mockResolvedValue(null),
    order: vi.fn().mockReturnThis(),
    take: vi.fn().mockResolvedValue([]),
  };
  return query;
};

describe("Internal Logic Coverage", () => {
  let mockCtx: MockCtxType;

  const setupTableQuery = (
    lots: Record<string, unknown>[] = [],
    bids: Record<string, unknown>[] = [],
    fees: Record<string, unknown>[] = [],
    existingFee: Record<string, unknown> | null = null
  ) => {
    mockCtx.db.query = vi.fn().mockImplementation((table: string) => {
      if (table === "lots") {
        const q = mockQuery();
        q.collect = vi.fn().mockResolvedValue(lots);
        q.take = vi.fn().mockResolvedValue(lots);
        return q;
      }
      if (table === "bids") {
        const q = mockQuery();
        const orderedBids = [...bids].sort(
          (a, b) => (b.amount as number) - (a.amount as number)
        );
        q.order = vi.fn(() =>
          createAsyncIterable(orderedBids as Doc<"bids">[])
        );
        q.collect = vi.fn().mockResolvedValue(bids);
        return q;
      }
      if (table === "platformFees") {
        const q = mockQuery();
        q.collect = vi.fn().mockResolvedValue(fees);
        return q;
      }
      if (table === "lotFees") {
        const q = mockQuery();
        q.first = vi.fn().mockResolvedValue(existingFee);
        q.collect = vi.fn().mockResolvedValue(existingFee ? [existingFee] : []);
        return q;
      }
      if (table === "auctions") {
        const q = mockQuery();
        q.collect = vi.fn().mockResolvedValue([]);
        return q;
      }
      return mockQuery();
    });
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockCtx = {
      db: {
        query: vi.fn(mockQuery),
        get: vi.fn().mockResolvedValue({
          status: "published",
          endTime: Date.now() - 1000,
        }),
        delete: vi.fn(),
        insert: vi.fn(),
        patch: vi.fn(),
      },
      storage: {
        delete: vi.fn(),
      },
      auth: {
        getUserIdentity: vi.fn().mockResolvedValue(null),
      },
      scheduler: {
        runAfter: vi.fn(),
      },
    };
  });

  describe("cleanupDraftsHandler errors", () => {
    it("should handle storage.delete failure", async () => {
      const mockDraft = {
        _id: "d1",
        status: "draft",
        conditionReportUrl: "s1",
        images: {},
      };
      const q = mockQuery();
      q.take.mockResolvedValueOnce([mockDraft]).mockResolvedValue([]);
      mockCtx.db.query = vi.fn().mockReturnValue(q);
      mockCtx.storage.delete.mockRejectedValue(
        new Error("Storage delete failed")
      );
      const spy = vi.spyOn(console, "warn").mockImplementation(() => {
        // intentional no-op
      });

      await cleanupDraftsHandler(mockCtx as unknown as MutationCtx);

      expect(spy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to delete condition report"),
        expect.anything()
      );
      expect(mockCtx.db.delete).toHaveBeenCalledWith("lots", "d1");

      spy.mockRestore();
    });

    it("should handle db.delete failure", async () => {
      const mockDraft = {
        _id: "d1",
        status: "draft",
        images: {},
      };
      const q = mockQuery();
      q.take.mockResolvedValueOnce([mockDraft]).mockResolvedValue([]);
      mockCtx.db.query = vi.fn().mockReturnValue(q);
      mockCtx.db.delete.mockRejectedValue(new Error("DB delete failed"));
      const spy = vi.spyOn(console, "error").mockImplementation(() => {
        // intentional no-op
      });

      const result = await cleanupDraftsHandler(
        mockCtx as unknown as MutationCtx
      );

      expect(result.errors).toBe(1);
      expect(spy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to delete draft lot"),
        expect.anything()
      );

      spy.mockRestore();
    });
  });

  describe("settleExpiredLotsHandler", () => {
    it("should settle expired lot as sold if reserve met and has bids", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        sellerId: "seller1",
        currentPrice: 1000,
        reservePrice: 500,
        status: "assigned",
        auctionId: "auction1",
      };
      const mockBid = {
        _id: "b1" as Id<"bids">,
        lotId: "a1" as Id<"lots">,
        bidderId: "u1",
        amount: 1000,
        status: "valid",
        timestamp: 100,
      };

      setupTableQuery([mockLot], [mockBid]);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          status: "sold",
          winnerId: "u1",
        })
      );
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "userActivity",
        expect.objectContaining({
          userId: "seller1",
          type: "listing_sold",
          description: expect.stringContaining("Listing sold for R") as string,
          relatedId: "a1",
        })
      );
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "userActivity",
        expect.objectContaining({
          userId: "u1",
          type: "bid_won",
          description: expect.stringContaining("Won auction for R") as string,
          relatedId: "a1",
        })
      );
    });

    it("should handle lower bid in tie-break reduce", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        reservePrice: 500,
        status: "assigned",
        auctionId: "auction1",
      };
      const highBid = {
        _id: "b1" as Id<"bids">,
        lotId: "a1" as Id<"lots">,
        bidderId: "u1",
        amount: 1000,
        status: "valid",
        timestamp: 100,
      };
      const lowBid = {
        _id: "b2" as Id<"bids">,
        lotId: "a1" as Id<"lots">,
        bidderId: "u2",
        amount: 500,
        status: "valid",
        timestamp: 200,
      };

      setupTableQuery([mockLot], [highBid, lowBid]);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          status: "sold",
          winnerId: "u1",
        })
      );
    });

    it("should hold an expired lot under consideration if reserve not met", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 400,
        reservePrice: 500,
        status: "assigned",
        auctionId: "auction1",
      };
      const mockBid = {
        _id: "b1" as Id<"bids">,
        lotId: "a1" as Id<"lots">,
        bidderId: "u1",
        amount: 400,
        status: "valid",
        timestamp: 100,
      };

      setupTableQuery([mockLot], [mockBid]);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          status: "under_consideration",
          winnerId: "u1",
          considerationDeadline: expect.any(Number) as number,
        })
      );
      expect(mockCtx.db.patch).not.toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({ auctionId: undefined })
      );
      expect(mockCtx.db.insert).not.toHaveBeenCalledWith(
        "userActivity",
        expect.anything()
      );
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "notifications",
        expect.objectContaining({ title: "Your bid is with the seller" })
      );
    });

    it("should skip voided bids when settling", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        reservePrice: 500,
        status: "assigned",
        auctionId: "auction1",
      };
      const mockBid = {
        _id: "b1" as Id<"bids">,
        lotId: "a1" as Id<"lots">,
        bidderId: "u1",
        amount: 1000,
        status: "voided",
        timestamp: 100,
      };

      setupTableQuery([mockLot], [mockBid]);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          status: "unsold",
          auctionId: undefined,
        })
      );
      expect(mockCtx.db.insert).not.toHaveBeenCalledWith(
        "userActivity",
        expect.anything()
      );
    });

    it("should settle lot as unsold when no bids exist", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test Auction",
        currentPrice: 1000,
        reservePrice: 500,
        status: "assigned",
        auctionId: "auction1",
      };

      setupTableQuery([mockLot], []);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          status: "unsold",
          winnerId: undefined,
          auctionId: undefined,
        })
      );
      expect(mockCtx.db.insert).not.toHaveBeenCalledWith(
        "userActivity",
        expect.anything()
      );
    });

    it("skips lots whose parent auction is not published", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test Auction",
        currentPrice: 1000,
        reservePrice: 500,
        status: "assigned",
        auctionId: "auction1",
      };

      setupTableQuery([mockLot], []);
      mockCtx.db.get.mockResolvedValue({
        status: "draft",
        endTime: Date.now() - 1000,
      });

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).not.toHaveBeenCalled();
    });

    it("skips lots whose effective end time has not passed", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test Auction",
        currentPrice: 1000,
        reservePrice: 500,
        status: "assigned",
        auctionId: "auction1",
      };

      setupTableQuery([mockLot], []);
      mockCtx.db.get.mockResolvedValue({
        status: "published",
        endTime: Date.now() + 60_000,
      });

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).not.toHaveBeenCalled();
    });

    it("should handle tie-break - earlier timestamp wins", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        reservePrice: 500,
        status: "assigned",
        auctionId: "auction1",
      };
      const earlierBid = {
        _id: "b1" as Id<"bids">,
        lotId: "a1" as Id<"lots">,
        bidderId: "u1",
        amount: 1000,
        status: "valid",
        timestamp: 100,
      };
      const laterBid = {
        _id: "b2" as Id<"bids">,
        lotId: "a1" as Id<"lots">,
        bidderId: "u2",
        amount: 1000,
        status: "valid",
        timestamp: 200,
      };

      setupTableQuery([mockLot], [laterBid, earlierBid]);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          status: "sold",
          winnerId: "u1",
        })
      );
    });

    const setupCloseQuery = (
      auctions: Record<string, unknown>[],
      byStatusLots: Record<string, unknown>[],
      byAuctionLots: Record<string, unknown>[]
    ) => {
      mockCtx.db.query = vi.fn().mockImplementation((table: string) => {
        const q = mockQuery();
        if (table === "auctions") {
          q.collect.mockResolvedValue(auctions);
          return q;
        }
        if (table === "lots") {
          q.withIndex = vi.fn((index: string, cb?: (i: IndexQuery) => void) => {
            if (cb) {
              cb({
                eq: vi.fn().mockReturnThis(),
                lte: vi.fn().mockReturnThis(),
                gt: vi.fn().mockReturnThis(),
                lt: vi.fn().mockReturnThis(),
                gte: vi.fn().mockReturnThis(),
              });
            }
            q.collect.mockResolvedValue(
              index === "by_status" ? byStatusLots : byAuctionLots
            );
            return q;
          });
          q.take = vi.fn().mockResolvedValue(byStatusLots);
        }
        return q;
      });
    };

    it("auto-closes a completed auction with no remaining assigned lots", async () => {
      const auction = {
        _id: "auc1",
        status: "published",
        endTime: Date.now() - 1000,
      };
      setupCloseQuery([auction], [], []);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "auctions",
        "auc1",
        expect.objectContaining({ status: "closed" })
      );
      expect(deleteAuctionEngagementScores).toHaveBeenCalledWith(
        mockCtx,
        "auc1"
      );
    });

    it("leaves an auction open while assigned lots remain", async () => {
      const auction = {
        _id: "auc1",
        status: "published",
        endTime: Date.now() - 1000,
      };
      setupCloseQuery(
        [auction],
        [],
        [{ _id: "l1", status: "assigned", auctionId: "auc1" }]
      );

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).not.toHaveBeenCalledWith(
        "auctions",
        "auc1",
        expect.anything()
      );
    });

    it("does not close an auction whose window has not elapsed", async () => {
      const auction = {
        _id: "auc2",
        status: "published",
        endTime: Date.now() + 100_000,
      };
      setupCloseQuery([auction], [], []);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).not.toHaveBeenCalledWith(
        "auctions",
        "auc2",
        expect.anything()
      );
    });
  });

  describe("cleanupDraftsHandler edge cases", () => {
    it("should handle no drafts to clean up", async () => {
      mockCtx.db.query = vi.fn().mockReturnValue(
        Object.assign(mockQuery(), {
          take: vi.fn().mockResolvedValue([]),
        })
      );

      const result = await cleanupDraftsHandler(
        mockCtx as unknown as MutationCtx
      );

      expect(result.deleted).toBe(0);
      expect(result.errors).toBe(0);
    });

    it("should attempt to delete draft images", async () => {
      const mockDraft = {
        _id: "d1",
        status: "draft",
        images: { main: "img1" },
        _creationTime: Date.now() - 40 * 24 * 60 * 60 * 1000,
      };
      mockCtx.db.query = vi.fn().mockReturnValue(
        Object.assign(mockQuery(), {
          take: vi.fn().mockResolvedValue([mockDraft]),
        })
      );

      await cleanupDraftsHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.delete).toHaveBeenCalledWith("lots", "d1");
    });
  });

  describe("calculateAndRecordFees idempotency", () => {
    it("should skip insert when lotFee record already exists", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        status: "sold",
      };
      const mockFee = {
        _id: "f1",
        name: "Seller Commission",
        feeType: "percentage",
        value: 0.05,
        appliesTo: "seller",
        isActive: true,
      };
      const existingLotFee = {
        _id: "af1",
        lotId: "a1",
        feeId: "f1",
        appliedTo: "seller",
      };

      setupTableQuery([], [], [mockFee], existingLotFee);

      await calculateAndRecordFees(
        mockCtx as unknown as MutationCtx,
        mockLot as never
      );

      // The fee-row ledger entry is not duplicated (only the resolved platform
      // premium, which has no `feeId`, is newly recorded).
      expect(mockCtx.db.insert).not.toHaveBeenCalledWith(
        "lotFees",
        expect.objectContaining({ feeId: "f1" })
      );
    });

    it("should insert lotFee when no existing record found", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        status: "sold",
      };
      const mockFee = {
        _id: "f1",
        name: "Seller Commission",
        feeType: "percentage",
        value: 0.05,
        appliesTo: "seller",
        isActive: true,
      };

      setupTableQuery([], [], [mockFee], null);

      await calculateAndRecordFees(
        mockCtx as unknown as MutationCtx,
        mockLot as never
      );

      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "lotFees",
        expect.objectContaining({
          lotId: "a1",
          feeId: "f1",
          feeName: expect.any(String) as string,
          appliedTo: "seller",
          feeType: expect.any(String) as string,
          rate: expect.any(Number) as number,
          salePrice: expect.any(Number) as number,
          calculatedAmount: expect.any(Number) as number,
          createdAt: expect.any(Number) as number,
        })
      );
    });

    it("records the buyer side of a fee that applies to both sides", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        status: "sold",
      };
      const mockFee = {
        _id: "f1",
        name: "Transaction Fee",
        feeType: "percentage",
        value: 0.02,
        appliesTo: "both",
        isActive: true,
      };

      setupTableQuery([], [], [mockFee], null);

      await calculateAndRecordFees(
        mockCtx as unknown as MutationCtx,
        mockLot as never
      );

      const appliedTo = mockCtx.db.insert.mock.calls.map(
        (call) => (call[1] as { appliedTo: string }).appliedTo
      );
      expect(appliedTo).toContain("seller");
      expect(appliedTo).toContain("buyer");
    });

    it("skips the buyer ledger row when one already exists", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        status: "sold",
      };
      const mockFee = {
        _id: "f1",
        name: "Transaction Fee",
        feeType: "percentage",
        value: 0.02,
        appliesTo: "both",
        isActive: true,
      };

      setupTableQuery([], [], [mockFee], {
        _id: "af1",
        lotId: "a1",
        feeId: "f1",
        appliedTo: "buyer",
      });

      await calculateAndRecordFees(
        mockCtx as unknown as MutationCtx,
        mockLot as never
      );

      const appliedTo = mockCtx.db.insert.mock.calls.map(
        (call) => (call[1] as { appliedTo: string }).appliedTo
      );
      expect(appliedTo).not.toContain("buyer");
    });

    it("persists the resolved auction-default fees as ledger rows and counts them in the audit total", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        status: "sold",
        resolvedBuyerPremiumPct: 0.05,
        resolvedSellerCommissionPct: 0.03,
      };

      setupTableQuery([], [], [], null);

      await calculateAndRecordFees(
        mockCtx as unknown as MutationCtx,
        mockLot as never
      );

      expect(mockCtx.db.insert).toHaveBeenCalledTimes(2);
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "lotFees",
        expect.objectContaining({
          source: "auction",
          appliedTo: "buyer",
          calculatedAmount: 50,
        })
      );
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "lotFees",
        expect.objectContaining({
          source: "auction",
          appliedTo: "seller",
          calculatedAmount: 30,
        })
      );
      expect(adminUtils.logAudit).toHaveBeenCalledWith(
        mockCtx,
        expect.objectContaining({
          action: "CALCULATE_FEES",
          details: expect.stringContaining("80.00") as string,
        })
      );
    });

    it("does not re-insert or re-count a resolved fee that is already in the ledger", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        status: "sold",
        resolvedBuyerPremiumPct: 0.05,
      };

      setupTableQuery([], [], [], {
        _id: "af1",
        lotId: "a1",
        appliedTo: "buyer",
        source: "auction",
      });

      await calculateAndRecordFees(
        mockCtx as unknown as MutationCtx,
        mockLot as never
      );

      expect(mockCtx.db.insert).not.toHaveBeenCalled();
      expect(adminUtils.logAudit).not.toHaveBeenCalled();
    });

    it("combines platformFees-sourced and resolved auction-default fees", async () => {
      const mockLot = {
        _id: "a1",
        title: "Test",
        currentPrice: 1000,
        status: "sold",
        resolvedBuyerPremiumPct: 0.05,
      };
      const mockFee = {
        _id: "f1",
        name: "Seller Commission",
        feeType: "percentage",
        value: 0.05,
        appliesTo: "seller",
        isActive: true,
      };

      setupTableQuery([], [], [mockFee], null);

      await calculateAndRecordFees(
        mockCtx as unknown as MutationCtx,
        mockLot as never
      );

      // The seller fee row and the buyer premium row.
      expect(mockCtx.db.insert).toHaveBeenCalledTimes(2);
      expect(adminUtils.logAudit).toHaveBeenCalledWith(
        mockCtx,
        expect.objectContaining({
          action: "CALCULATE_FEES",
          details: expect.stringContaining("100.00") as string,
        })
      );
    });
  });
});
