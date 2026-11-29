import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { v } from "convex/values";

import * as auth from "../lib/auth";
import {
  getActiveLotsHandler,
  getLotBidsHandler,
  getMyBidsHandler,
} from "./queries";
import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

vi.mock("../_generated/server", () => ({
  query: vi.fn((q: unknown) => q),
  mutation: vi.fn((m: unknown) => m),
}));

vi.mock("../lib/auth", () => ({
  getAuthUser: vi.fn(),
  requireAuth: vi.fn(),
  resolveUserId: vi.fn(),
  requireAdmin: vi.fn(),
  getAuthenticatedProfile: vi.fn(),
}));

vi.mock("./helpers", () => {
  return {
    toLotSummary: vi.fn((_ctx: unknown, a: Doc<"lots">) =>
      Promise.resolve({ _id: a._id, title: a.title, status: a.status })
    ),
    toLotSummaries: vi.fn((_ctx: unknown, lots: Doc<"lots">[]) =>
      Promise.resolve(
        lots.map((a) => ({ _id: a._id, title: a.title, status: a.status }))
      )
    ),
    toOwnerLotSummaries: vi.fn((_ctx: unknown, lots: Doc<"lots">[]) =>
      Promise.resolve(
        lots.map((a) => ({ _id: a._id, title: a.title, status: a.status }))
      )
    ),
    OwnerLotSummaryValidator: v.any(),
    LotSummaryValidator: v.object({
      _id: v.string(),
      title: v.string(),
      status: v.string(),
    }),
    LotDetailValidator: v.any(),
    BidValidator: v.any(),
  };
});

vi.mock("../admin_utils", () => ({
  countQuery: vi.fn().mockResolvedValue(10),
  countUpTo: vi.fn().mockResolvedValue({ count: 10, capped: false }),
}));

interface MockQuery {
  withIndex: Mock;
  withSearchIndex: Mock;
  filter: Mock;
  order: Mock;
  take: Mock;
  collect: Mock;
  paginate: Mock;
  unique: Mock;
  [Symbol.asyncIterator]: Mock;
}

// Ensure mock matches the generic context layout without extending QueryCtx
// since internal types clash. We cast this to QueryCtx when calling handlers.
interface MockQueryCtx {
  db: {
    query: Mock;
    get: Mock;
    system: unknown;
    normalizeId: unknown;
  };
  auth: {
    getUserIdentity: Mock;
  };
  storage: unknown;
}

