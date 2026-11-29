import { v } from "convex/values";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

import {
  getActiveLotsHandler,
  getLotBidsHandler,
  getMyBidsHandler,
  getLotFlagsHandler,
  getAllPendingFlagsHandler,
  getMyListingsCountHandler,
} from "./queries";
import type { StatusFilter } from "./queries/shared";
import type { Id, Doc } from "../_generated/dataModel";
import type { AuthUser } from "../lib/auth";
import { countQuery, countUpTo } from "../admin_utils";
import * as auth from "../lib/auth";
import type { QueryCtx } from "../_generated/server";

// Mocking necessary modules
vi.mock("../_generated/server", () => {
  const mockQuery = vi.fn(<T>(q: T): T => q);
  const mockMutation = vi.fn(<T>(m: T): T => m);
  return {
    query: mockQuery,
    mutation: mockMutation,
  };
});

vi.mock("./helpers", () => ({
  toLotSummary: vi.fn((_ctx, a) =>
    Promise.resolve({ ...a, categoryName: "Unknown" })
  ),
  toLotSummaries: vi.fn((_ctx, lots) =>
    Promise.resolve(
      lots.map((a: { _id: unknown }) => ({ ...a, categoryName: "Unknown" }))
    )
  ),
  toLotDetail: vi.fn((_ctx, a) =>
    Promise.resolve({ ...a, categoryName: "Unknown" })
  ),
  toOwnerLotSummaries: vi.fn((_ctx, lots) =>
    Promise.resolve(
      lots.map((a: { _id: unknown }) => ({ ...a, categoryName: "Unknown" }))
    )
  ),
  LotSummaryValidator: v.any(),
  OwnerLotSummaryValidator: v.any(),
  LotDetailValidator: v.any(),
  BidValidator: v.any(),
}));

vi.mock("../lib/auth", () => ({
  getAuthUser: vi.fn(),
  requireAuth: vi.fn(),
  resolveUserId: vi.fn(),
  requireAdmin: vi.fn(),
  getAuthenticatedProfile: vi.fn(),
}));

vi.mock("../admin_utils", () => ({
  countQuery: vi.fn(),
  countUpTo: vi.fn(),
}));

interface MockQuery {
  withIndex: (idx: string, cb?: (q: unknown) => unknown) => MockQuery;
  withSearchIndex: (idx: string, cb?: (q: unknown) => unknown) => MockQuery;
  filter: (cb: (q: unknown) => unknown) => MockQuery;
  order: (dir: string) => MockQuery;
  take: Mock & (() => Promise<unknown[]>);
  collect: Mock & (() => Promise<unknown[]>);
  count: Mock & (() => Promise<number>);
  unique: () => Promise<unknown>;
  paginate: Mock & ((opts: unknown) => Promise<unknown>);
  [Symbol.asyncIterator]: () => AsyncIterator<unknown>;
}

interface MockQ {
  eq: ReturnType<typeof vi.fn>;
  neq: ReturnType<typeof vi.fn>;
  gt: ReturnType<typeof vi.fn>;
  gte: ReturnType<typeof vi.fn>;
  lt: ReturnType<typeof vi.fn>;
  lte: ReturnType<typeof vi.fn>;
  and: ReturnType<typeof vi.fn>;
  or: ReturnType<typeof vi.fn>;
  field: ReturnType<typeof vi.fn>;
  search: ReturnType<typeof vi.fn>;
}

