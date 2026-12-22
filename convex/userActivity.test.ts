import { describe, it, expect, vi, beforeEach } from "vitest";

import { logActivity } from "./userActivity";
import type { MutationCtx } from "./_generated/server";

describe("logActivity", () => {
  const insert = vi.fn();
  const mockCtx = { db: { insert } } as unknown as MutationCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("inserts a userActivity row with createdAt", async () => {
    const dateSpy = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);

    await logActivity(mockCtx, {
      userId: "user1",
      type: "account_created",
      description: "Account created",
    });

    expect(insert).toHaveBeenCalledWith("userActivity", {
      userId: "user1",
      type: "account_created",
      description: "Account created",
      createdAt: 1_700_000_000_000,
    });
    dateSpy.mockRestore();
  });

  it("omits optional fields when not provided", async () => {
    await logActivity(mockCtx, { userId: "user1", type: "bid_won" });

    expect(insert).toHaveBeenCalledWith("userActivity", {
      userId: "user1",
      type: "bid_won",
      createdAt: expect.any(Number) as number,
    });
  });
});
