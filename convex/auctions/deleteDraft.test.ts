import { describe, it, expect, vi, beforeEach } from "vitest";

import { deleteDraftHandler } from "./mutations/delete";
import * as auth from "../lib/auth";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

vi.mock("../browseProjection", () => ({ reconcileBrowseProjection: vi.fn() }));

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

interface MockCtxType {
  db: {
    get: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    replace: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
    system: unknown;
    normalizeId: ReturnType<typeof vi.fn>;
  };
  storage: {
    delete: ReturnType<typeof vi.fn>;
    getUrl: ReturnType<typeof vi.fn>;
    generateUploadUrl: ReturnType<typeof vi.fn>;
  };
  auth: unknown;
  scheduler: unknown;
  runMutation: unknown;
  runQuery: unknown;
  runAction: unknown;
}

vi.mock("../lib/lotCounters", () => ({
  removeLotWatchData: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../lib/auth", () => ({
  getAuthenticatedUserId: vi.fn(),
  getAuthUser: vi.fn().mockResolvedValue({ id: "user123" }),
  resolveUserId: vi.fn((user: { id: string }) => user.id),
}));

describe("deleteDraft mutation", () => {
  let mockCtx: MockCtxType;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  const setupMockCtx = (auction: Record<string, unknown> | null) => {
    return {
      db: {
        get: vi.fn().mockResolvedValue(auction),
        delete: vi.fn(),
        patch: vi.fn(),
        insert: vi.fn(),
        replace: vi.fn(),
        query: vi.fn(() => ({
          withIndex: vi.fn().mockReturnThis(),
          filter: vi.fn().mockReturnThis(),
          collect: vi.fn().mockResolvedValue([]),
          first: vi
            .fn()
            .mockResolvedValue({ _id: "counter_id", total: 1, draft: 1 }),
          unique: vi
            .fn()
            .mockResolvedValue({ _id: "counter_id", total: 1, draft: 1 }),
        })),
        system: {},
        normalizeId: vi.fn((_table: string, id: string) => id),
      },
      storage: {
        delete: vi.fn(),
        getUrl: vi.fn(),
        generateUploadUrl: vi.fn(),
      },
      auth: {},
      scheduler: {},
      runMutation: {},
      runQuery: {},
      runAction: {},
    } as unknown as MockCtxType;
  };

  it("should delete a draft auction successfully", async () => {
    const userId = "user123";
    const lotId = "auction123" as unknown as Id<"lots">;
    const mockAuction = {
      _id: lotId,
      sellerId: userId,
      status: "draft",
      title: "Draft Tractor",
      images: { front: "img1", additional: ["img2"] },
      conditionReportUrl: "report1",
    };

    mockCtx = setupMockCtx(mockAuction);
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue(userId);

    const result = await deleteDraftHandler(mockCtx as unknown as MutationCtx, {
      lotId,
    });

    expect(result.success).toBe(true);
    expect(mockCtx.db.delete).toHaveBeenCalledWith("lots", lotId);

    // Check that counters were updated
    expect(mockCtx.db.patch).toHaveBeenCalledWith(
      "counters",
      "counter_id",
      expect.objectContaining({
        draft: 0,
      })
    );
    expect(mockCtx.db.patch).toHaveBeenCalledWith(
      "counters",
      "counter_id",
      expect.objectContaining({
        total: 0,
      })
    );
    // Should delete images
    expect(mockCtx.storage.delete).toHaveBeenCalledWith("img1");
    expect(mockCtx.storage.delete).toHaveBeenCalledWith("img2");
    expect(mockCtx.storage.delete).toHaveBeenCalledWith("report1");
  });

  it("should fail if auction not found", async () => {
    mockCtx = setupMockCtx(null);
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user123");

    await expect(
      deleteDraftHandler(mockCtx as unknown as MutationCtx, {
        lotId: "nonexistent" as unknown as Id<"lots">,
      })
    ).rejects.toThrow("Lot not found");
  });

  it("should fail if not in draft status", async () => {
    const mockAuction = {
      _id: "a1",
      sellerId: "u1",
      status: "active",
    };

    mockCtx = setupMockCtx(mockAuction);
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("u1");

    await expect(
      deleteDraftHandler(mockCtx as unknown as MutationCtx, {
        lotId: "a1" as unknown as Id<"lots">,
      })
    ).rejects.toThrow("Only draft lots can be deleted");
  });
});