describe("Queries Extra Coverage", () => {
  let mockCtx: MockQueryCtx;
  let queryMock: MockQuery;

  beforeEach(() => {
    vi.clearAllMocks();
    queryMock = {
      withIndex: vi.fn().mockReturnThis(),
      withSearchIndex: vi.fn().mockReturnThis(),
      filter: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      take: vi.fn().mockReturnThis(),
      collect: vi.fn().mockResolvedValue([]),
      paginate: vi.fn().mockReturnThis(),
      unique: vi.fn().mockResolvedValue(null),
      [Symbol.asyncIterator]: vi.fn(() => {
        let index = 0;
        let items: unknown[] = [];
        let initialized = false;
        return {
          next: async () => {
            if (!initialized) {
              const collectFn = queryMock.collect as unknown;
              items = await (collectFn as () => Promise<unknown[]>)();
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
    mockCtx = {
      db: {
        query: vi.fn(() => queryMock),
        get: vi.fn(),
        system: {},
        normalizeId: vi.fn(),
      },
      auth: {
        getUserIdentity: vi.fn(),
      },
      storage: {},
    };
  });

  it("hits line 294: getBaseQuery default branch when statuses.length !== 1", async () => {
    queryMock.paginate.mockResolvedValue({
      page: [],
      isDone: true,
      continueCursor: "",
    });
    await getActiveLotsHandler(mockCtx as unknown as QueryCtx, {
      paginationOpts: { numItems: 10, cursor: null },
      statusFilter: "all",
    });
    expect(queryMock.order).toHaveBeenCalledWith("desc");
  });

  it("hits line 341: toLotSummary inside search block", async () => {
    queryMock.take.mockResolvedValue([
      {
        _id: "a1",
        title: "tractor",
        status: "assigned",
        currentPrice: 100,
        make: "m",
        model: "m",
        year: 2020,
        auctionId: "auction1",
      },
    ]);
    vi.mocked(mockCtx.db.get).mockResolvedValue({
      startTime: 0,
      endTime: Date.now() + 100_000,
      status: "published",
    });
    const result = await getActiveLotsHandler(mockCtx as unknown as QueryCtx, {
      paginationOpts: { numItems: 10, cursor: null },
      search: "tractor",
    });
    expect(result.page).toHaveLength(1);
    expect(result.page[0].title).toBe("tractor");
  });

  it("hits line 369: toLotSummary inside standard block", async () => {
    queryMock.take.mockResolvedValue([
      {
        _id: "a1",
        title: "tractor",
        status: "assigned",
        make: "m",
        model: "m",
        year: 2020,
        auctionId: "auction1",
      },
    ]);
    vi.mocked(mockCtx.db.get).mockResolvedValue({
      startTime: 0,
      endTime: Date.now() + 100_000,
      status: "published",
    });
    const result = await getActiveLotsHandler(mockCtx as unknown as QueryCtx, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(result.page).toHaveLength(1);
  });

  it("hits line 543: Anonymous bidder when user not found in getLotBidsHandler", async () => {
    queryMock.paginate.mockResolvedValue({
      page: [
        {
          _id: "b1",
          lotId: "a1",
          bidderId: "user_not_found_123",
          amount: 100,
          timestamp: 100,
        },
      ],
      isDone: true,
      continueCursor: "",
    });
    vi.mocked(mockCtx.db.get).mockResolvedValue({
      sellerId: "seller",
    });
    vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
      profile: { role: "admin" },
      authUser: { _id: "auth_admin" },
    } as unknown as Awaited<ReturnType<typeof auth.getAuthenticatedProfile>>);
    vi.mocked(queryMock.unique).mockResolvedValue(null);

    const result = await getLotBidsHandler(mockCtx as unknown as QueryCtx, {
      lotId: "a1" as Id<"lots">,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(result.page[0].bidderName).toBe("Anonymous");
  });

  it("hits lines 976-978: Pagination with valid cursor in getMyBidsHandler", async () => {
    vi.mocked(auth.getAuthUser).mockResolvedValue({
      _id: "u1",
      userId: "u1",
      name: "u1",
    });
    vi.mocked(auth.resolveUserId).mockReturnValue("u1");

    // mock bids and lots to have something to paginate. The bid window is read
    // with .take(), the per-lot stats with .collect(). A timestamp-only cursor of
    // 200 leaves the lot bid at 50 unconsumed, so "recent" hands it back.
    const bids = [{ lotId: "a1", amount: 100, bidderId: "u1", timestamp: 50 }];
    queryMock.take.mockResolvedValue(bids);
    queryMock.collect.mockResolvedValue(bids);
    vi.mocked(mockCtx.db.get).mockImplementation(
      (_table: unknown, id: unknown) => {
        return {
          _id: id,
          status: "assigned",
          currentPrice: id === "a1" ? 100 : 200,
          winnerId: "u1",
          title: id,
        } as unknown as Doc<"lots">;
      }
    );

    const result = await getMyBidsHandler(mockCtx as unknown as QueryCtx, {
      paginationOpts: { numItems: 1, cursor: "200" },
    });

    expect(result.page).toHaveLength(1);
    expect(result.page[0].title).toBe("a1");
    expect(result.isDone).toBe(true);
  });

  it("hits lines 976-978: Pagination with out of bounds cursor in getMyBidsHandler", async () => {
    vi.mocked(auth.getAuthUser).mockResolvedValue({
      _id: "u1",
      userId: "u1",
      name: "u1",
    });
    vi.mocked(auth.resolveUserId).mockReturnValue("u1");

    // A cursor at the lot's own bid timestamp means that bid was already
    // consumed, so the lot is not listed again.
    const bids = [{ lotId: "a1", amount: 100, bidderId: "u1", timestamp: 100 }];
    queryMock.take.mockResolvedValue(bids);
    queryMock.collect.mockResolvedValue(bids);
    vi.mocked(mockCtx.db.get).mockResolvedValue({
      _id: "a1",
      status: "assigned",
      currentPrice: 100,
      winnerId: "u1",
      title: "a1",
    });

    const result = await getMyBidsHandler(mockCtx as unknown as QueryCtx, {
      paginationOpts: { numItems: 1, cursor: "100" },
    });

    expect(result.page).toHaveLength(0);
    expect(result.isDone).toBe(true);
  });
});
