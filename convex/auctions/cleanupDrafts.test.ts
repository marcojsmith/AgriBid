import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { cleanupDraftsHandler } from "./internal";
import type { MutationCtx } from "../_generated/server";
import * as auth from "../lib/auth";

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

vi.mock("../lib/auth", () => ({
  getAuthUser: vi.fn(),
}));

describe("cleanupDrafts mutation", () => {
  let mockCtx: {
    db: {
      query: ReturnType<typeof vi.fn>;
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
    // Prewired for getAuthUser/audit logging lookups
    runQuery: ReturnType<typeof vi.fn>;
  };

  const makeQueryChainMock = (results: Record<string, unknown>[] = []) => ({
    withIndex: vi.fn().mockReturnThis(),
    filter: vi.fn().mockReturnThis(),
    collect: vi.fn().mockResolvedValue(results),
    take: vi.fn().mockResolvedValue(results),
    unique: vi.fn().mockResolvedValue(results[0] || null),
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T00:00:00Z")); // Set specific time

    vi.resetAllMocks();
    mockCtx = {
      db: {
        delete: vi.fn(),
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn().mockReturnValue(makeQueryChainMock()),
      },
      storage: {
        delete: vi.fn(),
      },
      auth: {
        getUserIdentity: vi.fn().mockResolvedValue(null),
      },
      runQuery: vi.fn(),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should delete old drafts and their associated storage items", async () => {
    const mockDraft = {
      _id: "draft_123",
      status: "draft",
      _creationTime: Date.now() - 31 * 24 * 60 * 60 * 1000,
      conditionReportUrl: "storage_pdf",
      images: {
        front: "storage_front",
        additional: ["storage_extra1"],
      },
    };

    mockCtx.db.query = vi.fn().mockImplementation((table) => {
      if (table === "lots") {
        return makeQueryChainMock([mockDraft]);
      }
      return makeQueryChainMock();
    });

    await cleanupDraftsHandler(mockCtx as unknown as MutationCtx);

    expect(mockCtx.storage.delete).toHaveBeenCalledWith("storage_pdf");
    expect(mockCtx.storage.delete).toHaveBeenCalledWith("storage_front");
    expect(mockCtx.storage.delete).toHaveBeenCalledWith("storage_extra1");

    expect(mockCtx.db.delete).toHaveBeenCalledWith("lots", "draft_123");
    expect(mockCtx.db.insert).toHaveBeenCalledWith(
      "auditLogs",
      expect.objectContaining({
        action: "CLEANUP_DRAFT_LOTS",
        adminId: "SYSTEM",
      })
    );
  });

  it("should record SYSTEM actor in audit logs when system is true and no user is authenticated", async () => {
    const mockDraft = {
      _id: "draft_123",
      status: "draft",
      _creationTime: Date.now() - 31 * 24 * 60 * 60 * 1000,
      images: { front: "storage_front" },
    };

    vi.mocked(auth.getAuthUser).mockResolvedValue(null);

    mockCtx.db.query = vi.fn().mockImplementation((table) => {
      if (table === "lots") return makeQueryChainMock([mockDraft]);
      return makeQueryChainMock();
    });

    await cleanupDraftsHandler(mockCtx as unknown as MutationCtx, {
      system: true,
    });

    expect(mockCtx.db.insert).toHaveBeenCalledWith(
      "auditLogs",
      expect.objectContaining({
        adminId: "SYSTEM",
        action: "CLEANUP_DRAFT_LOTS",
      })
    );
  });

  it("should record authenticated actor in audit logs when system is false", async () => {
    const mockDraft = {
      _id: "draft_123",
      status: "draft",
      _creationTime: Date.now() - 31 * 24 * 60 * 60 * 1000,
      images: { front: "storage_front" },
    };

    const mockUser = {
      userId: "admin_user_id",
      email: "admin@example.com",
      _id: "admin_user_id",
      name: "Admin User",
      image: null,
    };

    vi.mocked(auth.getAuthUser).mockResolvedValue(mockUser);

    mockCtx.db.query = vi.fn().mockImplementation((table) => {
      if (table === "lots") return makeQueryChainMock([mockDraft]);
      return makeQueryChainMock();
    });

    await cleanupDraftsHandler(mockCtx as unknown as MutationCtx, {
      system: false,
    });

    expect(mockCtx.db.insert).toHaveBeenCalledWith(
      "auditLogs",
      expect.objectContaining({
        adminId: "admin_user_id",
        action: "CLEANUP_DRAFT_LOTS",
      })
    );
  });

  it("should do nothing if no old drafts exist", async () => {
    mockCtx.db.query = vi.fn().mockImplementation((table) => {
      if (table === "lots") {
        return makeQueryChainMock([]);
      }
      return makeQueryChainMock();
    });

    await cleanupDraftsHandler(mockCtx as unknown as MutationCtx);

    expect(mockCtx.storage.delete).not.toHaveBeenCalled();
    expect(mockCtx.db.delete).not.toHaveBeenCalled();
  });
});
