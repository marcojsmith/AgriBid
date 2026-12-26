import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { ConvexError } from "convex/values";

import { dismissFlagHandler } from "./mutations/publish";
import * as auth from "../lib/auth";
import * as adminUtils from "../admin_utils";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

vi.mock("../browseProjection", () => ({ reconcileBrowseProjection: vi.fn() }));

vi.mock("../lib/auth", () => ({
  getCallerRole: vi.fn(),
  getAuthUser: vi.fn(),
  resolveUserId: vi.fn(),
}));

vi.mock("../admin_utils", () => ({
  updateCounter: vi.fn(),
  logAudit: vi.fn(),
}));

describe("dismissFlag mutation", () => {
  let mockCtx: MutationCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  const setupMockCtx = (mockQuery: unknown = {}) => {
    const mockDb = {
      get: vi.fn(),
      patch: vi.fn(),
      insert: vi.fn(),
      query: vi.fn(() => mockQuery as ReturnType<MutationCtx["db"]["query"]>),
    };
    return {
      db: mockDb as unknown as MutationCtx["db"],
    } as unknown as MutationCtx;
  };

  it("should allow an admin to dismiss a flag and restore the lot", async () => {
    const flagId = "flag123" as Id<"lotFlags">;
    const lotId = "lot123" as Id<"lots">;

    const flagDoc = {
      _id: flagId,
      _creationTime: Date.now(),
      lotId,
      status: "pending",
      reason: "other",
    };

    const lotDoc = {
      _id: lotId,
      _creationTime: Date.now(),
      status: "pending_review",
      hiddenByFlags: true,
    };

    const mockQuery = {
      withIndex: vi.fn().mockReturnThis(),
      collect: vi.fn().mockResolvedValue([]), // Remaining flags < threshold
    };

    mockCtx = setupMockCtx(mockQuery);
    (vi.mocked(mockCtx.db.get) as Mock).mockImplementation(
      (_table: string, id: unknown) => {
        if (id === flagId)
          return Promise.resolve(
            flagDoc as unknown as Awaited<ReturnType<typeof mockCtx.db.get>>
          );
        if (id === lotId)
          return Promise.resolve(
            lotDoc as unknown as Awaited<ReturnType<typeof mockCtx.db.get>>
          );
        return Promise.resolve(null);
      }
    );

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
    vi.mocked(auth.getAuthUser).mockResolvedValue({
      userId: "admin123",
      _id: "admin123",
    });
    vi.mocked(auth.resolveUserId).mockReturnValue("admin123");

    const result = await dismissFlagHandler(mockCtx, {
      flagId,
      dismissalReason: "Not valid",
    });

    expect(result.success).toBe(true);
    expect(result.auctionRestored).toBe(true);
    expect(mockCtx.db.patch).toHaveBeenCalledWith("lotFlags", flagId, {
      status: "dismissed",
    });
    expect(mockCtx.db.patch).toHaveBeenCalledWith("lots", lotId, {
      status: "approved",
      hiddenByFlags: false,
    });
    expect(adminUtils.updateCounter).toHaveBeenCalledWith(
      mockCtx,
      "lots",
      "pending",
      -1
    );
    expect(adminUtils.updateCounter).toHaveBeenCalledWith(
      mockCtx,
      "lots",
      "active",
      1
    );
    expect(adminUtils.logAudit).toHaveBeenCalledWith(
      mockCtx,
      expect.objectContaining({
        action: "DISMISS_FLAG",
      })
    );
  });

  it("should fail if not an admin", async () => {
    mockCtx = setupMockCtx();
    vi.mocked(auth.getCallerRole).mockResolvedValue("user");

    await expect(
      dismissFlagHandler(mockCtx, { flagId: "f1" as Id<"lotFlags"> })
    ).rejects.toThrow("Not authorized: Admin privileges required");
  });

  it("should throw error if flag not found", async () => {
    const flagId = "flag123" as Id<"lotFlags">;
    mockCtx = setupMockCtx();
    vi.mocked(mockCtx.db.get).mockResolvedValue(null);
    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(dismissFlagHandler(mockCtx, { flagId })).rejects.toThrow(
      ConvexError
    );
  });

  it("should fail if flag is already reviewed", async () => {
    const flagId = "flag123" as Id<"lotFlags">;
    const flagDoc = {
      _id: flagId,
      status: "dismissed",
    };

    mockCtx = setupMockCtx();
    vi.mocked(mockCtx.db.get).mockResolvedValue(
      flagDoc as unknown as Awaited<ReturnType<typeof mockCtx.db.get>>
    );
    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(dismissFlagHandler(mockCtx, { flagId })).rejects.toThrow(
      "Flag has already been reviewed"
    );
  });
});
