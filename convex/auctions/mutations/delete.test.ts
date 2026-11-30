import { describe, it, expect, vi, beforeEach } from "vitest";

import * as auth from "../../lib/auth";
import {
  deleteUploadHandler,
  deleteDraftHandler,
  deleteConditionReportHandler,
} from "./delete";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

// Every lot file counts as this lot's own upload here; the ownership rules
// themselves are covered in uploads.test.ts and sell.integration.test.ts.
vi.mock("../../lib/uploads", async () => {
  const storage = await import("../../lib/storage");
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

vi.mock("../../lib/lotCounters", () => ({
  removeLotWatchData: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../lib/auth", () => {
  return {
    getAuthenticatedUserId: vi.fn(),
    requireAdmin: vi.fn(),
    requireAuth: vi.fn(),
    requireVerified: vi.fn(),
  };
});

vi.mock("../../admin_utils", () => ({
  updateCounter: vi.fn(),
  logAudit: vi.fn(),
}));

const createMockProfile = (userId: string, role: string) => ({
  userId,
  role,
  _id: "p1" as Id<"profiles">,
  _creationTime: Date.now(),
  isVerified: role === "verified" || role === "admin",
});

describe("Delete Mutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCtx = {
      db: {
        get: vi.fn(),
        insert: vi.fn().mockResolvedValue("id"),
        patch: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
        query: vi.fn(),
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
  });

  describe("deleteUploadHandler", () => {
    it("should delete storage item", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({} as Doc<"profiles">);
      await deleteUploadHandler(mockCtx as unknown as MutationCtx, {
        storageId: "s1" as Id<"_storage">,
      });
      expect(mockCtx.storage.delete).toHaveBeenCalledWith("s1");
    });

    it("should warn if deleting non-existent storage item", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({} as Doc<"profiles">);
      mockCtx.storage.getUrl.mockResolvedValue(null);
      const spy = vi.spyOn(console, "warn").mockImplementation(vi.fn());
      await deleteUploadHandler(mockCtx as unknown as MutationCtx, {
        storageId: "s1" as Id<"_storage">,
      });
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  describe("deleteDraftHandler", () => {
    it("should delete draft successfully", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        sellerId: userId,
        status: "draft",
        images: { front: "img1" },
      });

      const result = await deleteDraftHandler(
        mockCtx as unknown as MutationCtx,
        {
          lotId: "a1" as Id<"lots">,
        }
      );

      expect(result.success).toBe(true);
      expect(mockCtx.db.delete).toHaveBeenCalledWith("lots", "a1");
    });

    it("should throw if not draft", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        sellerId: userId,
        status: "approved",
      });

      await expect(
        deleteDraftHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1" as Id<"lots">,
        })
      ).rejects.toThrow("Only draft lots can be deleted");
    });

    it("should handle condition report deletion failure gracefully", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        sellerId: userId,
        status: "draft",
        conditionReportUrl: "ref1",
      });
      mockCtx.storage.delete.mockRejectedValue(new Error("Storage Error"));

      const spy = vi.spyOn(console, "warn").mockImplementation(vi.fn());

      const result = await deleteDraftHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );

      expect(result.success).toBe(true);
      expect(mockCtx.db.delete).toHaveBeenCalledWith("lots", "a1");
      expect(spy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to delete condition report"),
        expect.anything()
      );
      spy.mockRestore();
    });

    it("deletes the cold start video file with the draft", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        sellerId: "u1",
        status: "draft",
        coldStartVideo: "video1",
      });

      await deleteDraftHandler(mockCtx as unknown as MutationCtx, {
        lotId: "a1" as Id<"lots">,
      });

      expect(mockCtx.storage.delete).toHaveBeenCalledWith("video1");
    });

    it("should throw if auction not found", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      mockCtx.db.get.mockResolvedValue(null);
      await expect(
        deleteDraftHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1" as Id<"lots">,
        })
      ).rejects.toThrow("Lot not found");
    });
  });

  describe("deleteConditionReportHandler", () => {
    it("should delete condition report", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        sellerId: userId,
        status: "draft",
        conditionReportUrl: "s1",
      });

      const result = await deleteConditionReportHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.success).toBe(true);
      expect(mockCtx.storage.delete).toHaveBeenCalledWith("s1");
      expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", "a1", {
        conditionReportUrl: undefined,
      });
    });

    it("should throw if auction not found", async () => {
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");
      mockCtx.db.get.mockResolvedValue(null);
      await expect(
        deleteConditionReportHandler(mockCtx as unknown as MutationCtx, {
          lotId: "a1" as Id<"lots">,
        })
      ).rejects.toThrow("Lot not found");
    });

    it("should warn if delete fails", async () => {
      const userId = "u1";
      vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);
      mockCtx.db.get.mockResolvedValue({
        _id: "a1",
        sellerId: userId,
        status: "draft",
        conditionReportUrl: "s1",
      });
      mockCtx.storage.delete.mockRejectedValue(new Error("Storage Error"));
      const spy = vi.spyOn(console, "warn").mockImplementation(vi.fn());

      const result = await deleteConditionReportHandler(
        mockCtx as unknown as MutationCtx,
        { lotId: "a1" as Id<"lots"> }
      );
      expect(result.success).toBe(true);
      expect(spy).toHaveBeenCalled();
      expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", "a1", {
        conditionReportUrl: undefined,
      });
      spy.mockRestore();
    });
  });
});
