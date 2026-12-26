import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  toggleWatchlistHandler,
  isWatchedHandler,
  getWatchedLotsHandler,
  getWatchedLotIdsHandler,
  getWatchedLotIdsForLotsHandler,
} from "./watchlist";
import * as auth from "./lib/auth";
import * as auctions from "./auctions";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

vi.mock("./lib/auth", () => ({
  requireAuth: vi.fn(),
  resolveUserId: vi.fn(),
  getAuthUser: vi.fn(),
}));

vi.mock("./lib/lotCounters", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/lotCounters")>()),
  adjustWatcherCount: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("./auctions", () => ({
  toLotSummary: vi.fn((_ctx: unknown, a: { _id: unknown }) =>
    Promise.resolve({ _id: a._id, title: "Auction" })
  ),
  toLotSummaries: vi.fn((_ctx: unknown, lots: { _id: unknown }[]) =>
    Promise.resolve(lots.map((a) => ({ _id: a._id, title: "Auction" })))
  ),
  LotSummaryValidator: { fields: {} },
}));

interface MockQuery {
  withIndex: ReturnType<typeof vi.fn>;
  first: ReturnType<typeof vi.fn>;
  paginate: ReturnType<typeof vi.fn>;
  take: ReturnType<typeof vi.fn>;
}

interface MockCtx {
  db: {
    query: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
  };
}

describe("Watchlist Coverage", () => {
  let mockCtx: MockCtx;
  let queryMock: MockQuery;

  beforeEach(() => {
    vi.resetAllMocks();
    queryMock = {
      withIndex: vi.fn((_index: string, cb?: (q: unknown) => unknown) => {
        if (cb) {
          cb({
            eq: vi.fn().mockReturnThis(),
            lte: vi.fn().mockReturnThis(),
            gt: vi.fn().mockReturnThis(),
            lt: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
          });
        }
        return queryMock;
      }),
      first: vi.fn().mockResolvedValue(null),
      take: vi.fn().mockResolvedValue([]),
      paginate: vi.fn().mockResolvedValue({
        page: [],
        isDone: true,
        continueCursor: "",
      }),
    };
    mockCtx = {
      db: {
        query: vi.fn(() => queryMock),
        insert: vi.fn().mockResolvedValue("id123"),
        delete: vi.fn().mockResolvedValue(undefined),
        get: vi
          .fn()
          .mockResolvedValue({ _id: "a1", title: "Test", status: "assigned" }),
      },
    };
  });

  describe("toggleWatchlistHandler", () => {
    it("keeps an existing watch when the requested state is watching", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({ _id: "u1" });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      queryMock.first.mockResolvedValue({ _id: "w1" });
      expect(
        await toggleWatchlistHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1" as Id<"lots">,
          viewerId: "user1",
          watching: true,
        })
      ).toBe(true);
      expect(mockCtx.db.delete).not.toHaveBeenCalled();
    });
    it("rejects a changed account before reading or changing the watch", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({ _id: "u1" });
      vi.mocked(auth.resolveUserId).mockReturnValue("new-user");
      await expect(
        toggleWatchlistHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1" as Id<"lots">,
          viewerId: "old-user",
        })
      ).rejects.toThrow("Account changed");
      expect(mockCtx.db.query).not.toHaveBeenCalled();
      expect(mockCtx.db.delete).not.toHaveBeenCalled();
      expect(mockCtx.db.insert).not.toHaveBeenCalled();
    });
    it("should throw if resolveUserId returns null", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue(null);

      await expect(
        toggleWatchlistHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1" as Id<"lots">,
        })
      ).rejects.toThrow("Unable to determine user ID");
    });

    it("should delete if existing", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      queryMock.first.mockResolvedValue({ _id: "w1" });

      const result = await toggleWatchlistHandler(
        mockCtx as unknown as MutationCtx,
        {
          lotId: "a1" as Id<"lots">,
          viewerId: "user1",
        }
      );
      expect(result).toBe(false);
      expect(mockCtx.db.delete).toHaveBeenCalledWith("watchlist", "w1");
    });

    it("rejects lots buyers cannot see (e.g. drafts)", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({ _id: "u1" });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      queryMock.first.mockResolvedValue(null);
      mockCtx.db.get.mockResolvedValue({ _id: "a1", status: "draft" });

      await expect(
        toggleWatchlistHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1" as Id<"lots">,
        })
      ).rejects.toThrow("Lot not found");
      expect(mockCtx.db.insert).not.toHaveBeenCalled();
    });

    it("should insert if not existing", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      queryMock.first.mockResolvedValue(null);

      const result = await toggleWatchlistHandler(
        mockCtx as unknown as MutationCtx,
        {
          lotId: "a1" as Id<"lots">,
        }
      );
      expect(result).toBe(true);
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "watchlist",
        expect.objectContaining({ lotId: "a1" })
      );
    });
  });

  describe("isWatchedHandler", () => {
    it("should return true if existing", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      queryMock.first.mockResolvedValue({ _id: "w1" });

      const result = await isWatchedHandler(mockCtx as unknown as QueryCtx, {
        lotId: "a1" as Id<"lots">,
      });
      expect(result).toBe(true);
    });

    it("should return false if not authenticated", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);
      const result = await isWatchedHandler(mockCtx as unknown as QueryCtx, {
        lotId: "a1" as Id<"lots">,
      });
      expect(result).toBe(false);
    });

    it("should return false if resolveUserId returns null", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue(null);
      const result = await isWatchedHandler(mockCtx as unknown as QueryCtx, {
        lotId: "a1" as Id<"lots">,
      });
      expect(result).toBe(false);
    });

    it("should return false and log on error", async () => {
      vi.mocked(auth.getAuthUser).mockRejectedValue(new Error("Fail"));
      const spy = vi.spyOn(console, "error").mockImplementation(() => {
        // intentional no-op: silences the expected error log under test
      });
      const result = await isWatchedHandler(mockCtx as unknown as QueryCtx, {
        lotId: "a1" as Id<"lots">,
      });
      expect(result).toBe(false);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });

    it("should return false for unauthenticated error", async () => {
      vi.mocked(auth.getAuthUser).mockRejectedValue(
        new Error("Unauthenticated")
      );
      const spy = vi.spyOn(console, "error").mockImplementation(() => {
        // intentional no-op: test asserts Unauthenticated errors are never logged
      });
      const result = await isWatchedHandler(mockCtx as unknown as QueryCtx, {
        lotId: "a1" as Id<"lots">,
      });
      expect(result).toBe(false);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  describe("getWatchedLotIdsForLotsHandler", () => {
    it("deduplicates requested lots and probes only the resolved user's index", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({ _id: "u1" });
      vi.mocked(auth.resolveUserId).mockReturnValue("legacy-user");
      queryMock.first
        .mockResolvedValueOnce({ _id: "w1", lotId: "a1" })
        .mockResolvedValueOnce(null);
      const result = await getWatchedLotIdsForLotsHandler(
        mockCtx as unknown as QueryCtx,
        {
          lotIds: ["a1", "a2", "a1"] as Id<"lots">[],
        }
      );
      expect(result).toEqual(["a1"]);
      expect(queryMock.first).toHaveBeenCalledTimes(2);
      expect(queryMock.withIndex).toHaveBeenCalledWith(
        "by_user_lot",
        expect.any(Function)
      );
    });

    it("returns no watched lots for a guest", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);
      expect(
        await getWatchedLotIdsForLotsHandler(mockCtx as unknown as QueryCtx, {
          lotIds: ["a1"] as Id<"lots">[],
        })
      ).toEqual([]);
      expect(mockCtx.db.query).not.toHaveBeenCalled();
    });

    it("holds an expected user's results until Convex authentication arrives", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);
      expect(
        await getWatchedLotIdsForLotsHandler(mockCtx as unknown as QueryCtx, {
          lotIds: ["a1"] as Id<"lots">[],
          viewerId: "user1",
        })
      ).toBeNull();
    });

    it("holds results while the client and Convex identities differ", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({ _id: "old-user" });
      vi.mocked(auth.resolveUserId).mockReturnValue("old-user");
      expect(
        await getWatchedLotIdsForLotsHandler(mockCtx as unknown as QueryCtx, {
          lotIds: ["a1"] as Id<"lots">[],
          viewerId: "new-user",
        })
      ).toBeNull();
      expect(mockCtx.db.query).not.toHaveBeenCalled();
    });

    it("rejects batches larger than 24", async () => {
      await expect(
        getWatchedLotIdsForLotsHandler(mockCtx as unknown as QueryCtx, {
          lotIds: Array.from(
            { length: 25 },
            (_, i) => `lot${String(i)}` as Id<"lots">
          ),
        })
      ).rejects.toThrow();
    });
  });

  describe("getWatchedLotsHandler", () => {
    it("should return empty if resolveUserId returns null", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue(null);
      const result = await getWatchedLotsHandler(
        mockCtx as unknown as QueryCtx,
        { paginationOpts: { numItems: 10, cursor: null } }
      );
      expect(result.page).toHaveLength(0);
    });

    it("should return empty if not authenticated", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);
      const result = await getWatchedLotsHandler(
        mockCtx as unknown as QueryCtx,
        { paginationOpts: { numItems: 10, cursor: null } }
      );
      expect(result.page).toHaveLength(0);
    });

    it("should return paginated auctions", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      queryMock.paginate.mockResolvedValue({
        page: [{ lotId: "a1" as Id<"lots"> }],
        isDone: true,
        continueCursor: "next",
      });

      const result = await getWatchedLotsHandler(
        mockCtx as unknown as QueryCtx,
        { paginationOpts: { numItems: 10, cursor: null } }
      );
      expect(result.page).toHaveLength(1);
      expect(auctions.toLotSummaries).toHaveBeenCalled();
    });

    it("should filter out missing auctions", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      queryMock.paginate.mockResolvedValue({
        page: [{ lotId: "a1" as Id<"lots"> }],
        isDone: true,
        continueCursor: "next",
      });
      mockCtx.db.get.mockResolvedValue(null);

      const result = await getWatchedLotsHandler(
        mockCtx as unknown as QueryCtx,
        { paginationOpts: { numItems: 10, cursor: null } }
      );
      expect(result.page).toHaveLength(0);
    });

    it("should handle error gracefully", async () => {
      vi.mocked(auth.getAuthUser).mockRejectedValue(new Error("Fail"));
      const spy = vi.spyOn(console, "error").mockImplementation(() => {
        // intentional no-op: silences the expected error log under test
      });
      const result = await getWatchedLotsHandler(
        mockCtx as unknown as QueryCtx,
        { paginationOpts: { numItems: 10, cursor: null } }
      );
      expect(result.page).toHaveLength(0);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });

    it("should handle unauthenticated error gracefully", async () => {
      vi.mocked(auth.getAuthUser).mockRejectedValue(
        new Error("Unauthenticated")
      );
      const spy = vi.spyOn(console, "error").mockImplementation(() => {
        // intentional no-op: test asserts Unauthenticated errors are never logged
      });
      const result = await getWatchedLotsHandler(
        mockCtx as unknown as QueryCtx,
        { paginationOpts: { numItems: 10, cursor: null } }
      );
      expect(result.page).toHaveLength(0);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  describe("getWatchedLotIdsHandler", () => {
    it("should return empty if resolveUserId returns null", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue(null);
      const result = await getWatchedLotIdsHandler(
        mockCtx as unknown as QueryCtx
      );
      expect(result).toHaveLength(0);
    });

    it("should return up to the legacy cap of IDs", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");

      queryMock.take.mockResolvedValue([{ lotId: "a1" }, { lotId: "a2" }]);

      const result = await getWatchedLotIdsHandler(
        mockCtx as unknown as QueryCtx
      );
      expect(result).toEqual(["a1", "a2"]);
      expect(queryMock.take).toHaveBeenCalledWith(1001);
    });

    it("should truncate after 1000 rows", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      queryMock.take.mockResolvedValue(
        Array.from({ length: 1001 }, () => ({ lotId: "a" }))
      );

      const spy = vi.spyOn(console, "warn").mockImplementation(() => {
        // intentional no-op: silences the expected truncation warning
      });
      const result = await getWatchedLotIdsHandler(
        mockCtx as unknown as QueryCtx
      );
      expect(result).toHaveLength(1000);
      expect(spy).toHaveBeenCalledWith(
        expect.stringContaining("truncated after 1000 rows")
      );
      spy.mockRestore();
    });

    it("should handle error", async () => {
      vi.mocked(auth.getAuthUser).mockRejectedValue(new Error("Fail"));
      const spy = vi.spyOn(console, "error").mockImplementation(() => {
        // intentional no-op: silences the expected error log under test
      });
      const result = await getWatchedLotIdsHandler(
        mockCtx as unknown as QueryCtx
      );
      expect(result).toHaveLength(0);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });

    it("should handle unauthenticated error", async () => {
      vi.mocked(auth.getAuthUser).mockRejectedValue(
        new Error("Unauthenticated")
      );
      const spy = vi.spyOn(console, "error").mockImplementation(() => {
        // intentional no-op: test asserts Unauthenticated errors are never logged
      });
      const result = await getWatchedLotIdsHandler(
        mockCtx as unknown as QueryCtx
      );
      expect(result).toHaveLength(0);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });
});
