import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { ConvexError } from "convex/values";

import { createLotHandler, saveDraftHandler } from "./mutations/create";
import { updateLotHandler, bulkUpdateLotsHandler } from "./mutations/update";
import { deleteDraftHandler, deleteUploadHandler } from "./mutations/delete";
import {
  flagLotHandler,
  dismissFlagHandler,
  closeLotEarlyHandler,
} from "./mutations/publish";
import * as auth from "../lib/auth";
import * as internal from "./internal";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { logAudit } from "../admin_utils";

vi.mock("../browseProjection", () => ({ reconcileBrowseProjection: vi.fn() }));
// Every lot file counts as this lot's own upload here; the ownership rules
// themselves are covered in uploads.test.ts and sell.integration.test.ts.
// Covered against a real database in `photoSizes.integration.test.ts`.
vi.mock("../lib/photoSizes", () => ({ syncLotPhotoSizes: vi.fn() }));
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

// Mocking necessary modules
vi.mock("../admin/platformSettings", () => ({
  getMinPhotosPerLot: vi.fn().mockResolvedValue(1),
}));

vi.mock("../lib/lotCounters", () => ({
  removeLotWatchData: vi.fn().mockResolvedValue(undefined),
  syncAuctionLotCount: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../_generated/server", () => ({
  query: vi.fn((q: unknown) => q),
  mutation: vi.fn((m: unknown) => m),
  internalQuery: vi.fn((q: unknown) => q),
  internalMutation: vi.fn((m: unknown) => m),
}));

vi.mock("../lib/auth", () => ({
  getAuthenticatedUserId: vi.fn(),
  getCallerRole: vi.fn(),
  getAuthUser: vi.fn(),
  resolveUserId: vi.fn(),
  requireAuth: vi.fn(),
  requireAdmin: vi.fn(),
  tryRequireAdmin: vi.fn(),
  requireProfile: vi.fn(),
  UnauthorizedError: class extends Error {
    name = "UnauthorizedError";
  },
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
  normalizeImages: vi.fn((i: unknown) => i),
  deleteAuctionImages: vi.fn(),
  safeDelete: vi.fn(async (ctx: MockCtx, storageId: string, label: string) => {
    try {
      await ctx.storage.delete(storageId);
    } catch (e) {
      console.warn(`Failed to delete ${label}: ${storageId}`, e);
    }
  }),
}));

vi.mock("../lib/lotPayments", () => ({
  createLotPayment: vi.fn(),
}));

vi.mock("./internal", () => {
  const findWinningBid = vi.fn<typeof internal.findWinningBid>();
  return {
    findWinningBid,
    isReserveMet: vi.fn(),
    calculateAndRecordFees: vi.fn(),
    logAuctionSettlementActivity: vi.fn(),
    notifySale: vi.fn(),
    rankForSettlement: async (ctx: MutationCtx, lot: { _id: Id<"lots"> }) => ({
      scope: {},
      winningBid: await findWinningBid(ctx, lot._id, undefined),
    }),
    scheduleLotOutcome: vi.fn(),
  };
});

interface MockCtx {
  db: {
    get: Mock;
    insert: Mock;
    patch: Mock;
    delete: Mock;
    query: Mock;
    normalizeId: Mock;
    system: { normalizeId: Mock; get: Mock };
  };
  storage: {
    generateUploadUrl: Mock;
    getUrl: Mock;
    delete: Mock;
  };
  auth: {
    getUserIdentity: Mock;
  };
  scheduler: {
    runAfter: Mock;
  };
}

