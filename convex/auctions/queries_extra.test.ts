import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { v } from "convex/values";

import * as auth from "../lib/auth";
import { getActiveLotsHandler, getLotBidsHandler } from "./queries";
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

/** The open sale that active pages are read from. */
const OPEN_SALE = {
  _id: "auction1",
  status: "published",
  startTime: 0,
  endTime: Date.now() + 100_000,
};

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
    queryMock.collect.mockResolvedValue([OPEN_SALE]);
    queryMock.paginate.mockResolvedValue({
      page: [
        {
          _id: "a1",
          title: "tractor",
          status: "assigned",
          make: "m",
          model: "m",
          year: 2020,
          auctionId: "auction1",
        },
      ],
      isDone: true,
      continueCursor: "",
    });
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
});
