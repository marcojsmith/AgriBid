import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

import { getMyListingsStatsHandler } from "./listings";
import { getAuthenticatedUserId } from "./shared";
import type * as sharedModule from "./shared";
import { countUpTo } from "../../admin_utils";
import type { QueryCtx } from "../../_generated/server";

vi.mock("../../_generated/server", () => ({
  query: vi.fn((q: unknown) => q),
  mutation: vi.fn((m: unknown) => m),
  internalMutation: vi.fn((m: unknown) => m),
}));

vi.mock("./shared", async (importOriginal) => {
  const actual = await importOriginal<typeof sharedModule>();
  return {
    ...actual,
    getAuthenticatedUserId: vi.fn(),
  };
});

vi.mock("../../admin_utils", () => ({
  countUpTo: vi.fn(),
}));

/** Chainable stand-in for the index range Convex hands to `withIndex`. */
interface MockIndexBuilder {
  eq: Mock;
  gte: Mock;
  lte: Mock;
}

interface QueryChain {
  withIndex: Mock;
  filter: Mock;
  collect: Mock;
  paginate: Mock;
  indexBuilder: MockIndexBuilder;
}

interface PaginatedResult {
  page: Record<string, unknown>[];
  isDone: boolean;
  continueCursor: string;
}

/**
 * Builds a chainable mock for `ctx.db.query(...)`. `withIndex` runs the index
 * callback production code supplies so the predicates are actually executed.
 * @param collected - Rows returned by `collect()`.
 * @param paginated - Result returned by `paginate()`.
 * @returns A mock query chain whose methods return themselves.
 */
function makeQueryChain(
  collected: Record<string, unknown>[] = [],
  paginated: PaginatedResult = {
    page: [],
    isDone: true,
    continueCursor: "",
  }
): QueryChain {
  const indexBuilder: MockIndexBuilder = {
    eq: vi.fn(),
    gte: vi.fn(),
    lte: vi.fn(),
  };
  indexBuilder.eq.mockReturnValue(indexBuilder);
  indexBuilder.gte.mockReturnValue(indexBuilder);
  indexBuilder.lte.mockReturnValue(indexBuilder);

  const chain = {
    withIndex: vi.fn(),
    filter: vi.fn(),
    collect: vi.fn().mockResolvedValue(collected) as Mock,
    paginate: vi.fn().mockResolvedValue(paginated) as Mock,
    indexBuilder,
  };
  chain.withIndex.mockImplementation(
    (_index: string, cb?: (q: MockIndexBuilder) => unknown) => {
      if (cb) cb(indexBuilder);
      return chain;
    }
  );
  chain.filter.mockReturnValue(chain);
  return chain;
}

/**
 * Builds a query context with a single configurable `lots` query chain.
 * @param chain - The query chain to return from `ctx.db.query`.
 * @returns A mock query context.
 */
function makeCtx(chain: QueryChain): QueryCtx {
  return {
    db: {
      query: vi.fn().mockReturnValue(chain),
    },
  } as unknown as QueryCtx;
}

describe("listings queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getMyListingsStatsHandler", () => {
    it("buckets listings by status, combining approved+assigned as active", async () => {
      vi.mocked(getAuthenticatedUserId).mockResolvedValue("seller1");
      // One count per status, in the handler's order: draft, pending_review,
      // approved, assigned, under_consideration, sold, unsold, rejected.
      for (const count of [1, 2, 3, 4, 5, 6, 7, 8]) {
        vi.mocked(countUpTo).mockResolvedValueOnce({ count, capped: false });
      }
      const chain = makeQueryChain();

      const result = await getMyListingsStatsHandler(makeCtx(chain));

      expect(result).toEqual({
        all: 36,
        draft: 1,
        pending_review: 2,
        active: 7,
        under_consideration: 5,
        sold: 6,
        unsold: 7,
        rejected: 8,
      });
    });

    it("returns zeroed stats when unauthenticated", async () => {
      vi.mocked(getAuthenticatedUserId).mockResolvedValue(null);
      const chain = makeQueryChain();

      const result = await getMyListingsStatsHandler(makeCtx(chain));

      expect(result).toEqual({
        all: 0,
        draft: 0,
        pending_review: 0,
        active: 0,
        under_consideration: 0,
        sold: 0,
        unsold: 0,
        rejected: 0,
      });
      expect(chain.collect).not.toHaveBeenCalled();
    });

    it("counts each status through the seller-status index, bounded", async () => {
      vi.mocked(getAuthenticatedUserId).mockResolvedValue("seller1");
      vi.mocked(countUpTo).mockResolvedValue({ count: 0, capped: false });
      const chain = makeQueryChain();

      await getMyListingsStatsHandler(makeCtx(chain));

      expect(chain.withIndex).toHaveBeenCalledTimes(8);
      expect(chain.withIndex).toHaveBeenCalledWith(
        "by_seller_status",
        expect.any(Function)
      );
      expect(chain.indexBuilder.eq).toHaveBeenCalledWith("sellerId", "seller1");
      expect(chain.indexBuilder.eq).toHaveBeenCalledWith("status", "assigned");
      expect(vi.mocked(countUpTo).mock.calls[0]?.[1]).toBe(1000);
      expect(chain.collect).not.toHaveBeenCalled();
    });
  });
});
