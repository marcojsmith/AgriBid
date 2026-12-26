import { describe, it, expect, vi, beforeEach } from "vitest";

import * as auth from "../../lib/auth";
import {
  submitLotForReviewHandler,
  approveLotHandler,
  rejectLotHandler,
  submitLotForReview,
  approveLot,
  rejectLot,
  withdrawLot,
} from "./lifecycle";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

vi.mock("../../_generated/server", () => ({
  mutation: vi.fn((config: unknown) => config),
  query: vi.fn((config: unknown) => config),
  internalMutation: vi.fn((config: unknown) => config),
  internalQuery: vi.fn((config: unknown) => config),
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
    UnauthorizedError,
  };
});

const { logActivity } = vi.hoisted(() => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
}));

const { getMinPhotosPerLot } = vi.hoisted(() => ({
  getMinPhotosPerLot: vi.fn().mockResolvedValue(1),
}));

vi.mock("../../admin/platformSettings", () => ({ getMinPhotosPerLot }));

vi.mock("../../userActivity", () => ({ logActivity }));

const { ensureSellerSlug } = vi.hoisted(() => ({
  ensureSellerSlug: vi.fn().mockResolvedValue("slug"),
}));

vi.mock("../../lib/sellerSlugs", () => ({ ensureSellerSlug }));

const { updateCounter } = vi.hoisted(() => ({
  updateCounter: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../admin_utils", () => ({ updateCounter, logAudit: vi.fn() }));

interface MockDb {
  get: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  query: ReturnType<typeof vi.fn>;
}

let mockCtx: { db: MockDb };

const validLot = {
  _id: "l1",
  sellerId: "u1",
  status: "draft",
  title: "Tractor",
  province: "gauteng",
  description: "A fine tractor",
  startingPrice: 100,
  reservePrice: 200,
  images: { front: "img1" },
};

describe("Lot lifecycle mutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCtx = {
      db: {
        get: vi.fn(),
        patch: vi.fn().mockResolvedValue(undefined),
        insert: vi.fn().mockResolvedValue("id"),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({ first: vi.fn().mockResolvedValue(null) })),
        })),
      },
    };
  });

  describe("Exports", () => {
    it("registers all mutations against their handlers", () => {
      const getHandler = (m: unknown) => (m as { handler: unknown }).handler;
      // Seller writes are wrapped by their rate limit (rateLimits tests).
      expect(getHandler(submitLotForReview)).toEqual(expect.any(Function));
      expect(getHandler(approveLot)).toBe(approveLotHandler);
      expect(getHandler(rejectLot)).toBe(rejectLotHandler);
      expect(getHandler(withdrawLot)).toEqual(expect.any(Function));
    });
  });

  // The full submit path (seller details, machine fields, angles, address)
  // is covered against convex-test in convex/sell.integration.test.ts.
  describe("submit for review", () => {
    it("throws when the lot is missing", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      mockCtx.db.get.mockResolvedValue(null);

      await expect(
        submitLotForReviewHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
        })
      ).rejects.toThrow("Lot not found");
    });

    it("rejects a lot the caller does not own", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u2");
      mockCtx.db.get.mockResolvedValue(validLot);

      await expect(
        submitLotForReviewHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
        })
      ).rejects.toThrow("You can only modify your own lots");
    });

    it("rejects a lot that is not a draft", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      mockCtx.db.get.mockResolvedValue({
        ...validLot,
        status: "approved",
      });

      await expect(
        submitLotForReviewHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
        })
      ).rejects.toThrow(
        "Only draft or not-approved lots can be sent for approval"
      );
    });
  });

  describe("approveLotHandler", () => {
    it("approves a pending_review lot", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        userId: "admin",
        _id: "admin",
      });
      mockCtx.db.get.mockResolvedValue({
        ...validLot,
        status: "pending_review",
      });

      const result = await approveLotHandler(
        mockCtx as unknown as MutationCtx,
        {
          lotId: "l1" as Id<"lots">,
          submittedAt: null,
        }
      );

      expect(result.success).toBe(true);
      expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", "l1", {
        status: "approved",
        reviewedBy: "admin",
        reviewedAt: expect.any(Number) as unknown,
        reviewDecision: "approved",
        hiddenByFlags: false,
      });
      expect(updateCounter).toHaveBeenCalledWith(
        mockCtx,
        "lots",
        "pending",
        -1
      );
      expect(updateCounter).toHaveBeenCalledWith(mockCtx, "lots", "active", 1);
    });

    it("throws when the lot is missing", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        userId: "admin",
        _id: "admin",
      });
      mockCtx.db.get.mockResolvedValue(null);

      await expect(
        approveLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          submittedAt: null,
        })
      ).rejects.toThrow("Lot not found");
    });

    it("rejects approving a lot not in pending_review", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        userId: "admin",
        _id: "admin",
      });
      mockCtx.db.get.mockResolvedValue({
        ...validLot,
        status: "approved",
      });

      await expect(
        approveLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          submittedAt: null,
        })
      ).rejects.toThrow("Only lots in pending_review can be approved");
    });

    it("propagates a non-admin rejection", async () => {
      vi.mocked(auth.requireAdmin).mockRejectedValue(
        new Error("Not authorized: Admin privileges required")
      );

      await expect(
        approveLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          submittedAt: null,
        })
      ).rejects.toThrow("Admin privileges required");
    });
  });

  describe("rejectLotHandler", () => {
    it("rejects a pending_review lot", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        userId: "admin",
        _id: "admin",
      });
      mockCtx.db.get.mockResolvedValue({
        ...validLot,
        status: "pending_review",
      });

      const result = await rejectLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        submittedAt: null,
        reason: "Retake the photo.",
      });

      expect(result.success).toBe(true);
      expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", "l1", {
        status: "rejected",
        reviewedBy: "admin",
        reviewedAt: expect.any(Number) as unknown,
        reviewDecision: "returned",
        flaggedPhotoAngles: [],
        hiddenByFlags: false,
        rejectionReason: "Retake the photo.",
        rejectedAt: expect.any(Number) as unknown,
      });
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "notifications",
        expect.objectContaining({
          recipientId: "u1",
          title: "Not approved",
        }) as unknown
      );
      expect(updateCounter).toHaveBeenCalledWith(
        mockCtx,
        "lots",
        "pending",
        -1
      );
    });

    it("rejects rejecting a lot not in pending_review", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        userId: "admin",
        _id: "admin",
      });
      mockCtx.db.get.mockResolvedValue({
        ...validLot,
        status: "draft",
      });

      await expect(
        rejectLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          submittedAt: null,
          reason: "Retake the photo.",
        })
      ).rejects.toThrow("Only lots in pending_review can be rejected");
    });

    it("throws when the lot is missing", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        userId: "admin",
        _id: "admin",
      });
      mockCtx.db.get.mockResolvedValue(null);

      await expect(
        rejectLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          submittedAt: null,
          reason: "Retake the photo.",
        })
      ).rejects.toThrow("Lot not found");
    });
  });
});