describe("Queries Branch Coverage Expansion", () => {
  let mockCtx: QueryCtx;
  let queryMock: MockQuery;
  let qMock: MockQ;
  let dbGetMock: Mock;
  let dbQueryMock: Mock;

  beforeEach(() => {
    vi.resetAllMocks();

    qMock = {
      eq: vi.fn().mockReturnThis(),
      neq: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      and: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      field: vi.fn().mockReturnThis(),
      search: vi.fn().mockReturnThis(),
    };

    const qObj: MockQuery = {
      withIndex: vi.fn((_idx: string, cb?: (q: unknown) => unknown) => {
        if (cb) cb(qMock);
        return qObj;
      }),
      withSearchIndex: vi.fn((_idx: string, cb?: (q: unknown) => unknown) => {
        if (cb) cb(qMock);
        return qObj;
      }),
      filter: vi.fn((cb?: (q: unknown) => unknown) => {
        if (cb) cb(qMock);
        return qObj;
      }),
      order: vi.fn().mockReturnThis(),
      take: vi.fn().mockResolvedValue([]),
      collect: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      unique: vi.fn().mockResolvedValue(null),
      paginate: vi
        .fn()
        .mockResolvedValue({ page: [], isDone: true, continueCursor: "" }),
      [Symbol.asyncIterator]: vi.fn(() => {
        let index = 0;
        let items: unknown[] = [];
        let initialized = false;

        return {
          next: async () => {
            if (!initialized) {
              items = (await qObj.collect()) as unknown[];
              initialized = true;
            }
            if (index < items.length) {
              return { value: items[index++], done: false };
            }
            return { value: undefined, done: true };
          },
        };
      }),
    };
    queryMock = qObj;

    dbGetMock = vi.fn().mockResolvedValue(null);
    dbQueryMock = vi.fn(
      () => queryMock as unknown as ReturnType<QueryCtx["db"]["query"]>
    );

    mockCtx = {
      db: {
        get: dbGetMock,
        query: dbQueryMock,
      },
      auth: {
        getUserIdentity: vi.fn(),
      },
    } as unknown as QueryCtx;

    vi.mocked(countQuery).mockImplementation(async (q) => {
      if (typeof q.count === "function") {
        return await q.count();
      }
      const results = await q.collect();
      return results.length;
    });
    // Same contract as the real helper: read limit + 1, report capped.
    vi.mocked(countUpTo).mockImplementation(async (q, limit) => {
      // Mocked take() may resolve undefined in tests that never stub it.
      const taken: unknown[] | undefined = await q.take(limit + 1);
      const rows = taken ?? [];
      return {
        count: Math.min(rows.length, limit),
        capped: rows.length > limit,
      };
    });
  });

  describe("getActiveLotsHandler branches", () => {
    it("should handle statusFilter 'all' which leads to statusesForFilter default branch", async () => {
      await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        statusFilter: "all",
      });
      expect(queryMock.order).toHaveBeenCalledWith("desc");
    });

    it("should handle search with statuses.length > 1", async () => {
      await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        search: "tractor",
      });
    });

    it("should handle make with statuses.length > 1", async () => {
      await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        make: "John Deere",
      });
    });

    it("should handle year filter without single status", async () => {
      await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        minYear: 2020,
      });
    });

    it("should handle SEARCH_COUNT_CAP logic with exactly 1000 items", async () => {
      (vi.mocked(queryMock.take) as Mock).mockImplementation(() => {
        return Promise.resolve(
          new Array(1000).fill({
            _id: "a1",
            status: "assigned",
            title: "tractor",
            auctionId: "auction1",
          }) as unknown[]
        );
      });
      vi.mocked(dbGetMock).mockResolvedValue({
        status: "published",
        startTime: 0,
        endTime: Date.now() + 100_000,
      });
      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        search: "tractor",
      });
      expect(result.totalCount).toBe(1000);
    });

    it("should handle minYear only filter with single status", async () => {
      await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        statusFilter: "active",
        minYear: 2020,
      });
      expect(qMock.gte).toHaveBeenCalledWith("year", 2020);
    });

    it("should handle manual pagination cursor in search", async () => {
      vi.mocked(queryMock.take).mockResolvedValue([
        {
          _id: "a1",
          status: "assigned",
          title: "tractor",
          auctionId: "auction1",
        },
        {
          _id: "a2",
          status: "assigned",
          title: "tractor",
          auctionId: "auction1",
        },
      ]);
      vi.mocked(dbGetMock).mockResolvedValue({
        status: "published",
        startTime: 0,
        endTime: Date.now() + 100_000,
      });
      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 1, cursor: "1" },
        search: "tractor",
      });
      expect(result.page).toHaveLength(1);
      expect(result.isDone).toBe(true);
    });

    it("should handle totalCount > 1000 in normal pagination", async () => {
      vi.mocked(queryMock.paginate).mockResolvedValue({
        page: [],
        isDone: true,
        continueCursor: "",
      });
      vi.mocked(countUpTo).mockResolvedValue({ count: 1000, capped: true });

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        statusFilter: "closed",
      });
      expect(result.totalCount).toBe("1000+");
    });

    it("should cover maxHours branch in matchesLotFilter with undefined operatingHours", async () => {
      vi.mocked(queryMock.take).mockResolvedValue([
        {
          _id: "a1",
          status: "assigned",
          title: "tractor",
          operatingHours: undefined,
          auctionId: "auction1",
        },
      ]);
      vi.mocked(dbGetMock).mockResolvedValue({
        status: "published",
        startTime: 0,
        endTime: Date.now() + 100_000,
      });
      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        search: "tractor",
        maxHours: 100,
      });
      expect(result.page).toHaveLength(1);
    });

    it("should cover pagination and mapping in getActiveLotsHandler", async () => {
      vi.mocked(queryMock.take).mockResolvedValue([
        {
          _id: "a1",
          status: "assigned",
          title: "Tractor",
          auctionId: "auction1",
        },
      ]);
      vi.mocked(dbGetMock).mockResolvedValue({
        status: "published",
        startTime: 0,
        endTime: Date.now() + 100_000,
      });

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.page).toHaveLength(1);
      expect(result.page[0].title).toBe("Tractor");
    });

    it("should cover price and hours filters in getFilteredQuery", async () => {
      await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        minPrice: 100,
        maxPrice: 1000,
        maxHours: 500,
      });
      expect(queryMock.filter).toHaveBeenCalled();
    });

    it("should cover default listing when statuses.length > 1", async () => {
      await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        statusFilter: "closed",
      });
      expect(queryMock.order).toHaveBeenCalledWith("desc");
    });
  });

  describe("getActiveLotsHandler auctionId scoping", () => {
    const publishedAuction = {
      _id: "auction1" as Id<"auctions">,
      status: "published",
      startTime: 0,
      endTime: Date.now() + 100_000,
    };

    const baseLot = {
      title: "Tractor",
      make: "John Deere",
      model: "6110M",
      year: 2020,
      currentPrice: 100,
      operatingHours: 500,
    };

    beforeEach(() => {
      // Every auction id resolves to a published, in-window auction so that
      // lots from other auctions are only excluded by the auctionId scoping
      // itself, not by the liveness check.
      dbGetMock.mockImplementation((_table: string, id: string) => {
        if (id === "auctionDraft") {
          return Promise.resolve({
            _id: "auctionDraft",
            status: "draft",
          } as unknown as Doc<"auctions">);
        }
        if (id === "missing") return Promise.resolve(null);
        return Promise.resolve(publishedAuction as unknown as Doc<"auctions">);
      });
    });

    it("should return only the given auction's lots and exclude other auctions' lots", async () => {
      vi.mocked(queryMock.take).mockResolvedValue([
        { _id: "lot1", ...baseLot, status: "assigned", auctionId: "auction1" },
        { _id: "lot2", ...baseLot, status: "assigned", auctionId: "auction2" },
      ] as unknown[]);

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        auctionId: "auction1" as Id<"auctions">,
      });

      expect(result.page).toHaveLength(1);
      expect(result.page[0]._id).toBe("lot1");
      expect(result.isDone).toBe(true);
      expect(result.totalCount).toBe(1);
    });

    it("should include assigned, sold and unsold lots of the auction with statusFilter 'all'", async () => {
      vi.mocked(queryMock.paginate).mockResolvedValue({
        page: [
          {
            _id: "lot1",
            ...baseLot,
            status: "assigned",
            auctionId: "auction1",
          },
          { _id: "lot2", ...baseLot, status: "sold", auctionId: "auction1" },
          { _id: "lot3", ...baseLot, status: "unsold", auctionId: "auction1" },
        ],
        isDone: true,
        continueCursor: "",
      });
      vi.mocked(countUpTo).mockResolvedValue({ count: 3, capped: false });

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        auctionId: "auction1" as Id<"auctions">,
        statusFilter: "all",
      });

      expect(result.page.map((l) => l.status)).toEqual([
        "assigned",
        "sold",
        "unsold",
      ]);
      expect(result.totalCount).toBe(3);
      expect(queryMock.withIndex).toHaveBeenCalledWith(
        "by_auctionId",
        expect.any(Function)
      );
      expect(qMock.eq).toHaveBeenCalledWith("auctionId", "auction1");
    });

    it("should return an empty page for a draft auction", async () => {
      dbGetMock.mockImplementation((_table: string, id: string) =>
        id === "auctionDraft"
          ? Promise.resolve({
              _id: "auctionDraft",
              status: "draft",
            } as unknown as Doc<"auctions">)
          : Promise.resolve(null)
      );

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        auctionId: "auctionDraft" as Id<"auctions">,
        statusFilter: "all",
      });

      expect(result).toEqual({
        page: [],
        isDone: true,
        continueCursor: "",
        totalCount: 0,
      });
      expect(queryMock.paginate).not.toHaveBeenCalled();
      expect(queryMock.take).not.toHaveBeenCalled();
    });

    it("should return an empty page when the auction does not exist", async () => {
      dbGetMock.mockResolvedValue(null);

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        auctionId: "missing" as Id<"auctions">,
      });

      expect(result).toEqual({
        page: [],
        isDone: true,
        continueCursor: "",
        totalCount: 0,
      });
      expect(queryMock.paginate).not.toHaveBeenCalled();
      expect(queryMock.take).not.toHaveBeenCalled();
    });

    it("should scope by auction when combined with make", async () => {
      vi.mocked(queryMock.take).mockResolvedValue([
        { _id: "lot1", ...baseLot, status: "assigned", auctionId: "auction1" },
        { _id: "lot2", ...baseLot, status: "assigned", auctionId: "auction2" },
      ] as unknown[]);

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        auctionId: "auction1" as Id<"auctions">,
        make: "John Deere",
      });

      expect(result.page).toHaveLength(1);
      expect(result.page[0]._id).toBe("lot1");
      expect(queryMock.withIndex).toHaveBeenCalledWith(
        "by_status_make",
        expect.any(Function)
      );
      expect(qMock.eq).toHaveBeenCalledWith("make", "John Deere");
    });

    it("should scope by auction when combined with search", async () => {
      vi.mocked(queryMock.take).mockResolvedValue([
        { _id: "lot1", ...baseLot, status: "assigned", auctionId: "auction1" },
        { _id: "lot2", ...baseLot, status: "assigned", auctionId: "auction2" },
      ] as unknown[]);

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        auctionId: "auction1" as Id<"auctions">,
        search: "Tractor",
      });

      expect(result.page).toHaveLength(1);
      expect(result.page[0]._id).toBe("lot1");
      expect(queryMock.withSearchIndex).toHaveBeenCalledWith(
        "search_title",
        expect.any(Function)
      );
    });

    it("should not scope by auction when auctionId is omitted", async () => {
      vi.mocked(queryMock.paginate).mockResolvedValue({
        page: [],
        isDone: true,
        continueCursor: "",
      });
      vi.mocked(countUpTo).mockResolvedValue({ count: 0, capped: false });

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        statusFilter: "closed",
      });

      expect(queryMock.withIndex).not.toHaveBeenCalledWith(
        "by_auctionId",
        expect.any(Function)
      );
      expect(qMock.field).not.toHaveBeenCalledWith("auctionId");
      expect(result.page).toHaveLength(0);
    });
  });

  describe("getMyBidsHandler sorting", () => {
    it("should sort by ending soonest", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockReturnValue("u1");
      const bids = [
        {
          lotId: "a1",
          bidderId: "u1",
          amount: 100,
          timestamp: 100,
          status: "placed",
        },
        {
          lotId: "a2",
          bidderId: "u1",
          amount: 200,
          timestamp: 200,
          status: "placed",
        },
      ];
      // The bid window is read with .take(), the per-lot stats with .collect().
      vi.mocked(queryMock.take).mockResolvedValue(bids);
      vi.mocked(queryMock.collect).mockResolvedValue(bids);
      (vi.mocked(dbGetMock) as Mock).mockImplementation(
        (_table: string, id: string) => {
          if (id === "a1")
            return Promise.resolve({
              _id: id as Id<"lots">,
              status: "assigned",
              auctionEndTime: 2000,
            } as unknown as Doc<"lots">);
          return Promise.resolve({
            _id: id as Id<"lots">,
            status: "assigned",
            auctionEndTime: 1000,
          } as unknown as Doc<"lots">);
        }
      );

      const result = await getMyBidsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        sort: "ending",
      });
      expect(result.page[0]._id).toBe("a2");
    });

    it("should handle missing endTime during sorting", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockReturnValue("u1");
      const bids = [
        {
          lotId: "a1",
          bidderId: "u1",
          amount: 100,
          timestamp: 100,
          status: "placed",
        },
        {
          lotId: "a2",
          bidderId: "u1",
          amount: 200,
          timestamp: 200,
          status: "placed",
        },
      ];
      // The bid window is read with .take(), the per-lot stats with .collect().
      vi.mocked(queryMock.take).mockResolvedValue(bids);
      vi.mocked(queryMock.collect).mockResolvedValue(bids);
      (vi.mocked(dbGetMock) as Mock).mockImplementation(
        (_table: string, id: string) => {
          if (id === "a1")
            return Promise.resolve({
              _id: id as Id<"lots">,
              status: "assigned",
              auctionEndTime: undefined,
            } as unknown as Doc<"lots">);
          return Promise.resolve({
            _id: id as Id<"lots">,
            status: "assigned",
            auctionEndTime: 1000,
          } as unknown as Doc<"lots">);
        }
      );

      const result = await getMyBidsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        sort: "ending",
      });
      expect(result.page[0]._id).toBe("a2");
    });
  });

  describe("getLotBidsHandler additional branches", () => {
    it("should reveal bidder name to seller", async () => {
      const longBidderId = "user_1234567890";
      vi.mocked(queryMock.paginate).mockResolvedValue({
        page: [{ _id: "b1", bidderId: longBidderId, lotId: "a1" }],
        isDone: true,
        continueCursor: "",
      });
      vi.mocked(dbGetMock).mockResolvedValue({
        _id: "a1" as Id<"lots">,
        sellerId: "seller1",
      });
      vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
        userId: "seller1",
        profile: { role: "seller" } as unknown as Doc<"profiles">,
        authUser: {
          _id: "seller1",
          userId: "seller1",
          name: "Seller One",
          _creationTime: Date.now(),
          emailVerified: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as AuthUser,
      });
      vi.mocked(queryMock.unique).mockResolvedValue({
        _id: longBidderId,
        userId: longBidderId,
        name: "Real Name",
      });

      const result = await getLotBidsHandler(mockCtx, {
        lotId: "a1" as Id<"lots">,
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.page[0].bidderName).toBe("Real Name");
    });

    it("should handle user not found in getLotBidsHandler", async () => {
      const longBidderId = "user_1234567890";
      vi.mocked(queryMock.paginate).mockResolvedValue({
        page: [{ _id: "b1", bidderId: longBidderId, lotId: "a1" }],
        isDone: true,
        continueCursor: "",
      });
      vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
        userId: "admin1",
        profile: { role: "admin" } as unknown as Doc<"profiles">,
        authUser: {
          _id: "admin1",
          userId: "admin1",
          name: "Admin User",
          _creationTime: Date.now(),
          emailVerified: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as AuthUser,
      });
      vi.mocked(queryMock.unique).mockResolvedValue(null);

      const result = await getLotBidsHandler(mockCtx, {
        lotId: "a1" as Id<"lots">,
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.page[0].bidderName).toBe("Anonymous");
    });
  });

  describe("Queries Branch Expansion Part 2", () => {
    it("should cover return statusQuery branch in getBaseQuery", async () => {
      await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        statusFilter: "active",
      });
      expect(queryMock.withIndex).toHaveBeenCalledWith(
        "by_status",
        expect.any(Function)
      );
    });

    it("should cover search mapping branch with matching items", async () => {
      vi.mocked(queryMock.take).mockResolvedValue([
        {
          _id: "a1",
          status: "assigned",
          title: "Tractor",
          auctionId: "auction1",
        },
      ]);
      vi.mocked(dbGetMock).mockResolvedValue({
        status: "published",
        startTime: 0,
        endTime: Date.now() + 100_000,
      });

      const result = await getActiveLotsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
        search: "Tractor",
        statusFilter: "active",
      });
      expect(result.page).toHaveLength(1);
    });
  });

  describe("getMyBidsHandler branches", () => {
    it("should handle valid numeric cursor", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockReturnValue("u1");
      // One lot bid at timestamp 100, resumed from a timestamp-only cursor of
      // 200: the "recent" sort hands back lots whose newest bid is older.
      const bids = [
        {
          lotId: "a1",
          bidderId: "u1",
          amount: 100,
          timestamp: 100,
          status: "placed",
        },
      ];
      vi.mocked(queryMock.take).mockResolvedValue(bids);
      vi.mocked(queryMock.collect).mockResolvedValue(bids);
      (vi.mocked(dbGetMock) as Mock).mockImplementation(
        (_table: string, id: string) => {
          return Promise.resolve({
            _id: id,
            status: "assigned",
          } as unknown as Doc<"lots">);
        }
      );

      const result = await getMyBidsHandler(mockCtx, {
        paginationOpts: { numItems: 1, cursor: "200" },
      });
      expect(result.page).toHaveLength(1);
    });

    it("should handle null userId", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);
      const result = await getMyBidsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.page).toEqual([]);
      expect(result.totalCount).toBe(0);
    });

    it("should handle Unauthenticated error", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockImplementation(() => {
        return null;
      });
      const result = await getMyBidsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.totalCount).toBe(0);
    });
  });

  describe("admin and shared queries additional branches", () => {
    it("getLotFlagsHandler should handle missing reporter user", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        _id: "admin",
      });
      queryMock.collect.mockResolvedValue([
        { _id: "f1", reporterId: "r1", lotId: "a1" },
      ]);
      vi.mocked(queryMock.unique).mockResolvedValue(null);

      const result = await getLotFlagsHandler(mockCtx, {
        lotId: "a1" as Id<"lots">,
      });
      expect(result[0].reporterName).toBe("Unknown User");
    });

    it("getAllPendingFlagsHandler should handle missing entities", async () => {
      vi.mocked(auth.requireAdmin).mockResolvedValue({
        _id: "admin",
      });
      // The pending-flags queue is read through the capped .take().
      queryMock.take.mockResolvedValue([
        { _id: "f1", reporterId: "r1", lotId: "a1", status: "pending" },
      ]);
      dbGetMock.mockResolvedValue(null); // Missing auction
      vi.mocked(queryMock.unique).mockResolvedValue(null); // Missing reporter profile

      const result = await getAllPendingFlagsHandler(mockCtx);
      expect(result.items[0].lotTitle).toBe("Unknown Auction");
      expect(result.items[0].reporterName).toBe("Unknown User");
    });

    it("statusesForFilter coverage in shared", async () => {
      const { statusesForFilter } = await import("./queries");
      expect(statusesForFilter("active")).toEqual(["assigned"]);
      expect(statusesForFilter("closed")).toEqual([
        "under_consideration",
        "sold",
        "unsold",
      ]);
      expect(statusesForFilter("all")).toEqual([
        "assigned",
        "under_consideration",
        "sold",
        "unsold",
      ]);
      expect(statusesForFilter("invalid" as unknown as StatusFilter)).toEqual([
        "assigned",
        "under_consideration",
        "sold",
        "unsold",
      ]);
    });

    it("getAuthenticatedUserId handles null auth user", async () => {
      const { getAuthenticatedUserId } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);
      const result = await getAuthenticatedUserId(mockCtx);
      expect(result).toBeNull();
    });

    it("getAuthenticatedUserId handles Unauthenticated error", async () => {
      const { getAuthenticatedUserId } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockResolvedValue({ _id: "u1" });
      vi.mocked(auth.resolveUserId).mockReturnValue(null);
      const result = await getAuthenticatedUserId(mockCtx);
      expect(result).toBeNull();
    });
  });

  describe("listings queries branches", () => {
    it("getMyListingsCountHandler should handle undefined status", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockReturnValue("u1");

      const result = await getMyListingsCountHandler(mockCtx, {
        status: undefined,
      });
      expect(queryMock.withIndex).toHaveBeenCalledWith(
        "by_seller",
        expect.any(Function)
      );
      expect(result).toBe(0);
    });
  });

  describe("Unauthenticated catch blocks", () => {
    it("getMyListingsStatsHandler handles Unauthenticated", async () => {
      const { getMyListingsStatsHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockImplementation(() => {
        return null;
      });
      const result = await getMyListingsStatsHandler(mockCtx);
      expect(result.all).toBe(0);
    });

    it("getMyBidsCountHandler handles Unauthenticated", async () => {
      const { getMyBidsCountHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockImplementation(() => {
        return null;
      });
      const result = await getMyBidsCountHandler(mockCtx);
      expect(result).toBe(0);
    });

    it("getMyListingsCountHandler handles Unauthenticated", async () => {
      const { getMyListingsCountHandler: dynGetMyListingsCountHandler } =
        await import("./queries");
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockImplementation(() => {
        return null;
      });
      const result = await dynGetMyListingsCountHandler(mockCtx, {});
      expect(result).toBe(0);
    });

    it("getMyListingsHandler handles null userId", async () => {
      const { getMyListingsHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockResolvedValue(null);
      const result = await getMyListingsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.page).toEqual([]);
      expect(result.totalCount).toBe(0);
    });

    it("getMyListingsHandler handles Unauthenticated", async () => {
      const { getMyListingsHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockImplementation(() => {
        return null;
      });
      const result = await getMyListingsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.totalCount).toBe(0);
    });

    it("getMyBidsStatsHandler handles Unauthenticated", async () => {
      const { getMyBidsStatsHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockImplementation(() => {
        return null;
      });
      const result = await getMyBidsStatsHandler(mockCtx);
      expect(result.totalActive).toBe(0);
    });
  });

  describe("getLotBidsHandler branches", () => {
    it("should not treat unauthenticated caller as seller when auction is missing", async () => {
      // Regression: isSeller used to be `auction?.sellerId === auth?.userId`,
      // which evaluated true (undefined === undefined) when the auction doc
      // was missing and the caller was unauthenticated, leaking bidder names.
      vi.mocked(queryMock.paginate).mockResolvedValue({
        page: [{ _id: "b1", bidderId: "u1", lotId: "a1" }],
        isDone: true,
        continueCursor: "",
      });
      vi.mocked(dbGetMock).mockResolvedValue(null);
      vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue(null);
      vi.mocked(queryMock.unique).mockResolvedValue({
        _id: "u1" as unknown as Id<"profiles">,
        userId: "u1",
        name: "Real Name",
      });

      const result = await getLotBidsHandler(mockCtx, {
        lotId: "a1" as Id<"lots">,
        paginationOpts: { numItems: 10, cursor: null },
      });

      // isSeller must be false here: the real name must stay hidden.
      expect(result.page[0].bidderName).toBe("Bidder");
    });

    it("should handle user found but with no name (line 546)", async () => {
      vi.mocked(queryMock.paginate).mockResolvedValue({
        page: [{ _id: "b1", bidderId: "u1", lotId: "a1" }],
        isDone: true,
        continueCursor: "",
      });
      vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
        userId: "admin1",
        profile: { role: "admin" } as unknown as Doc<"profiles">,
        authUser: {
          _id: "admin1",
          userId: "admin1",
          name: "Admin User",
          _creationTime: Date.now(),
          emailVerified: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as AuthUser,
      });
      vi.mocked(queryMock.unique).mockResolvedValue({
        _id: "u1" as unknown as Id<"profiles">,
        userId: "u1",
      });
      const result = await getLotBidsHandler(mockCtx, {
        lotId: "a1" as Id<"lots">,
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.page[0].bidderName).toBe("Anonymous");
    });

    it("should fallback to Anonymous if bidderName is missing from map (line 564)", async () => {
      vi.mocked(queryMock.paginate).mockResolvedValue({
        page: [{ _id: "b1", bidderId: "u1", lotId: "a1" }],
        isDone: true,
        continueCursor: "",
      });
      vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
        userId: "admin1",
        profile: { role: "admin" } as unknown as Doc<"profiles">,
        authUser: {
          _id: "admin1",
          userId: "admin1",
          name: "Admin User",
          _creationTime: Date.now(),
          emailVerified: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        } as AuthUser,
      });
      vi.mocked(queryMock.unique).mockResolvedValue({
        _id: "u1" as unknown as Id<"profiles">,
        userId: "u1",
        name: "Real Name",
      });

      const mapGetSpy = vi
        .spyOn(Map.prototype, "get")
        .mockReturnValue(undefined);

      try {
        const result = await getLotBidsHandler(mockCtx, {
          lotId: "a1" as Id<"lots">,
          paginationOpts: { numItems: 10, cursor: null },
        });

        expect(result.page[0].bidderName).toBe("Anonymous");
      } finally {
        mapGetSpy.mockRestore();
      }
    });
  });

  describe("CalculateUserBidStats additional branches", () => {
    it("should handle multiple bids and update highest bid/timestamp", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockReturnValue("u1");
      const bids = [
        {
          lotId: "a1",
          bidderId: "u1",
          amount: 100,
          timestamp: 100,
          status: "placed",
        },
        {
          lotId: "a1",
          bidderId: "u1",
          amount: 150,
          timestamp: 50,
          status: "placed",
        },
        {
          lotId: "a1",
          bidderId: "u1",
          amount: 50,
          timestamp: 150,
          status: "placed",
        },
      ];
      // The bid window is read with .take(), the per-lot stats with .collect().
      vi.mocked(queryMock.take).mockResolvedValue(bids);
      vi.mocked(queryMock.collect).mockResolvedValue(bids);
      vi.mocked(dbGetMock).mockResolvedValue({
        _id: "a1" as Id<"lots">,
        status: "assigned",
        currentPrice: 150,
        winnerId: "u1",
      });

      const result = await getMyBidsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.page[0].myHighestBid).toBe(150);
      expect(result.page[0].lastBidTimestamp).toBe(150);
    });

    it("should handle null auction in calculateUserBidStats loop", async () => {
      vi.mocked(auth.getAuthUser).mockResolvedValue({
        _id: "u1",
        userId: "u1",
        name: "Test User",
        _creationTime: Date.now(),
        emailVerified: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as unknown as Awaited<ReturnType<typeof auth.getAuthUser>>);
      vi.mocked(auth.resolveUserId).mockReturnValue("u1");
      vi.mocked(queryMock.collect).mockResolvedValue([
        {
          lotId: "a1",
          bidderId: "u1",
          amount: 100,
          timestamp: 100,
          status: "placed",
        },
      ]);
      vi.mocked(dbGetMock).mockResolvedValue(null);

      const result = await getMyBidsHandler(mockCtx, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(result.page).toHaveLength(0);
    });
  });

  describe("Catch blocks for non-Unauthenticated errors", () => {
    it("getMyListingsStatsHandler rethrows non-Unauthenticated error", async () => {
      const { getMyListingsStatsHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockRejectedValue(
        new Error("Database error")
      );
      await expect(getMyListingsStatsHandler(mockCtx)).rejects.toThrow(
        "Database error"
      );
    });

    it("getMyBidsCountHandler rethrows non-Unauthenticated error", async () => {
      const { getMyBidsCountHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockRejectedValue(
        new Error("Database error")
      );
      await expect(getMyBidsCountHandler(mockCtx)).rejects.toThrow(
        "Database error"
      );
    });

    it("getMyListingsCountHandler rethrows non-Unauthenticated error", async () => {
      const { getMyListingsCountHandler: dynGetMyListingsCountHandler } =
        await import("./queries");
      vi.mocked(auth.getAuthUser).mockRejectedValue(
        new Error("Database error")
      );
      await expect(dynGetMyListingsCountHandler(mockCtx, {})).rejects.toThrow(
        "Database error"
      );
    });

    it("getMyListingsHandler rethrows non-Unauthenticated error", async () => {
      const { getMyListingsHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockRejectedValue(
        new Error("Database error")
      );
      await expect(
        getMyListingsHandler(mockCtx, {
          paginationOpts: { numItems: 10, cursor: null },
        })
      ).rejects.toThrow("Database error");
    });

    it("getMyBidsStatsHandler rethrows non-Unauthenticated error", async () => {
      const { getMyBidsStatsHandler } = await import("./queries");
      vi.mocked(auth.getAuthUser).mockRejectedValue(
        new Error("Database error")
      );
      await expect(getMyBidsStatsHandler(mockCtx)).rejects.toThrow(
        "Database error"
      );
    });
  });
});
