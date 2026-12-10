import { describe, it, expect, vi, beforeEach } from "vitest";
import { ConvexError } from "convex/values";

import * as auth from "./lib/auth";
import {
  markAsReadHandler,
  markAllReadHandler,
  batchFetchReadCounts,
} from "./notifications";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

vi.mock("./lib/auth", () => ({
  getAuthUser: vi.fn(),
  requireAuth: vi.fn(),
  resolveUserId: vi.fn(),
}));

interface QueryMock {
  withIndex: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  take: ReturnType<typeof vi.fn>;
  unique: ReturnType<typeof vi.fn>;
  collect: ReturnType<typeof vi.fn>;
  paginate: ReturnType<typeof vi.fn>;
}

interface MockCtxType {
  db: {
    get: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
  };
}

describe("Notifications Coverage", () => {
  let mockCtx: MockCtxType;
  let queryMock: QueryMock;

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
      order: vi.fn().mockReturnThis(),
      take: vi.fn().mockResolvedValue([]),
      unique: vi.fn().mockResolvedValue(null),
      collect: vi.fn().mockResolvedValue([]),
      paginate: vi.fn(),
    };
    mockCtx = {
      db: {
        get: vi.fn(),
        insert: vi.fn().mockResolvedValue("id123"),
        patch: vi.fn().mockResolvedValue(undefined),
        query: vi.fn(() => queryMock),
      },
    };
  });

  describe("markAsReadHandler", () => {
    it("should throw if resolveUserId fails", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue(null);
      await expect(
        markAsReadHandler(mockCtx as unknown as MutationCtx, {
          notificationId: "n1" as Id<"notifications">,
        })
      ).rejects.toThrow("Unable to determine user ID");
    });

    it("should throw if notification not found", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      mockCtx.db.get.mockResolvedValue(null);
      await expect(
        markAsReadHandler(mockCtx as unknown as MutationCtx, {
          notificationId: "n1" as Id<"notifications">,
        })
      ).rejects.toThrow(ConvexError);
    });

    it("should create read receipt for global announcement", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      mockCtx.db.get.mockResolvedValue({ _id: "a1", recipientId: "all" });
      queryMock.unique.mockResolvedValue(null); // not yet read

      await markAsReadHandler(mockCtx as unknown as MutationCtx, {
        notificationId: "a1" as Id<"notifications">,
      });
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "readReceipts",
        expect.objectContaining({
          userId: "user1",
          notificationId: "a1",
        })
      );
    });

    it("should do nothing if read receipt already exists", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      mockCtx.db.get.mockResolvedValue({ _id: "a1", recipientId: "all" });
      queryMock.unique.mockResolvedValue({ _id: "r1" }); // already exists

      await markAsReadHandler(mockCtx as unknown as MutationCtx, {
        notificationId: "a1" as Id<"notifications">,
      });
      expect(mockCtx.db.insert).not.toHaveBeenCalled();
    });

    it("should throw if personal notification belongs to someone else", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      mockCtx.db.get.mockResolvedValue({ _id: "n1", recipientId: "user2" });

      await expect(
        markAsReadHandler(mockCtx as unknown as MutationCtx, {
          notificationId: "n1" as Id<"notifications">,
        })
      ).rejects.toThrow(ConvexError);
    });

    it("should successfully mark personal notification as read", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");
      mockCtx.db.get.mockResolvedValue({
        _id: "n1",
        recipientId: "user1",
        isRead: false,
      });

      await markAsReadHandler(mockCtx as unknown as MutationCtx, {
        notificationId: "n1" as Id<"notifications">,
      });

      expect(mockCtx.db.patch).toHaveBeenCalledTimes(1);
      expect(mockCtx.db.patch).toHaveBeenCalledWith("notifications", "n1", {
        isRead: true,
      });
      expect(mockCtx.db.insert).not.toHaveBeenCalled();
    });
  });

  describe("markAllReadHandler", () => {
    it("should mark all as read including announcements", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");

      // Unread personal rows as of now, then the latest broadcasts.
      queryMock.take
        .mockResolvedValueOnce([{ _id: "n1" }, { _id: "n2" }])
        .mockResolvedValueOnce([{ _id: "a1" }, { _id: "a2" }]);
      // a1 already has a receipt; a2 does not.
      queryMock.unique
        .mockResolvedValueOnce({ _id: "r1" })
        .mockResolvedValueOnce(null);

      await markAllReadHandler(mockCtx as unknown as MutationCtx);

      expect(mockCtx.db.patch).toHaveBeenCalledTimes(2); // n1, n2
      expect(mockCtx.db.insert).toHaveBeenCalledTimes(1); // a2 only
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "readReceipts",
        expect.objectContaining({
          notificationId: "a2",
          userId: "user1",
        })
      );
    });

    it("should throw if user ID cannot be resolved", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue(null);
      await expect(
        markAllReadHandler(mockCtx as unknown as MutationCtx)
      ).rejects.toThrow("Unable to determine user ID");
    });

    it("should handle large number of notifications via chunking", async () => {
      vi.mocked(auth.requireAuth).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("user1");

      // 60 personal notifications (2 batches of 50)
      const personal = Array.from({ length: 60 }, (_, i) => ({
        _id: `n${String(i)}`,
      }));
      queryMock.take.mockResolvedValueOnce(personal).mockResolvedValueOnce([]); // no announcements

      await markAllReadHandler(mockCtx as unknown as MutationCtx);
      expect(mockCtx.db.patch).toHaveBeenCalledTimes(60);
    });
  });

  describe("batchFetchReadCounts", () => {
    it("should return empty Map for empty input array", async () => {
      const result = await batchFetchReadCounts(
        mockCtx as unknown as QueryCtx,
        []
      );
      expect(result).toBeInstanceOf(Map);
      expect(result.size).toBe(0);
      expect(mockCtx.db.query).not.toHaveBeenCalled();
    });

    it("should fetch read counts for each notification", async () => {
      const notificationIds = [
        "n1",
        "n2",
        "n3",
      ] as unknown as Id<"notifications">[];
      queryMock.collect
        .mockResolvedValueOnce([{ _id: "r1" }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ _id: "r2" }, { _id: "r3" }]);

      const result = await batchFetchReadCounts(
        mockCtx as unknown as QueryCtx,
        notificationIds
      );

      expect(result.get("n1" as Id<"notifications">)).toBe(1);
      expect(result.get("n2" as Id<"notifications">)).toBe(0);
      expect(result.get("n3" as Id<"notifications">)).toBe(2);
    });
  });
});