describe("Mutations Branch Coverage Expansion", () => {
  let mockCtx: MockCtx;

  beforeEach(() => {
    vi.resetAllMocks();
    mockCtx = {
      db: {
        get: vi.fn(),
        insert: vi.fn(),
        patch: vi.fn(),
        delete: vi.fn(),
        query: vi.fn(() => ({
          withIndex: vi.fn().mockReturnThis(),
          collect: vi.fn().mockResolvedValue([]),
          first: vi.fn().mockResolvedValue(null),
          take: vi.fn().mockResolvedValue([]),
        })),
        normalizeId: vi.fn(
          (_table: string, id: unknown) => id as string | null
        ),
        // Every photo ref is an uploaded image.
        system: {
          normalizeId: vi.fn((_table: string, id: string) => id),
          get: vi.fn().mockResolvedValue({ contentType: "image/jpeg" }),
        },
      },
      storage: {
        generateUploadUrl: vi.fn(),
        getUrl: vi.fn(),
        delete: vi.fn(),
      },
      auth: {
        getUserIdentity: vi.fn(),
      },
      scheduler: {
        runAfter: vi.fn(),
      },
    };
    vi.mocked(auth.tryRequireAdmin).mockResolvedValue({
      authorized: true,
      user: { userId: "u1", _id: "u1" },
    });
  });

  describe("deleteUploadHandler", () => {
    it("should handle non-existent storage item gracefully", async () => {
      vi.mocked(mockCtx.storage.getUrl).mockResolvedValue(null);
      const result = await deleteUploadHandler(
        mockCtx as unknown as MutationCtx,
        { storageId: "s1" as Id<"_storage"> }
      );
      expect(result).toBeNull();
      expect(mockCtx.storage.delete).not.toHaveBeenCalled();
    });
  });

  describe("createLotHandler branches", () => {
    it("should throw for invalid duration (<= 0)", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      await expect(
        createLotHandler(
          mockCtx as unknown as MutationCtx,
          { durationDays: 0 } as unknown as Parameters<
            typeof createLotHandler
          >[1]
        )
      ).rejects.toThrow(ConvexError);
    });

    it("should throw for invalid duration (> 365)", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      await expect(
        createLotHandler(
          mockCtx as unknown as MutationCtx,
          { durationDays: 366 } as unknown as Parameters<
            typeof createLotHandler
          >[1]
        )
      ).rejects.toThrow(ConvexError);
    });

    it("should throw if additional images exceed limit", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      await expect(
        createLotHandler(
          mockCtx as unknown as MutationCtx,
          {
            durationDays: 7,
            images: { additional: ["1", "2", "3", "4", "5", "6", "7"] },
          } as unknown as Parameters<typeof createLotHandler>[1]
        )
      ).rejects.toThrow("Additional images limit exceeded (max 6)");
    });

    it("should throw if category is not found", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      vi.mocked(mockCtx.db.get).mockResolvedValue(null);
      await expect(
        createLotHandler(
          mockCtx as unknown as MutationCtx,
          {
            durationDays: 7,
            categoryId: "c1" as Id<"equipmentCategories">,
            images: {},
          } as unknown as Parameters<typeof createLotHandler>[1]
        )
      ).rejects.toThrow("Invalid categoryId: Category not found");
    });

    it("should use different minIncrement for high starting price", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      vi.mocked(mockCtx.db.get).mockResolvedValue({ _id: "c1" });
      await createLotHandler(
        mockCtx as unknown as MutationCtx,
        {
          title: "Big tractor",
          make: "Make",
          model: "Model",
          categoryId: "c1" as Id<"equipmentCategories">,
          startingPrice: 15000,
          images: {},
          isDraft: true,
        } as unknown as Parameters<typeof createLotHandler>[1]
      );
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "lots",
        expect.objectContaining({
          minIncrement: 500,
        })
      );
    });
  });

  describe("saveDraftHandler branches", () => {
    it("should truncate additional images to 6 instead of throwing", async () => {
      vi.mocked(auth.requireProfile).mockResolvedValue({
        userId: "u1",
      } as unknown as Awaited<ReturnType<typeof auth.requireProfile>>);
      vi.mocked(mockCtx.db.get).mockResolvedValue({ _id: "c1" });

      await saveDraftHandler(mockCtx as unknown as MutationCtx, {
        title: "Test Draft",
        durationDays: 7,
        images: { additional: ["1", "2", "3", "4", "5", "6", "7"] },
        startingPrice: 1000,
      });

      const insertCall = vi.mocked(mockCtx.db.insert).mock
        .calls[0][1] as unknown as { images: { additional: string[] } };
      expect(insertCall.images.additional).toHaveLength(6);
    });

    it("should throw if lotId is invalid (normalizeId returns null)", async () => {
      vi.mocked(auth.requireProfile).mockResolvedValue({
        userId: "u1",
      } as unknown as Awaited<ReturnType<typeof auth.requireProfile>>);
      vi.mocked(mockCtx.db.normalizeId).mockReturnValue(null);

      await expect(
        saveDraftHandler(mockCtx as unknown as MutationCtx, {
          lotId: "bad",
          durationDays: 7,
          images: {},
        })
      ).rejects.toThrow("Invalid lotId provided");
    });

    it("should throw if existing auction is not found", async () => {
      vi.mocked(auth.requireProfile).mockResolvedValue({
        userId: "u1",
      } as unknown as Awaited<ReturnType<typeof auth.requireProfile>>);
      vi.mocked(mockCtx.db.get).mockResolvedValue(null);

      await expect(
        saveDraftHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1",
          durationDays: 7,
          images: {},
        })
      ).rejects.toThrow("Lot not found");
    });

    it("should validate before publish if status is pending_review", async () => {
      vi.mocked(auth.requireProfile).mockResolvedValue({
        userId: "u1",
      } as unknown as Awaited<ReturnType<typeof auth.requireProfile>>);
      vi.mocked(mockCtx.db.get).mockResolvedValue({
        _id: "a1",
        sellerId: "u1",
        status: "pending_review",
        images: {},
      });

      // Should throw because title/description are missing in restArgs
      await expect(
        saveDraftHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1",
          durationDays: 7,
          title: "",
          images: {},
        })
      ).rejects.toThrow();
    });
  });

  describe("updateLotHandler branches", () => {
    it("should throw if lot not found", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      vi.mocked(mockCtx.db.get).mockResolvedValue(null);
      await expect(
        updateLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1" as Id<"lots">,
          updates: {},
        })
      ).rejects.toThrow("Lot not found");
    });

    it("should handle legacy array images when merging", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      vi.mocked(mockCtx.db.get).mockResolvedValue({
        _id: "a1",
        sellerId: "u1",
        status: "draft",
        images: ["img1", "img2"], // Legacy format
      });

      await updateLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "a1" as Id<"lots">,
        updates: { images: { cabin: "img3" } },
      });

      const expectedImages = expect.objectContaining({
        front: "img1",
        additional: ["img2"],
        cabin: "img3",
      }) as Record<string, unknown>;

      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "lots",
        "a1",
        expect.objectContaining({
          images: expectedImages,
        }) as Record<string, unknown>
      );
    });
  });

  describe("deleteDraftHandler branches", () => {
    it("should handle storage deletion failure for condition report gracefully", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      vi.mocked(mockCtx.db.get).mockResolvedValue({
        _id: "a1",
        sellerId: "u1",
        status: "draft",
        conditionReportUrl: "s1",
      });
      vi.mocked(mockCtx.storage.delete).mockRejectedValue(
        new Error("Delete failed")
      );
      const spy = vi.spyOn(console, "warn").mockImplementation(vi.fn());

      await deleteDraftHandler(mockCtx as unknown as MutationCtx, {
        lotId: "a1" as Id<"lots">,
      });
      expect(spy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to delete condition report"),
        expect.any(Error)
      );
      expect(mockCtx.db.delete).toHaveBeenCalledWith("lots", "a1");
      spy.mockRestore();
    });
  });

  describe("flagLotHandler branches", () => {
    it("should throw if flagging own lot", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      vi.mocked(mockCtx.db.get).mockResolvedValue({ sellerId: "u1" });
      await expect(
        flagLotHandler(mockCtx as unknown as MutationCtx, {
          lotId: "l1" as Id<"lots">,
          reason: "other",
        })
      ).rejects.toThrow("You cannot flag your own lot");
    });

    it("should not hide if status is not approved even if threshold met", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u3");
      vi.mocked(mockCtx.db.get).mockResolvedValue({
        _id: "l1",
        sellerId: "u1",
        status: "pending_review", // Not approved
      });

      const mockQuery = {
        withIndex: vi.fn().mockReturnThis(),
        collect: vi.fn().mockResolvedValue([
          { reporterId: "u1", status: "pending" },
          { reporterId: "u2", status: "pending" },
        ]),
      };
      vi.mocked(mockCtx.db.query).mockReturnValue(mockQuery);

      const result = await flagLotHandler(mockCtx as unknown as MutationCtx, {
        lotId: "l1" as Id<"lots">,
        reason: "other",
      });
      expect(result.hideTriggered).toBe(false);
      expect(mockCtx.db.patch).not.toHaveBeenCalled();
    });
  });

  describe("dismissFlagHandler branches", () => {
    it("should handle missing authUser for adminId", async () => {
      vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
      vi.mocked(mockCtx.db.get).mockImplementation(((
        _table: string,
        id: string
      ) => {
        if (id === "f1")
          return Promise.resolve({
            _id: "f1",
            status: "pending",
            lotId: "l1",
          });
        return Promise.resolve(null);
      }) as unknown as typeof mockCtx.db.get);
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);

      await dismissFlagHandler(mockCtx as unknown as MutationCtx, {
        flagId: "f1" as Id<"lotFlags">,
      });
      const expectedDetails = expect.objectContaining({
        details: expect.stringContaining('"adminId":"unknown"') as string,
      }) as Record<string, unknown>;

      expect(logAudit).toHaveBeenCalledWith(expect.anything(), expectedDetails);
    });
  });

  describe("closeLotEarlyHandler branches", () => {
    it("should handle UnauthorizedError variant", async () => {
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
    });

    it("should handle tie-break bid (earlier wins)", async () => {
      vi.mocked(auth.tryRequireAdmin).mockResolvedValue({
        authorized: true,
        user: { _id: "admin1" },
      });
      vi.mocked(mockCtx.db.get).mockResolvedValue({
        _id: "a1",
        status: "assigned",
        sellerId: "seller1",
        currentPrice: 1000,
        reservePrice: 500,
      });
      vi.mocked(internal.findWinningBid).mockResolvedValue({
        _id: "b1" as Id<"bids">,
        lotId: "a1" as Id<"lots">,
        amount: 1000,
        timestamp: 100,
        bidderId: "u1",
        status: "valid",
        _creationTime: 100,
      });
      vi.mocked(internal.isReserveMet).mockReturnValue(true);

      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.winnerId).toBe("u1");
      expect(internal.findWinningBid).toHaveBeenCalledWith(
        mockCtx as unknown as MutationCtx,
        "a1",
        undefined
      );
    });

    it("should handle no bids case", async () => {
      vi.mocked(auth.tryRequireAdmin).mockResolvedValue({
        authorized: true,
        user: { _id: "admin1" },
      });
      vi.mocked(mockCtx.db.get).mockResolvedValue({
        _id: "a1",
        status: "assigned",
        reservePrice: 500,
      });
      vi.mocked(internal.findWinningBid).mockResolvedValue(undefined);

      const result = await closeLotEarlyHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.finalStatus).toBe("unsold");
    });
  });

  describe("bulk update lots handler branches", () => {
    it("should skip missing lots", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        _id: "admin1",
      });
      vi.mocked(mockCtx.db.get).mockResolvedValue(null);

      const result = await bulkUpdateLotsHandler(
        mockCtx as unknown as MutationCtx,
        {
          lotIds: ["a1" as Id<"lots">],
          updates: { status: "approved" },
        }
      );
      expect(result.skipped).toContain("a1");
      expect(result.updated).toHaveLength(0);
    });

    it("should update a found lot even with an empty title (no title validation on this mutation)", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        _id: "admin1",
      });
      vi.mocked(mockCtx.db.get).mockResolvedValue({
        _id: "a1",
        status: "pending_review",
        title: "",
      });

      const result = await bulkUpdateLotsHandler(
        mockCtx as unknown as MutationCtx,
        {
          lotIds: ["a1" as Id<"lots">],
          updates: { status: "approved" },
        }
      );
      expect(result.updated).toContain("a1");
      expect(result.skipped).toHaveLength(0);
    });
  });
});
