import { describe, it, expect, vi, beforeEach } from "vitest";

import * as auth from "../../lib/auth";
import {
  createAuctionHandler,
  updateAuctionHandler,
  publishAuctionContainerHandler,
  closeAuctionContainerHandler,
  createAuction,
  updateAuction,
  publishAuctionContainer,
  closeAuctionContainer,
} from "./adminCrud";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

vi.mock("../../_generated/server", () => ({
  mutation: vi.fn((config: unknown) => config),
  query: vi.fn((config: unknown) => config),
  internalMutation: vi.fn((config: unknown) => config),
  internalQuery: vi.fn((config: unknown) => config),
}));

vi.mock("../../lib/auth", () => ({
  requireAdmin: vi.fn(),
  resolveUserId: vi.fn(),
}));

const settleLot = vi.hoisted(() => vi.fn().mockResolvedValue("unsold"));
vi.mock("../internal", () => ({ settleLot }));
vi.mock("../../admin_utils", () => ({ logAudit: vi.fn() }));

const deleteAuctionEngagementScores = vi.hoisted(() => vi.fn());
vi.mock("../../lib/lotCounters", () => ({ deleteAuctionEngagementScores }));

interface MockDb {
  get: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  query: ReturnType<typeof vi.fn>;
}

let mockCtx: { db: MockDb };

/** Chainable stand-in for the index range Convex hands to `withIndex`. */
interface MockIndexBuilder {
  eq: ReturnType<typeof vi.fn>;
}

/** Query double whose `withIndex` actually runs the supplied index callback. */
interface MockIndexQuery {
  withIndex: ReturnType<typeof vi.fn>;
  take: ReturnType<typeof vi.fn>;
  indexBuilder: MockIndexBuilder;
}

/**
 * Builds a query double that runs the index callback production code supplies,
 * so the index predicates themselves are exercised.
 *
 * @param rows - Documents `take` resolves with
 * @returns The query double plus the recorded index range
 */
const makeQuery = (rows: unknown[]): MockIndexQuery => {
  const indexBuilder: MockIndexBuilder = {
    eq: vi.fn(() => indexBuilder),
  };
  const chain: MockIndexQuery = {
    withIndex: vi.fn(
      (_index: string, cb?: (q: MockIndexBuilder) => unknown) => {
        if (cb) cb(indexBuilder);
        return chain;
      }
    ),
    take: vi.fn().mockResolvedValue(rows),
    indexBuilder,
  };
  return chain;
};

const baseAuction = {
  _id: "a1",
  title: "Spring Sale",
  startTime: 1000,
  endTime: 2000,
  status: "draft",
  createdBy: "admin1",
  createdAt: 1,
  updatedAt: 1,
};

