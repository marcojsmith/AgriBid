import { describe, it, expect, vi, beforeEach } from "vitest";

import * as auth from "../../lib/auth";
import {
  flagLotHandler,
  dismissFlagHandler,
  closeLotEarlyHandler,
  flagLot,
  dismissFlag,
  closeLotEarly,
} from "./publish";
import type { Doc, Id } from "../../_generated/dataModel";
import type { findWinningBid as FindWinningBid } from "../internal";
import type { MutationCtx } from "../../_generated/server";

vi.mock("../../browseProjection", () => ({
  reconcileBrowseProjection: vi.fn(),
}));

vi.mock("../../_generated/server", () => ({
  mutation: vi.fn((config: unknown) => config),
  query: vi.fn((config: unknown) => config),
  internalMutation: vi.fn((config: unknown) => config),
}));

// helper types for mocking
interface MockCtxType {
  db: {
    get: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
    normalizeId: ReturnType<typeof vi.fn>;
  };
  storage: {
    generateUploadUrl: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    getUrl: ReturnType<typeof vi.fn>;
  };
}

let mockCtx: MockCtxType;
const mockQ = {
  eq: vi.fn().mockReturnThis(),
  neq: vi.fn().mockReturnThis(),
  gte: vi.fn().mockReturnThis(),
  lte: vi.fn().mockReturnThis(),
  gt: vi.fn().mockReturnThis(),
  lt: vi.fn().mockReturnThis(),
  field: vi.fn((f: string) => f),
};

const queryMock = {
  withIndex: vi.fn((_name: string, cb?: (q: unknown) => void) => {
    if (typeof cb === "function") cb(mockQ);
    return queryMock;
  }),
  collect: vi.fn().mockResolvedValue([]),
};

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
    tryRequireAdmin: vi.fn(),
    requireAuth: vi.fn(),
    requireVerified: vi.fn(),
    getCallerRole: vi.fn(),
    getAuthUser: vi.fn(),
    resolveUserId: vi.fn(),
    UnauthorizedError,
  };
});

vi.mock("../../lib/lotCounters", () => ({
  getBidCount: vi.fn().mockResolvedValue(1),
}));

vi.mock("../../admin_utils", () => ({
  updateCounter: vi.fn(),
  logAudit: vi.fn(),
}));

const {
  calculateAndRecordFees,
  logAuctionSettlementActivity,
  enterConsideration,
  findWinningBid,
  isReserveMet,
} = vi.hoisted(() => ({
  calculateAndRecordFees: vi.fn().mockResolvedValue(undefined),
  logAuctionSettlementActivity: vi.fn().mockResolvedValue(undefined),
  enterConsideration: vi.fn().mockResolvedValue(undefined),
  findWinningBid: vi.fn<typeof FindWinningBid>().mockResolvedValue(undefined),
  isReserveMet: vi.fn().mockReturnValue(false),
}));

vi.mock("../../lib/lotPayments", () => ({
  createLotPayment: vi.fn(),
}));

vi.mock("../internal", () => ({
  calculateAndRecordFees,
  logAuctionSettlementActivity,
  enterConsideration,
  findWinningBid,
  isReserveMet,
  notifySale: vi.fn(),
  rankForSettlement: async (ctx: MutationCtx, lot: { _id: Id<"lots"> }) => ({
    scope: {},
    winningBid: await findWinningBid(ctx, lot._id, undefined),
  }),
  scheduleLotOutcome: vi.fn(),
}));

const createMockProfile = (userId: string, role: string) => ({
  userId,
  role,
  _id: "p1" as Id<"profiles">,
  _creationTime: Date.now(),
  isVerified: role === "verified" || role === "admin",
});

