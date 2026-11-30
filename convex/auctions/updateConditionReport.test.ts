import { describe, it, expect, vi, beforeEach } from "vitest";

import { updateConditionReportHandler } from "./mutations/update";
import * as auth from "../lib/auth";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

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

describe("updateConditionReportHandler", () => {
  const mockCtx = {
    db: {
      get: vi.fn(),
      patch: vi.fn(),
    },
    storage: {
      delete: vi.fn(),
    },
  };

  const mockAuction = {
    _id: "auction_123" as Id<"lots">,
    sellerId: "user_123",
    status: "draft",
    conditionReportUrl: "old_storage_id" as Id<"_storage">,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(auth, "getAuthenticatedUserId").mockResolvedValue("user_123");
  });

  it("should successfully update condition report and delete old one", async () => {
    mockCtx.db.get.mockResolvedValue(mockAuction);
    mockCtx.storage.delete.mockResolvedValue(undefined);
    mockCtx.db.patch.mockResolvedValue(undefined);

    const args = {
      lotId: "auction_123" as Id<"lots">,
      storageId: "new_storage_id" as Id<"_storage">,
    };

    const result = await updateConditionReportHandler(
      mockCtx as unknown as MutationCtx,
      args
    );

    expect(result).toEqual({ success: true });
    expect(mockCtx.db.get).toHaveBeenCalledWith("lots", "auction_123");
    expect(mockCtx.storage.delete).toHaveBeenCalledWith("old_storage_id");
    expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", "auction_123", {
      conditionReportUrl: "new_storage_id",
    });
  });

  it("should handle cases where there is no old condition report", async () => {
    const auctionNoReport = { ...mockAuction, conditionReportUrl: undefined };
    mockCtx.db.get.mockResolvedValue(auctionNoReport);
    mockCtx.db.patch.mockResolvedValue(undefined);

    const args = {
      lotId: "auction_123" as Id<"lots">,
      storageId: "new_storage_id" as Id<"_storage">,
    };

    await updateConditionReportHandler(mockCtx as unknown as MutationCtx, args);

    expect(mockCtx.storage.delete).not.toHaveBeenCalled();
    expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", "auction_123", {
      conditionReportUrl: "new_storage_id",
    });
  });

  it("should throw 'Lot not found' when db.get returns null", async () => {
    mockCtx.db.get.mockResolvedValue(null);

    const args = {
      lotId: "auction_123" as Id<"lots">,
      storageId: "new_storage_id" as Id<"_storage">,
    };

    await expect(
      updateConditionReportHandler(mockCtx as unknown as MutationCtx, args)
    ).rejects.toThrow("Lot not found");
  });

  it("should throw if user does not own the auction", async () => {
    const auctionOtherOwner = { ...mockAuction, sellerId: "other_user" };
    mockCtx.db.get.mockResolvedValue(auctionOtherOwner);

    const args = {
      lotId: "auction_123" as Id<"lots">,
      storageId: "new_storage_id" as Id<"_storage">,
    };

    await expect(
      updateConditionReportHandler(mockCtx as unknown as MutationCtx, args)
    ).rejects.toThrow("You can only modify your own lots");
  });
});
