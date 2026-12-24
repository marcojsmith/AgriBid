import { describe, it, expect, vi, beforeEach } from "vitest";

import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import {
  settleDueLotHandler,
  settleExpiredLotsHandler,
  cleanupDraftsHandler,
} from "./internal";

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

vi.mock("../lib/storage", () => ({
  extractImageStorageIds: vi.fn((images: unknown): string[] => {
    if (Array.isArray(images)) return images.filter(Boolean) as string[];
    if (images && typeof images === "object") {
      const o = images as Record<string, unknown>;
      return [
        o.front,
        o.engine,
        o.cabin,
        o.rear,
        ...((o.additional as unknown[] | undefined) ?? []),
      ].filter((id): id is string => typeof id === "string" && id.length > 0);
    }
    return [];
  }),
  deleteAuctionImages: vi.fn(),
  safeDelete: vi.fn(
    async (
      ctx: { storage: { delete: (id: string) => Promise<void> } },
      storageId: string,
      label: string
    ) => {
      try {
        await ctx.storage.delete(storageId);
      } catch (e) {
        console.warn(`Failed to delete ${label}: ${storageId}`, e);
      }
    }
  ),
}));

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

describe("Internal Mutations Branch Coverage", () => {
  let mockCtx: {
    db: {
      query: ReturnType<typeof vi.fn>;
      patch: ReturnType<typeof vi.fn>;
      delete: ReturnType<typeof vi.fn>;
      get: ReturnType<typeof vi.fn>;
      insert: ReturnType<typeof vi.fn>;
    };
    storage: {
      delete: ReturnType<typeof vi.fn>;
    };
    scheduler: {
      runAfter: ReturnType<typeof vi.fn>;
    };
    runMutation: ReturnType<typeof vi.fn>;
  };

  const setupTableQuery = (
    lots: Record<string, unknown>[] = [],
    bids: Record<string, unknown>[] = []
  ) => {
    // The nested per-lot mutation re-reads the lot it settles.
    const getOther = mockCtx.db.get as (
      table: string,
      id: string
    ) => Promise<unknown>;
    mockCtx.db.get = vi.fn((table: string, id: string) =>
      table === "lots"
        ? Promise.resolve(lots.find((lot) => lot._id === id) ?? null)
        : getOther(table, id)
    );
    mockCtx.db.query = vi.fn().mockImplementation((table: string) => {
      if (table === "lots") {
        const q = mockQuery();
        q.collect = vi.fn().mockResolvedValue(lots);
        q.take = vi.fn().mockResolvedValue(lots);
        return q;
      }
      if (table === "auctions") {
        const q = mockQuery();
        q.collect = vi
          .fn()
          .mockResolvedValue([{ _id: "auction1", endTime: 100 }]);
        return q;
      }
      if (table === "bids") {
        const q = mockQuery();
        q.collect = vi.fn().mockResolvedValue(bids);
        return Object.assign(q, createAsyncIterable(bids));
      }
      return mockQuery();
    });
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockCtx = {
      db: {
        query: vi.fn(() => ({
          withIndex: vi.fn().mockReturnThis(),
          filter: vi.fn((cb: (q: unknown) => void) => {
            cb({
              lte: vi.fn(),
              field: vi.fn(),
            });
            return {
              collect: vi.fn().mockResolvedValue([]),
            };
          }),
          collect: vi.fn().mockResolvedValue([]),
          order: vi.fn().mockReturnThis(),
          take: vi.fn().mockResolvedValue([]),
        })),
        patch: vi.fn(),
        delete: vi.fn(),
        get: vi.fn().mockResolvedValue({ status: "published", endTime: 100 }),
        insert: vi.fn(),
      },
      storage: {
        delete: vi.fn(),
      },
      scheduler: {
        runAfter: vi.fn(),
      },
      runMutation: vi.fn(
        (_ref: unknown, args: { lotId: Id<"lots">; now: number }) =>
          settleDueLotHandler(mockCtx as unknown as MutationCtx, args)
      ),
    };
  });

  describe("settleExpiredLotsHandler", () => {
    it("reads the lots of each published sale", async () => {
      setupTableQuery();
      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);
      expect(mockCtx.db.query).toHaveBeenCalledWith("lots");
    });
  });

  describe("settleExpiredLotsHandler reduce branches", () => {
    it("handles amount equal and timestamp higher in reduce", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        status: "assigned",
        reservePrice: 100,
        currentPrice: 200,
        auctionId: "auction1",
        title: "Test",
      };
      const bids = [
        {
          _id: "b1" as Id<"bids">,
          lotId: "a1" as Id<"lots">,
          bidderId: "u1",
          amount: 200,
          timestamp: 100,
          status: "valid",
        },
        {
          _id: "b2" as Id<"bids">,
          lotId: "a1" as Id<"lots">,
          bidderId: "u2",
          amount: 200,
          timestamp: 200,
          status: "valid",
        },
      ];

      setupTableQuery([lot], bids);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          winnerId: "u1",
        })
      );
    });

    it("handles amount lower in reduce", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        status: "assigned",
        reservePrice: 100,
        currentPrice: 200,
        auctionId: "auction1",
        title: "Test",
      };
      const bids = [
        {
          _id: "b1" as Id<"bids">,
          lotId: "a1" as Id<"lots">,
          bidderId: "u1",
          amount: 200,
          timestamp: 100,
          status: "valid",
        },
        {
          _id: "b2" as Id<"bids">,
          lotId: "a1" as Id<"lots">,
          bidderId: "u2",
          amount: 150,
          timestamp: 200,
          status: "valid",
        },
      ];

      setupTableQuery([lot], bids);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          winnerId: "u1",
        })
      );
    });

    it("handles amount higher in reduce", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        status: "assigned",
        reservePrice: 100,
        currentPrice: 200,
        auctionId: "auction1",
        title: "Test",
      };
      const bids = [
        {
          _id: "b1" as Id<"bids">,
          lotId: "a1" as Id<"lots">,
          bidderId: "u1",
          amount: 150,
          timestamp: 100,
          status: "valid",
        },
        {
          _id: "b2" as Id<"bids">,
          lotId: "a1" as Id<"lots">,
          bidderId: "u2",
          amount: 200,
          timestamp: 200,
          status: "valid",
        },
      ];

      setupTableQuery([lot], bids);

      await settleExpiredLotsHandler(mockCtx as unknown as MutationCtx);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          winnerId: "u2",
        })
      );
    });
  });

  describe("cleanupDraftsHandler branches", () => {
    it("handles explicit system false", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        images: {},
      };
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValueOnce([lot]).mockResolvedValue([]),
      });

      const result = await cleanupDraftsHandler(
        mockCtx as unknown as MutationCtx,
        { system: false }
      );
      expect(result.deleted).toBe(1);
    });

    it("handles explicit system true", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        images: {},
      };
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValueOnce([lot]).mockResolvedValue([]),
      });

      const result = await cleanupDraftsHandler(
        mockCtx as unknown as MutationCtx,
        { system: true }
      );
      expect(result.deleted).toBe(1);
    });

    it("handles default system value", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        images: {},
      };
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValueOnce([lot]).mockResolvedValue([]),
      });

      const result = await cleanupDraftsHandler(
        mockCtx as unknown as MutationCtx
      );
      expect(result.deleted).toBe(1);
    });

    it("handles lot with conditionReportUrl", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        images: {},
        conditionReportUrl: "storage1",
      };

      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValueOnce([lot]).mockResolvedValue([]),
      });

      await cleanupDraftsHandler(mockCtx as unknown as MutationCtx);
      expect(mockCtx.storage.delete).toHaveBeenCalledWith("storage1");
    });

    it("deletes the cold start video of an abandoned draft", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        images: {},
        coldStartVideo: "video1",
      };

      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValueOnce([lot]).mockResolvedValue([]),
      });

      await cleanupDraftsHandler(mockCtx as unknown as MutationCtx);
      expect(mockCtx.storage.delete).toHaveBeenCalledWith("video1");
    });

    it("handles storage delete failure", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        images: {},
        conditionReportUrl: "storage1",
      };

      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValueOnce([lot]).mockResolvedValue([]),
      });

      mockCtx.storage.delete.mockRejectedValue(new Error("Storage fail"));
      const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {
        // intentional no-op
      });

      const result = await cleanupDraftsHandler(
        mockCtx as unknown as MutationCtx
      );
      expect(result.deleted).toBe(1);
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it("handles general delete failure", async () => {
      const lot = {
        _id: "a1" as Id<"lots">,
        images: {},
      };

      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        filter: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
        take: vi.fn().mockResolvedValueOnce([lot]).mockResolvedValue([]),
      });

      mockCtx.db.delete.mockRejectedValue(new Error("DB fail"));
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        // intentional no-op
      });

      const result = await cleanupDraftsHandler(
        mockCtx as unknown as MutationCtx
      );
      expect(result.errors).toBe(1);
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });
});