describe("Publish Mutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockCtx = {
      db: {
        get: vi.fn(),
        insert: vi.fn().mockResolvedValue("id"),
        patch: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
        query: vi.fn().mockReturnValue(queryMock),
        normalizeId: vi
          .fn()
          .mockImplementation((_table: string, id: string) => id),
      },
      storage: {
        generateUploadUrl: vi.fn().mockResolvedValue("url"),
        delete: vi.fn().mockResolvedValue(undefined),
        getUrl: vi.fn().mockResolvedValue("url"),
      },
    };

    // Default auth mocks
    vi.mocked(auth.requireAuth).mockResolvedValue({
      userId: "u1",
      _id: "u1",
    });
    vi.mocked(auth.requireVerified).mockResolvedValue({
      userId: "u1",
      profile: createMockProfile("u1", "verified") as Doc<"profiles">,
    });
    vi.mocked(auth.tryRequireAdmin).mockResolvedValue({
      authorized: true,
      user: { userId: "u1", _id: "u1" },
    });
  });

  describe("Exports and Registration", () => {
    it("should export all mutations with correct handlers", () => {
      expect(flagLot).toBeDefined();
      expect(dismissFlag).toBeDefined();
      expect(closeLotEarly).toBeDefined();

      // Basic sanity check that they point to the right handlers
      // In Convex, mutation objects have a handler property if they are created via mutation({..., handler})
      const getHandler = (m: unknown) => (m as { handler: unknown }).handler;

      // Flagging is wrapped by its rate limit (rateLimits tests).
      expect(getHandler(flagLot)).toEqual(expect.any(Function));
      expect(getHandler(dismissFlag)).toBe(dismissFlagHandler);
      expect(getHandler(closeLotEarly)).toBe(closeLotEarlyHandler);
    });
  });

  describe("flagLotHandler", () => {
    it("should flag lot", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({ _id: "l1", sellerId: "u2" });

      const result = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "misleading",
      });
      expect(result.success).toBe(true);
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "lotFlags",
        expect.objectContaining({ reason: "misleading" })
      );
    });

    it("should flag lot with null status when lot status is undefined", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "l1",
        sellerId: "u2",
        status: undefined,
      });

      const result = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "misleading",
      });
      expect(result.success).toBe(true);
    });

    it("should not auto-hide when flags below threshold", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "l1",
        sellerId: "u2",
        status: "approved",
      });
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi
          .fn()
          .mockResolvedValue([{ reporterId: "u3", status: "pending" }]),
      });

      const result = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "misleading",
      });
      expect(result.hideTriggered).toBe(false);
      expect(mockCtx.db.patch).not.toHaveBeenCalled();
    });

    it("should auto-hide when flags reach threshold", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "l1",
        sellerId: "u2",
        status: "approved",
      });
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([
          { reporterId: "u3", status: "pending" },
          { reporterId: "u4", status: "pending" },
        ]),
      });

      const result = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "misleading",
      });
      expect(result.hideTriggered).toBe(true);
    });

    it("should throw if flagging own lot", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({ _id: "l1", sellerId: userId });
      await expect(
        flagLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          reason: "misleading",
        })
      ).rejects.toThrow("You cannot flag your own lot");
    });

    it("should throw if already flagged", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({ _id: "l1", sellerId: "u2" });
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi
          .fn()
          .mockResolvedValue([{ reporterId: userId, status: "pending" }]),
      });
      await expect(
        flagLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          reason: "misleading",
        })
      ).rejects.toThrow("You have already flagged this lot");
    });

    it("should throw if details exceeds max length", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({ _id: "l1", sellerId: "u2" });
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
      });

      const longDetails = "a".repeat(1001);
      await expect(
        flagLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          reason: "misleading",
          details: longDetails,
        })
      ).rejects.toThrow(/Details is too long/);
    });

    it("should accept flag with valid details", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({ _id: "l1", sellerId: "u2" });
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([]),
      });

      const result = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "misleading",
        details: "This is a valid reason for flagging",
      });
      expect(result.success).toBe(true);
    });

    it("should auto-hide if threshold reached", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "l1",
        sellerId: "u2",
        status: "approved",
      });
      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([
          { reporterId: "u3", status: "pending" },
          { reporterId: "u4", status: "pending" },
        ]),
      });

      const result = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "misleading",
      });
      expect(result.hideTriggered).toBe(true);
      expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", "l1", {
        status: "pending_review",
        hiddenByFlags: true,
        hiddenByFlagsAt: expect.any(Number) as number,
      });
    });

    it("should only decrement/increment counters once when two flags cross threshold", async () => {
      const userId1 = "u1";
      const userId2 = "u5";
      vi.mocked(auth.getAuthenticatedUserId)
        .mockResolvedValueOnce(userId1)
        .mockResolvedValueOnce(userId2);

      mockCtx.db.get
        .mockResolvedValueOnce({
          _id: "l1",
          sellerId: "u_seller",
          status: "approved",
        })
        .mockResolvedValueOnce({
          _id: "l1",
          sellerId: "u_seller",
          status: "approved",
        });

      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi
          .fn()
          .mockResolvedValue([{ reporterId: "u3", status: "pending" }]),
      });

      const result1 = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "misleading",
      });
      expect(result1.hideTriggered).toBe(false);

      mockCtx.db.get.mockResolvedValueOnce({
        _id: "l1",
        sellerId: "u_seller",
        status: "pending_review",
        hiddenByFlags: true,
      });

      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([
          { reporterId: "u1", status: "pending" },
          { reporterId: "u3", status: "pending" },
        ]),
      });

      const result2 = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "inappropriate",
      });
      expect(result2.hideTriggered).toBe(false);

      expect(mockCtx.db.patch).not.toHaveBeenCalledWith(
        "lots",
        "l1",
        expect.objectContaining({ status: "pending_review" })
      );
    });
  });

  describe("dismissFlagHandler", () => {
    it("should dismiss flag", async () => {
      vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
      });
      vi.mocked(auth.resolveUserId).mockReturnValue("admin-id");
      mockCtx.db.get.mockResolvedValue({
        _id: "f1",
        status: "pending",
        lotId: "l1",
        reason: "other",
      });

      const result = await dismissFlagHandler(
        mockCtx as unknown as MutationCtx,
        { flagId: "f1" as Id<"lotFlags"> }
      );
      expect(result.success).toBe(true);
      expect(mockCtx.db.patch).toHaveBeenCalledWith("lotFlags", "f1", {
        status: "dismissed",
      });
    });

    it("should restore lot if flags below threshold", async () => {
      vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
      mockCtx.db.get
        .mockResolvedValueOnce({
          _id: "f1",
          status: "pending",
          lotId: "l1",
          reason: "other",
        }) // flag
        .mockResolvedValueOnce({
          _id: "l1",
          status: "pending_review",
          hiddenByFlags: true,
        }); // lot

      const result = await dismissFlagHandler(
        mockCtx as unknown as MutationCtx,
        { flagId: "f1" as Id<"lotFlags"> }
      );
      expect(result.auctionRestored).toBe(true);
      expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", "l1", {
        status: "approved",
        hiddenByFlags: false,
      });
    });

    it("should throw if not admin", async () => {
      vi.mocked(auth.getCallerRole).mockResolvedValue("user");
      await expect(
        dismissFlagHandler(mockCtx as unknown as MutationCtx, {
          flagId: "f1" as Id<"lotFlags">,
        })
      ).rejects.toThrow("Admin privileges required");
    });

    it("should not restore lot when remaining flags still above threshold", async () => {
      vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
      mockCtx.db.get
        .mockResolvedValueOnce({
          _id: "f1",
          status: "pending",
          lotId: "l1",
          reason: "other",
        })
        .mockResolvedValueOnce({
          _id: "l1",
          status: "pending_review",
          hiddenByFlags: true,
        });

      mockCtx.db.query.mockReturnValue({
        withIndex: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([
          { reporterId: "u2", status: "pending" },
          { reporterId: "u3", status: "pending" },
          { reporterId: "u4", status: "pending" },
        ]),
      });

      const result = await dismissFlagHandler(
        mockCtx as unknown as MutationCtx,
        { flagId: "f1" as Id<"lotFlags"> }
      );
      expect(result.auctionRestored).toBe(false);
    });

    it("should not restore lot when hiddenByFlags is false", async () => {
      vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
      mockCtx.db.get
        .mockResolvedValueOnce({
          _id: "f1",
          status: "pending",
          lotId: "l1",
          reason: "other",
        })
        .mockResolvedValueOnce({
          _id: "l1",
          status: "pending_review",
          hiddenByFlags: false,
        });

      const result = await dismissFlagHandler(
        mockCtx as unknown as MutationCtx,
        { flagId: "f1" as Id<"lotFlags"> }
      );
      expect(result.auctionRestored).toBe(false);
      expect(mockCtx.db.query).not.toHaveBeenCalled();
    });

    it("should not restore lot when status is not pending_review", async () => {
      vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
      mockCtx.db.get
        .mockResolvedValueOnce({
          _id: "f1",
          status: "pending",
          lotId: "l1",
          reason: "other",
        })
        .mockResolvedValueOnce({
          _id: "l1",
          status: "assigned",
          hiddenByFlags: true,
        });

      const result = await dismissFlagHandler(
        mockCtx as unknown as MutationCtx,
        { flagId: "f1" as Id<"lotFlags"> }
      );
      expect(result.auctionRestored).toBe(false);
    });
  });

  describe("closeLotEarlyHandler", () => {
    it("should close lot and determine winner", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({} as Doc<"profiles">);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        status: "assigned",
        reservePrice: 1000,
        title: "Test",
      });
      vi.mocked(findWinningBid).mockResolvedValue({
        _id: "bid1" as Id<"bids">,
        _creationTime: 100,
        lotId: "a1" as Id<"lots">,
        bidderId: "u2",
        amount: 1500,
        timestamp: 100,
        status: "valid",
      });
      vi.mocked(isReserveMet).mockReturnValue(true);

      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.success).toBe(true);
      expect(result.finalStatus).toBe("sold");
      expect(result.winnerId).toBe("u2");
      expect(result.winningAmount).toBe(1500);
      expect(calculateAndRecordFees).toHaveBeenCalledWith(
        mockCtx,
        expect.objectContaining({ _id: "a1" }),
        1500
      );
      expect(logAuctionSettlementActivity).toHaveBeenCalledWith(
        mockCtx,
        expect.objectContaining({ _id: "a1" }),
        "sold",
        "u2"
      );
    });

    it("should close as unsold if no bids", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({} as Doc<"profiles">);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        status: "assigned",
        reservePrice: 1000,
      });
      vi.mocked(findWinningBid).mockResolvedValue(undefined);

      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.finalStatus).toBe("unsold");
      expect(calculateAndRecordFees).not.toHaveBeenCalled();
      expect(logAuctionSettlementActivity).toHaveBeenCalledWith(
        mockCtx,
        expect.objectContaining({ _id: "a1" }),
        "unsold",
        undefined
      );
    });

    it("should handle same amount bids by timestamp via findWinningBid", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({} as Doc<"profiles">);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        status: "assigned",
        reservePrice: 1000,
      });
      vi.mocked(findWinningBid).mockResolvedValue({
        _id: "bid2" as Id<"bids">,
        _creationTime: 110,
        lotId: "a1" as Id<"lots">,
        bidderId: "u3",
        amount: 1500,
        timestamp: 110,
        status: "valid",
      });
      vi.mocked(isReserveMet).mockReturnValue(true);

      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.winnerId).toBe("u3");
    });

    it("should hold the lot under consideration when reserve not met", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({} as Doc<"profiles">);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        status: "assigned",
        reservePrice: 2000,
      });
      vi.mocked(findWinningBid).mockResolvedValue({
        _id: "bid1" as Id<"bids">,
        _creationTime: 100,
        lotId: "a1" as Id<"lots">,
        bidderId: "u2",
        amount: 1500,
        timestamp: 100,
        status: "valid",
      });
      vi.mocked(isReserveMet).mockReturnValue(false);

      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.finalStatus).toBe("under_consideration");
      expect(result.winnerId).toBe("u2");
      expect(result.winningAmount).toBe(1500);
      expect(enterConsideration).toHaveBeenCalledTimes(1);
      expect(calculateAndRecordFees).not.toHaveBeenCalled();
    });

    it("should filter out voided bids via findWinningBid", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({} as Doc<"profiles">);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        status: "assigned",
        reservePrice: 1000,
      });
      vi.mocked(findWinningBid).mockResolvedValue({
        _id: "bid2" as Id<"bids">,
        _creationTime: 110,
        lotId: "a1" as Id<"lots">,
        bidderId: "u3",
        amount: 1200,
        timestamp: 110,
        status: "valid",
      });
      vi.mocked(isReserveMet).mockReturnValue(true);

      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.finalStatus).toBe("sold");
      expect(result.winnerId).toBe("u3");
    });

    it("should return error if not authorized (via Error message)", async () => {
      vi.mocked(auth.tryRequireAdmin).mockResolvedValue({
        authorized: false,
        error: "Not authorized",
      });
      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe("Not authorized");
      expect(mockCtx.db.get).not.toHaveBeenCalled();
      expect(mockCtx.db.query).not.toHaveBeenCalled();
      expect(mockCtx.db.patch).not.toHaveBeenCalled();
    });

    it("should return error if closeLotEarlyHandler receives non-assigned lot", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({} as Doc<"profiles">);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        status: "sold",
        reservePrice: 1000,
        title: "Test",
      });

      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.success).toBe(false);
      expect(result.error).toBe("Lot has already been settled");
    });
  });
});