describe("Auction container CRUD mutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth.requireAdmin).mockResolvedValue({
      _id: "admin1",
      userId: "admin1",
    });
    vi.mocked(auth.resolveUserId).mockReturnValue("admin1");
    mockCtx = {
      db: {
        get: vi.fn(),
        patch: vi.fn().mockResolvedValue(undefined),
        insert: vi.fn().mockResolvedValue("a1"),
        query: vi.fn(() => makeQuery([])),
      },
    };
  });

  describe("Exports", () => {
    it("registers all mutations against their handlers", () => {
      const getHandler = (m: unknown) => (m as { handler: unknown }).handler;
      expect(getHandler(createAuction)).toBe(createAuctionHandler);
      expect(getHandler(updateAuction)).toBe(updateAuctionHandler);
      expect(getHandler(publishAuctionContainer)).toBe(
        publishAuctionContainerHandler
      );
      expect(getHandler(closeAuctionContainer)).toBe(
        closeAuctionContainerHandler
      );
    });
  });

  describe("createAuctionHandler", () => {
    it("creates a draft auction", async () => {
      const result = await createAuctionHandler(
        mockCtx as unknown as MutationCtx,
        { title: "Spring Sale", startTime: 1000, endTime: 2000 }
      );

      expect(result).toBe("a1");
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "auctions",
        expect.objectContaining({
          title: "Spring Sale",
          startTime: 1000,
          endTime: 2000,
          status: "draft",
          createdBy: "admin1",
          createdAt: expect.any(Number) as number,
          updatedAt: expect.any(Number) as number,
        })
      );
    });

    it("rejects an endTime that is not after startTime", async () => {
      await expect(
        createAuctionHandler(mockCtx as unknown as MutationCtx, {
          title: "Bad",
          startTime: 2000,
          endTime: 2000,
        })
      ).rejects.toThrow("Closing time must be after a valid opening time.");
      expect(mockCtx.db.insert).not.toHaveBeenCalled();
    });

    it.each([
      [{ startTime: Number.NaN }, /opening time/],
      [{ endTime: Number.POSITIVE_INFINITY }, /opening time/],
      [{ startTime: 0 }, /opening time/],
      [{ endTime: 9e15 }, /opening time/],
      [{ title: " " }, /sale name/],
      [{ title: "a".repeat(161) }, /sale name/],
      [{ location: " " }, /sale location/],
      [{ location: "a".repeat(161) }, /sale location/],
      [{ description: "a".repeat(4001) }, /description/],
      [{ defaultBuyerPremiumPct: Number.NaN }, /fee defaults/i],
      [{ defaultBuyerPremiumPct: -0.2 }, /fee defaults/i],
      [{ defaultSellerCommissionPct: 1.01 }, /fee defaults/i],
    ] as const)("rejects invalid sale fields %j", async (fields, message) => {
      await expect(
        createAuctionHandler(mockCtx as unknown as MutationCtx, {
          title: "Sale",
          location: "Online",
          startTime: 1000,
          endTime: 2000,
          ...fields,
        })
      ).rejects.toThrow(message);
    });

    it("propagates a non-admin rejection", async () => {
      vi.mocked(auth.requireAdmin).mockRejectedValue(
        new Error("Not authorized: Admin privileges required")
      );

      await expect(
        createAuctionHandler(mockCtx as unknown as MutationCtx, {
          title: "Bad",
          startTime: 1000,
          endTime: 2000,
        })
      ).rejects.toThrow("Admin privileges required");
    });
  });

  describe("updateAuctionHandler", () => {
    it("patches provided fields and bumps updatedAt", async () => {
      mockCtx.db.get.mockResolvedValue(baseAuction);

      const result = await updateAuctionHandler(
        mockCtx as unknown as MutationCtx,
        { auctionId: "a1" as Id<"auctions">, title: "Renamed" }
      );

      expect(result.success).toBe(true);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "auctions",
        "a1",
        expect.objectContaining({
          title: "Renamed",
          updatedAt: expect.any(Number) as number,
        })
      );
    });

    it("throws when the auction is missing", async () => {
      mockCtx.db.get.mockResolvedValue(null);

      await expect(
        updateAuctionHandler(mockCtx as unknown as MutationCtx, {
          auctionId: "a1" as Id<"auctions">,
        })
      ).rejects.toThrow("Auction not found");
    });

    it("rejects an endTime that is not after startTime", async () => {
      mockCtx.db.get.mockResolvedValue(baseAuction);

      await expect(
        updateAuctionHandler(mockCtx as unknown as MutationCtx, {
          auctionId: "a1" as Id<"auctions">,
          startTime: 3000,
        })
      ).rejects.toThrow("Closing time must be after a valid opening time.");
    });

    it("propagates a non-admin rejection", async () => {
      vi.mocked(auth.requireAdmin).mockRejectedValue(
        new Error("Not authorized: Admin privileges required")
      );

      await expect(
        updateAuctionHandler(mockCtx as unknown as MutationCtx, {
          auctionId: "a1" as Id<"auctions">,
          title: "Renamed",
        })
      ).rejects.toThrow("Admin privileges required");
    });

    it("does not read lots for metadata edits", async () => {
      mockCtx.db.get.mockResolvedValue(baseAuction);
      await updateAuctionHandler(mockCtx as unknown as MutationCtx, {
        auctionId: "a1" as Id<"auctions">,
        title: "Renamed",
      });
      expect(mockCtx.db.query).not.toHaveBeenCalled();
    });

    it.each([
      ["closed", Date.now() + 1000, /sale closes/],
      ["published", Date.now() - 1000, /closing time has passed/],
    ] as const)(
      "protects the closing window of a %s sale",
      async (status, endTime, error) => {
        mockCtx.db.get.mockResolvedValue({ ...baseAuction, status, endTime });
        await expect(
          updateAuctionHandler(mockCtx as unknown as MutationCtx, {
            auctionId: "a1" as Id<"auctions">,
            endTime: Date.now() + 5000,
          })
        ).rejects.toThrow(error);
      }
    );

    it("refuses a date change requiring an oversized legacy transaction", async () => {
      const now = Date.now();
      mockCtx.db.get.mockResolvedValue({
        ...baseAuction,
        status: "published",
        startTime: now + 1000,
        endTime: now + 5000,
      });
      mockCtx.db.query.mockReturnValue(
        makeQuery(Array.from({ length: 101 }, () => ({})))
      );
      await expect(
        updateAuctionHandler(mockCtx as unknown as MutationCtx, {
          auctionId: "a1" as Id<"auctions">,
          endTime: now + 10_000,
        })
      ).rejects.toThrow(/too many/);
    });

    it("rejects an upcoming date change that cuts into a lot extension", async () => {
      const now = Date.now();
      mockCtx.db.get.mockResolvedValue({
        ...baseAuction,
        status: "published",
        startTime: now + 1_000,
        endTime: now + 20_000,
      });
      mockCtx.db.query.mockReturnValue(
        makeQuery([{ extendedEndTime: now + 30_000 }])
      );
      await expect(
        updateAuctionHandler(mockCtx as unknown as MutationCtx, {
          auctionId: "a1" as Id<"auctions">,
          endTime: now + 25_000,
        })
      ).rejects.toThrow("extended closing time");
    });
  });

  describe("sale publication", () => {
    const publish = () =>
      publishAuctionContainerHandler(mockCtx as unknown as MutationCtx, {
        auctionId: "a1" as Id<"auctions">,
      });
    it("rejects a missing auction", async () => {
      mockCtx.db.get.mockResolvedValue(null);
      await expect(publish()).rejects.toThrow("Auction not found");
    });
    it("rejects a published sale", async () => {
      mockCtx.db.get.mockResolvedValue({ ...baseAuction, status: "published" });
      await expect(publish()).rejects.toThrow(
        "Only draft auctions can be published"
      );
    });
    it("reports missing sale fields and lot membership", async () => {
      mockCtx.db.get.mockResolvedValue({ ...baseAuction, title: " " });
      await expect(publish()).rejects.toThrow(
        /sale name.*sale location.*dates.*at least one lot/
      );
    });
  });

  describe("closeAuctionContainerHandler", () => {
    it("closes a published auction", async () => {
      mockCtx.db.get.mockResolvedValue({
        ...baseAuction,
        status: "published",
      });

      const result = await closeAuctionContainerHandler(
        mockCtx as unknown as MutationCtx,
        { auctionId: "a1" as Id<"auctions"> }
      );

      expect(result.success).toBe(true);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "auctions",
        "a1",
        expect.objectContaining({ status: "closed" })
      );
      expect(deleteAuctionEngagementScores).toHaveBeenCalledWith(mockCtx, "a1");
    });

    it("settles assigned lots before closing the container", async () => {
      const assignedLots = [
        { _id: "l1", status: "assigned", auctionId: "a1" },
        { _id: "l2", status: "assigned", auctionId: "a1" },
      ];
      mockCtx.db.get.mockResolvedValue({
        ...baseAuction,
        status: "published",
      });
      mockCtx.db.query.mockImplementation((table: string) =>
        table === "lots" ? makeQuery(assignedLots) : makeQuery([])
      );

      const result = await closeAuctionContainerHandler(
        mockCtx as unknown as MutationCtx,
        { auctionId: "a1" as Id<"auctions"> }
      );

      expect(result.success).toBe(true);
      expect(settleLot).toHaveBeenCalledTimes(2);
      expect(settleLot).toHaveBeenCalledWith(
        mockCtx,
        expect.objectContaining({ _id: "l1" }),
        expect.any(Number) as number
      );
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "auctions",
        "a1",
        expect.objectContaining({ status: "closed" })
      );
    });

    it("lets automatic settlement handle an oversized legacy sale", async () => {
      mockCtx.db.get.mockResolvedValue({ ...baseAuction, status: "published" });
      mockCtx.db.query.mockReturnValue(
        makeQuery(Array.from({ length: 101 }, () => ({})))
      );
      await expect(
        closeAuctionContainerHandler(mockCtx as unknown as MutationCtx, {
          auctionId: "a1" as Id<"auctions">,
        })
      ).rejects.toThrow(/too many/);
      expect(settleLot).not.toHaveBeenCalled();
    });

    it("rejects closing a non-published auction", async () => {
      mockCtx.db.get.mockResolvedValue(baseAuction);

      await expect(
        closeAuctionContainerHandler(mockCtx as unknown as MutationCtx, {
          auctionId: "a1" as Id<"auctions">,
        })
      ).rejects.toThrow("Only published auctions can be closed");
    });

    it("throws when the auction is missing", async () => {
      mockCtx.db.get.mockResolvedValue(null);

      await expect(
        closeAuctionContainerHandler(mockCtx as unknown as MutationCtx, {
          auctionId: "a1" as Id<"auctions">,
        })
      ).rejects.toThrow("Auction not found");

      expect(mockCtx.db.query).not.toHaveBeenCalled();
    });

    it("looks up assigned lots by the status+auction compound index", async () => {
      mockCtx.db.get.mockResolvedValue({
        ...baseAuction,
        status: "published",
      });
      const lotsQuery = makeQuery([]);
      mockCtx.db.query.mockReturnValue(lotsQuery);

      await closeAuctionContainerHandler(mockCtx as unknown as MutationCtx, {
        auctionId: "a1" as Id<"auctions">,
      });

      expect(lotsQuery.withIndex).toHaveBeenCalledWith(
        "by_status_auctionId",
        expect.any(Function)
      );
      expect(lotsQuery.indexBuilder.eq).toHaveBeenCalledWith(
        "status",
        "assigned"
      );
      expect(lotsQuery.indexBuilder.eq).toHaveBeenCalledWith("auctionId", "a1");
      expect(settleLot).not.toHaveBeenCalled();
    });
  });
});
