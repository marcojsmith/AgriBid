import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  getActiveLotsHandler,
  getActiveMakesHandler,
  getLotByIdHandler,
} from "./browse";
import * as auth from "../../lib/auth";
import * as helpers from "../helpers";
import { BROWSE_MAX_ROWS_READ, MAX_RESULTS_CAP } from "../../constants";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

vi.mock("../../_generated/server", () => ({
  query: vi.fn((query: unknown) => query),
  mutation: vi.fn((mutation: unknown) => mutation),
  internalQuery: vi.fn((query: unknown) => query),
  internalMutation: vi.fn((mutation: unknown) => mutation),
}));

vi.mock("../../lib/auth", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getAuthenticatedProfile: vi.fn(),
}));

vi.mock("../helpers", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toLotSummaries: vi.fn(async (_ctx: unknown, lots: Doc<"lots">[]) => lots),
  toLotDetail: vi.fn(async (_ctx: unknown, lot: Doc<"lots">) => lot),
}));

/**
 * Chainable stand-in for the Convex index-range builder. It records every call
 * so tests can assert which index/constraints were used.
 *
 * @returns The recording index-range double
 */
function createIndexBuilderStub() {
  const builder = {
    eq: vi.fn(() => builder),
    neq: vi.fn(() => builder),
    gt: vi.fn(() => builder),
    gte: vi.fn(() => builder),
    lt: vi.fn(() => builder),
    lte: vi.fn(() => builder),
    search: vi.fn(() => builder),
  };
  return builder;
}

/**
 * Chainable stand-in for the Convex expression builder used inside `filter`.
 *
 * @returns The recording filter-expression double
 */
function createFilterBuilderStub() {
  const builder = {
    field: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    neq: vi.fn(() => builder),
    gt: vi.fn(() => builder),
    gte: vi.fn(() => builder),
    lte: vi.fn(() => builder),
    or: vi.fn(() => builder),
    and: vi.fn(() => builder),
  };
  return builder;
}

interface FakeQuery {
  [Symbol.asyncIterator]: () => {
    next: () => Promise<{ done: boolean; value: unknown }>;
  };
  withIndex: ReturnType<typeof vi.fn>;
  withSearchIndex: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  filter: ReturnType<typeof vi.fn>;
  take: ReturnType<typeof vi.fn>;
  paginate: ReturnType<typeof vi.fn>;
  collect: ReturnType<typeof vi.fn>;
  count: ReturnType<typeof vi.fn>;
  indexBuilder: ReturnType<typeof createIndexBuilderStub>;
  filterBuilder: ReturnType<typeof createFilterBuilderStub>;
}

/**
 * Minimal in-memory query builder that runs the index/filter callbacks so the
 * branches inside those callbacks are exercised, but does not evaluate the
 * constraints (row selection is controlled by the rows passed in).
 *
 * @param rows - Documents every terminal method resolves with
 * @returns The query double plus its recorded builders
 */
function createFakeQuery(rows: Doc<"lots">[]): FakeQuery {
  const indexBuilder = createIndexBuilderStub();
  const filterBuilder = createFilterBuilderStub();
  const query = {
    withIndex: vi.fn((_name: string, cb?: (q: unknown) => unknown) => {
      if (cb) cb(indexBuilder);
      return query;
    }),
    withSearchIndex: vi.fn((_name: string, cb?: (q: unknown) => unknown) => {
      if (cb) cb(indexBuilder);
      return query;
    }),
    order: vi.fn(() => query),
    filter: vi.fn((cb?: (q: unknown) => unknown) => {
      if (cb) cb(filterBuilder);
      return query;
    }),
    take: vi.fn(async (count: number) => rows.slice(0, count)),
    paginate: vi.fn(async () => ({
      page: rows,
      isDone: true,
      continueCursor: "",
    })),
    collect: vi.fn(async () => rows),
    // Read for an ended sale's later closes: it has none.
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.resolve({ done: true, value: undefined }),
    }),
    count: vi.fn(async () => rows.length),
    indexBuilder,
    filterBuilder,
  };
  return query;
}

/**
 * Minimal QueryCtx double for browse queries: a single lots table plus explicit
 * auction/category lookups.
 *
 * @param options - Fixture rows for the fake tables
 * @param options.lots - Lots the fake `lots` table returns
 * @param options.auctions - Auctions keyed by id for `db.get`
 * @returns The context double plus its `lots` query double
 */
function createBrowseCtx(
  options: {
    lots?: Doc<"lots">[];
    auctions?: Record<string, Doc<"auctions">>;
  } = {}
) {
  const { lots = [], auctions = {} } = options;
  const lotsQuery = createFakeQuery(lots);
  return {
    lotsQuery,
    ctx: {
      db: {
        // The draft-sale read finds none; every other read is of lots.
        // The sale reads: the published sales.
        query: vi.fn((table: string) =>
          table === "auctions"
            ? createFakeQuery(
                Object.values(auctions).filter(
                  (sale) => sale.status === "published"
                ) as unknown as Doc<"lots">[]
              )
            : lotsQuery
        ),
        get: vi.fn(async (_table: string, id: string) => {
          if (id in auctions) return auctions[id];
          return lots.find((lot) => lot._id === id) ?? null;
        }),
      },
      storage: { getUrl: vi.fn(async () => null) },
    },
  };
}

const NOW = Date.now();

/**
 * Loose override shape for {@link makeLiveLot}: ids are plain strings in
 * fixtures, which the helper casts back to the branded `Id` types.
 */
type LotOverrides = Partial<Omit<Doc<"lots">, "_id" | "auctionId">> & {
  _id?: string;
  auctionId?: string;
};

/**
 * Loose override shape for {@link makePublishedAuction}.
 */
type AuctionOverrides = Partial<Omit<Doc<"auctions">, "_id">> & {
  _id?: string;
};

/**
 * Builds an `assigned` lot that is live inside its parent auction window.
 *
 * @param overrides - Fields to override on the default lot
 * @returns The lot document
 */
function makeLiveLot(overrides: LotOverrides = {}): Doc<"lots"> {
  return {
    _id: "lot1",
    _creationTime: NOW,
    title: "John Deere 8R",
    make: "John Deere",
    model: "8R",
    year: 2020,
    operatingHours: 1000,
    location: "ZA",
    status: "assigned",
    sellerId: "seller1",
    currentPrice: 100000,
    startingPrice: 50000,
    reservePrice: 60000,
    minIncrement: 1000,
    auctionId: "auction1",
    ...overrides,
  } as unknown as Doc<"lots">;
}

/**
 * Builds a published auction whose window currently spans `now`.
 *
 * @param overrides - Fields to override on the default auction
 * @returns The auction document
 */
function makePublishedAuction(
  overrides: AuctionOverrides = {}
): Doc<"auctions"> {
  return {
    _id: "auction1",
    _creationTime: NOW,
    title: "Winter Auction",
    status: "published",
    startTime: NOW - 60_000,
    endTime: NOW + 60_000,
    ...overrides,
  } as unknown as Doc<"auctions">;
}

describe("getActiveLotsHandler", () => {
  const paginationOpts = { numItems: 10, cursor: null } as const;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns an empty page when the scoped auction does not exist", async () => {
    const { ctx } = createBrowseCtx();

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      auctionId: "missing-auction" as Id<"auctions">,
    });

    expect(result).toEqual({
      page: [],
      isDone: true,
      continueCursor: "",
      totalCount: 0,
    });
  });

  it("returns an empty page when the scoped auction is still a draft", async () => {
    const { ctx } = createBrowseCtx({
      auctions: {
        auction1: makePublishedAuction({
          _id: "auction1",
          status: "draft",
        }),
      },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      auctionId: "auction1" as Id<"auctions">,
    });

    expect(result.page).toEqual([]);
    expect(result.totalCount).toBe(0);
    expect(result.isDone).toBe(true);
  });

  it("uses the by_status index and keeps only lots inside a live auction window", async () => {
    const live = makeLiveLot({ _id: "live" });
    const notYetStarted = makeLiveLot({
      _id: "future",
      auctionId: "auction2",
    });
    const soldStatus = makeLiveLot({ _id: "sold-status", status: "sold" });
    const { ctx, lotsQuery } = createBrowseCtx({
      lots: [live, notYetStarted, soldStatus],
      auctions: {
        auction1: makePublishedAuction({ _id: "auction1" }),
        auction2: makePublishedAuction({
          _id: "auction2",
          startTime: Date.now() + 600_000,
          endTime: Date.now() + 1_200_000,
        }),
      },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
    });

    expect(lotsQuery.withIndex).toHaveBeenCalledWith(
      "by_status",
      expect.any(Function)
    );
    expect(lotsQuery.indexBuilder.eq).toHaveBeenCalledWith(
      "status",
      "assigned"
    );
    expect(lotsQuery.take).toHaveBeenCalledWith(MAX_RESULTS_CAP + 1);
    expect(result.page.map((lot) => lot._id)).toEqual(["live"]);
    expect(result.totalCount).toBe(1);
    expect(result.isDone).toBe(true);
    // Stamped with the time the list started.
    expect(result.continueCursor).toMatch(/^@\d+:$/);
  });

  it("prefers extendedEndTime over the auction end time when checking liveness", async () => {
    const lot = makeLiveLot({
      _id: "extended",
      extendedEndTime: Date.now() - 1,
    });
    const { ctx } = createBrowseCtx({
      lots: [lot],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
    });

    expect(result.page).toEqual([]);
    expect(result.totalCount).toBe(0);
  });

  it("excludes lots whose parent auction is not published", async () => {
    const lot = makeLiveLot({ _id: "draft-parent" });
    const { ctx } = createBrowseCtx({
      lots: [lot],
      auctions: {
        auction1: makePublishedAuction({
          _id: "auction1",
          status: "draft",
        }),
      },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
    });

    expect(result.totalCount).toBe(0);
  });

  it("excludes assigned lots that are missing an auctionId", async () => {
    const lot = makeLiveLot({ _id: "orphan", auctionId: undefined });
    const { ctx } = createBrowseCtx({ lots: [lot] });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
    });

    expect(result.totalCount).toBe(0);
  });

  it("pages search results by offset", async () => {
    const lots = [
      makeLiveLot({ _id: "l1" }),
      makeLiveLot({ _id: "l2" }),
      makeLiveLot({ _id: "l3" }),
    ];
    const { ctx } = createBrowseCtx({
      lots,
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });

    const firstPage = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts: { numItems: 2, cursor: null },
      search: "deere",
    });

    expect(firstPage.page.map((lot) => lot._id)).toEqual(["l1", "l2"]);
    expect(firstPage.isDone).toBe(false);
    expect(firstPage.continueCursor).toBe("2");

    const secondPage = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts: { numItems: 2, cursor: firstPage.continueCursor },
      search: "deere",
    });

    expect(secondPage.page.map((lot) => lot._id)).toEqual(["l3"]);
    expect(secondPage.isDone).toBe(true);
    expect(secondPage.continueCursor).toBe("");
  });

  it("caps totalCount at 1000+ when more lots match than the results cap", async () => {
    const lots = Array.from({ length: MAX_RESULTS_CAP + 1 }, (_, index) =>
      makeLiveLot({ _id: `l${String(index)}` })
    );
    const { ctx } = createBrowseCtx({
      lots,
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts: { numItems: 5, cursor: null },
      search: "deere",
    });

    expect(result.totalCount).toBe("1000+");
    expect(result.page).toHaveLength(5);
  });

  it("applies make, year, price and hours filters in memory", async () => {
    const matching = makeLiveLot({ _id: "match" });
    const wrongMake = makeLiveLot({ _id: "wrong-make", make: "Claas" });
    const tooOld = makeLiveLot({ _id: "too-old", year: 1990 });
    const tooNew = makeLiveLot({ _id: "too-new", year: 2030 });
    const tooCheap = makeLiveLot({ _id: "too-cheap", currentPrice: 10 });
    const tooDear = makeLiveLot({ _id: "too-dear", currentPrice: 9_000_000 });
    const tooManyHours = makeLiveLot({
      _id: "too-many-hours",
      operatingHours: 9000,
    });
    const { ctx, lotsQuery } = createBrowseCtx({
      lots: [
        matching,
        wrongMake,
        tooOld,
        tooNew,
        tooCheap,
        tooDear,
        tooManyHours,
      ],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      search: "deere",
      make: "John Deere",
      minYear: 2015,
      maxYear: 2025,
      minPrice: 1000,
      maxPrice: 5_000_000,
      maxHours: 5000,
    });

    expect(result.page.map((lot) => lot._id)).toEqual(["match"]);
    expect(lotsQuery.indexBuilder.eq).toHaveBeenCalledWith(
      "make",
      "John Deere"
    );
    expect(lotsQuery.filterBuilder.gte).toHaveBeenCalled();
    expect(lotsQuery.filterBuilder.lte).toHaveBeenCalled();
  });

  it("drops lots that belong to a different auction when scoped by auctionId", async () => {
    const mine = makeLiveLot({ _id: "mine" });
    const theirs = makeLiveLot({ _id: "theirs", auctionId: "auction2" });
    const { ctx, lotsQuery } = createBrowseCtx({
      lots: [mine, theirs],
      auctions: {
        auction1: makePublishedAuction({ _id: "auction1" }),
        auction2: makePublishedAuction({ _id: "auction2" }),
      },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      auctionId: "auction1" as Id<"auctions">,
    });

    expect(lotsQuery.withIndex).toHaveBeenCalledWith(
      "by_auctionId",
      expect.any(Function)
    );
    expect(lotsQuery.filterBuilder.eq).toHaveBeenCalledWith(
      expect.anything(),
      "assigned"
    );
    expect(result.page.map((lot) => lot._id)).toEqual(["mine"]);
  });

  it("uses the search_title index with a status filter for active searches", async () => {
    const lot = makeLiveLot({ _id: "search-hit" });
    const { ctx, lotsQuery } = createBrowseCtx({
      lots: [lot],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      search: "tractor",
    });

    expect(lotsQuery.withSearchIndex).toHaveBeenCalledWith(
      "search_title",
      expect.any(Function)
    );
    expect(lotsQuery.indexBuilder.search).toHaveBeenCalledWith(
      "title",
      "tractor"
    );
    expect(result.page.map((entry) => entry._id)).toEqual(["search-hit"]);
  });

  it("uses the simple search index when searching every status", async () => {
    const lot = makeLiveLot({ _id: "closed-hit", status: "unsold" });
    const { ctx, lotsQuery } = createBrowseCtx({
      lots: [lot],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      search: "baler",
      statusFilter: "all",
    });

    expect(lotsQuery.withSearchIndex).toHaveBeenCalledWith(
      "search_title_simple",
      expect.any(Function)
    );
    expect(result.page.map((entry) => entry._id)).toEqual(["closed-hit"]);
  });

  // Convex caps the hits it looks at before `.filter`, so a status left out of
  // the index would let non-public lots use up the cap.
  it.each([
    ["active", ["assigned"]],
    ["closed", ["under_consideration", "sold", "unsold"]],
    ["all", ["assigned", "under_consideration", "sold", "unsold"]],
  ] as const)(
    "filters the %s text search by each public status in the index",
    async (statusFilter, statuses) => {
      const { ctx, lotsQuery } = createBrowseCtx();

      await getActiveLotsHandler(ctx as unknown as QueryCtx, {
        paginationOpts,
        search: "loader",
        statusFilter,
      });

      const textSearches = lotsQuery.withSearchIndex.mock.calls.filter(
        (call: unknown[]) => call[0] === "search_text"
      );
      expect(textSearches).toHaveLength(statuses.length);
      // Each search's own builder, so a title search's filter cannot stand in.
      textSearches.forEach((call: unknown[], i) => {
        const builder = createIndexBuilderStub();
        (call[1] as (q: unknown) => unknown)(builder);
        expect(builder.eq).toHaveBeenCalledWith("status", statuses[i]);
      });
    }
  );

  it("wraps the split cursors in the list's start time", async () => {
    const { ctx, lotsQuery } = createBrowseCtx({
      auctions: { auction1: makePublishedAuction() },
    });
    lotsQuery.paginate.mockResolvedValue({
      page: [],
      isDone: false,
      continueCursor: "next",
      pageStatus: "SplitRequired",
      splitCursor: "middle",
    });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts: {
        numItems: 10,
        cursor: null,
        endCursor: `@${String(NOW)}:end`,
      },
    });

    expect(lotsQuery.paginate).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: null, endCursor: "end" })
    );
    expect(result).toMatchObject({
      continueCursor: `@${String(NOW)}:next`,
      splitCursor: `@${String(NOW)}:middle`,
    });
  });

  // The first page has no cursor to hold its time, so inside a closing window
  // its filter must be the same at every re-run.
  it.each([
    ["without a gap, one lot extended", {}],
    ["closing one lot at a time", { lotCloseGapSeconds: 60 }],
  ])("builds the same first page later: %s", async (_name, sale) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { ctx, lotsQuery } = createBrowseCtx({
      auctions: {
        auction1: makePublishedAuction({ endTime: NOW - 1000, ...sale }),
      },
    });
    // The sale's furthest close, however often it is asked.
    lotsQuery[Symbol.asyncIterator] = () => {
      let done = false;
      return {
        next: () => {
          const result = done
            ? { done: true, value: undefined }
            : {
                done: false,
                value: { lotNumber: 100, extendedEndTime: NOW + 600_000 },
              };
          done = true;
          return Promise.resolve(result);
        },
      };
    };
    const ask = async () => {
      vi.clearAllMocks();
      await getActiveLotsHandler(ctx as unknown as QueryCtx, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      const { eq, gt } = lotsQuery.filterBuilder;
      return [eq.mock.calls, gt.mock.calls];
    };

    const before = await ask();
    vi.setSystemTime(NOW + 120_000);

    expect(await ask()).toEqual(before);
    vi.useRealTimers();
  });

  // A Convex cursor belongs to its filter, so a filter that moved with the
  // clock would refuse the cursor of a page read a moment earlier.
  it("asks the database the same question however late it is", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { ctx, lotsQuery } = createBrowseCtx({
      auctions: {
        auction1: makePublishedAuction({ endTime: NOW + 1000 }),
        auction2: makePublishedAuction({
          _id: "auction2",
          startTime: NOW + 1000,
          endTime: NOW + 120_000,
        }),
      },
    });
    const ask = async (cursor: string | null) => {
      vi.clearAllMocks();
      await getActiveLotsHandler(ctx as unknown as QueryCtx, {
        paginationOpts: { numItems: 10, cursor },
      });
      return lotsQuery.filterBuilder.eq.mock.calls.length;
    };

    const before = await ask(null);
    vi.setSystemTime(NOW + 60_000);
    // The cursor of a list that started at NOW.
    const after = await ask(`@${String(NOW)}:next`);

    expect(after).toBe(before);
    expect(lotsQuery.paginate).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "next" })
    );
    // A new list takes in the sale that has since started.
    await ask(null);
    expect(lotsQuery.filterBuilder.eq.mock.calls).toContainEqual([
      expect.anything(),
      "auction2",
    ]);
    vi.useRealTimers();
  });

  it("uses the make index for active status and an order/filter scan otherwise", async () => {
    const active = makeLiveLot({ _id: "active-make" });
    const activeCtx = createBrowseCtx({
      lots: [active],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });

    await getActiveLotsHandler(activeCtx.ctx as unknown as QueryCtx, {
      paginationOpts,
      make: "John Deere",
    });

    expect(activeCtx.lotsQuery.withIndex).toHaveBeenCalledWith(
      "by_status_make",
      expect.any(Function)
    );
    expect(activeCtx.lotsQuery.indexBuilder.eq).toHaveBeenCalledWith(
      "status",
      "assigned"
    );

    const closed = makeLiveLot({ _id: "closed-make", status: "sold" });
    const closedCtx = createBrowseCtx({ lots: [closed] });

    const result = await getActiveLotsHandler(
      closedCtx.ctx as unknown as QueryCtx,
      { paginationOpts, make: "John Deere", statusFilter: "closed" }
    );

    expect(closedCtx.lotsQuery.withIndex).not.toHaveBeenCalled();
    expect(closedCtx.lotsQuery.order).toHaveBeenCalledWith("desc");
    expect(closedCtx.lotsQuery.filterBuilder.eq).toHaveBeenCalledWith(
      expect.anything(),
      "John Deere"
    );
    expect(result.page.map((lot) => lot._id)).toEqual(["closed-make"]);
  });

  it("builds year range index constraints for each year filter combination", async () => {
    const lot = makeLiveLot({ _id: "year-hit" });

    const bothCtx = createBrowseCtx({
      lots: [lot],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });
    await getActiveLotsHandler(bothCtx.ctx as unknown as QueryCtx, {
      paginationOpts,
      minYear: 2010,
      maxYear: 2024,
    });
    expect(bothCtx.lotsQuery.withIndex).toHaveBeenCalledWith(
      "by_status_year",
      expect.any(Function)
    );
    expect(bothCtx.lotsQuery.indexBuilder.gte).toHaveBeenCalledWith(
      "year",
      2010
    );
    expect(bothCtx.lotsQuery.indexBuilder.lte).toHaveBeenCalledWith(
      "year",
      2024
    );

    const minOnlyCtx = createBrowseCtx({
      lots: [lot],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });
    await getActiveLotsHandler(minOnlyCtx.ctx as unknown as QueryCtx, {
      paginationOpts,
      minYear: 2010,
    });
    expect(minOnlyCtx.lotsQuery.indexBuilder.gte).toHaveBeenCalledWith(
      "year",
      2010
    );
    expect(minOnlyCtx.lotsQuery.indexBuilder.lte).not.toHaveBeenCalled();

    const maxOnlyCtx = createBrowseCtx({
      lots: [lot],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });
    await getActiveLotsHandler(maxOnlyCtx.ctx as unknown as QueryCtx, {
      paginationOpts,
      maxYear: 2024,
    });
    expect(maxOnlyCtx.lotsQuery.indexBuilder.lte).toHaveBeenCalledWith(
      "year",
      2024
    );

    const multiStatusCtx = createBrowseCtx({ lots: [lot] });
    const multiStatusResult = await getActiveLotsHandler(
      multiStatusCtx.ctx as unknown as QueryCtx,
      { paginationOpts, minYear: 2010, statusFilter: "all" }
    );
    expect(multiStatusCtx.lotsQuery.order).toHaveBeenCalledWith("desc");
    expect(multiStatusResult.totalCount).toBe(1);
  });

  it("paginates through the database for every status when no window check is needed", async () => {
    const lots = [
      makeLiveLot({ _id: "sold", status: "sold" }),
      makeLiveLot({ _id: "unsold", status: "unsold" }),
    ];
    const { ctx, lotsQuery } = createBrowseCtx({ lots });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      statusFilter: "closed",
    });

    expect(lotsQuery.paginate).toHaveBeenCalledWith({
      ...paginationOpts,
      maximumRowsRead: BROWSE_MAX_ROWS_READ,
    });
    expect(lotsQuery.order).toHaveBeenCalledWith("desc");
    expect(lotsQuery.filterBuilder.or).toHaveBeenCalled();
    expect(result.page.map((lot) => lot._id)).toEqual(["sold", "unsold"]);
    expect(result.totalCount).toBe(2);
  });

  it("caps the database total count at 1000+, reading at most cap + 1 lots", async () => {
    const many = Array.from({ length: 1500 }, (_, index) =>
      makeLiveLot({ _id: `l${String(index)}`, status: "sold" })
    );
    const { ctx, lotsQuery } = createBrowseCtx({ lots: many });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      statusFilter: "all",
    });

    expect(result.totalCount).toBe("1000+");
    expect(lotsQuery.take).toHaveBeenCalledWith(MAX_RESULTS_CAP + 1);
    expect(lotsQuery.collect).not.toHaveBeenCalled();
  });

  it("reports exactly the cap as a number, not 1000+", async () => {
    const atCap = Array.from({ length: MAX_RESULTS_CAP }, (_, index) =>
      makeLiveLot({ _id: `l${String(index)}`, status: "sold" })
    );
    const { ctx } = createBrowseCtx({ lots: atCap });

    const result = await getActiveLotsHandler(ctx as unknown as QueryCtx, {
      paginationOpts,
      statusFilter: "all",
    });

    expect(result.totalCount).toBe(MAX_RESULTS_CAP);
  });
});

describe("getActiveMakesHandler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("merges indexed active makes with legacy rows and sorts them", async () => {
    const indexed = {
      _id: "m1",
      make: "Claas",
      isActive: true,
    } as unknown as Doc<"equipmentMetadata">;
    const legacy = {
      _id: "m2",
      make: "Agrico",
    } as unknown as Doc<"equipmentMetadata">;
    const duplicate = {
      _id: "m3",
      make: "Claas",
      isActive: true,
    } as unknown as Doc<"equipmentMetadata">;

    const indexedQuery = createFakeQuery([indexed, duplicate] as never);
    const legacyQuery = createFakeQuery([legacy] as never);
    const query = vi
      .fn()
      .mockReturnValueOnce(indexedQuery)
      .mockReturnValueOnce(legacyQuery);
    const ctx = { db: { query } };

    const makes = await getActiveMakesHandler(ctx as unknown as QueryCtx);

    expect(indexedQuery.withIndex).toHaveBeenCalledWith(
      "by_isActive",
      expect.any(Function)
    );
    expect(indexedQuery.indexBuilder.eq).toHaveBeenCalledWith("isActive", true);
    expect(legacyQuery.filter).toHaveBeenCalled();
    expect(makes).toEqual(["Agrico", "Claas"]);
  });
});

describe("getLotByIdHandler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth.getAuthenticatedProfile).mockReset();
  });

  it("returns null when the lot does not exist", async () => {
    const { ctx } = createBrowseCtx();

    const result = await getLotByIdHandler(ctx as unknown as QueryCtx, {
      lotId: "nope" as Id<"lots">,
    });

    expect(result).toBeNull();
    expect(helpers.toLotDetail).not.toHaveBeenCalled();
  });

  it("returns public lots without requiring authentication", async () => {
    const lot = makeLiveLot({ _id: "public", status: "sold" });
    const { ctx } = createBrowseCtx({
      lots: [lot],
      auctions: { auction1: makePublishedAuction({ _id: "auction1" }) },
    });

    const result = await getLotByIdHandler(ctx as unknown as QueryCtx, {
      lotId: "public" as Id<"lots">,
    });

    expect(result).toEqual(lot);
    expect(auth.getAuthenticatedProfile).not.toHaveBeenCalled();
  });

  it("returns null for a private lot when the caller is anonymous", async () => {
    const lot = makeLiveLot({ _id: "private", status: "draft" });
    const { ctx } = createBrowseCtx({ lots: [lot] });
    vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue(null);

    const result = await getLotByIdHandler(ctx as unknown as QueryCtx, {
      lotId: "private" as Id<"lots">,
    });

    expect(result).toBeNull();
  });

  it("returns null for a private lot when the caller has no profile", async () => {
    const lot = makeLiveLot({ _id: "private", status: "pending_review" });
    const { ctx } = createBrowseCtx({ lots: [lot] });
    vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
      authUser: { _id: "auth1" },
      userId: "auth1",
      profile: null,
    });

    const result = await getLotByIdHandler(ctx as unknown as QueryCtx, {
      lotId: "private" as Id<"lots">,
    });

    expect(result).toBeNull();
  });

  it("allows an admin to read a private lot", async () => {
    const lot = makeLiveLot({ _id: "private", status: "draft" });
    const { ctx } = createBrowseCtx({ lots: [lot] });
    vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
      authUser: { _id: "admin1" },
      userId: "admin1",
      profile: { role: "admin" },
    } as unknown as Awaited<ReturnType<typeof auth.getAuthenticatedProfile>>);

    const result = await getLotByIdHandler(ctx as unknown as QueryCtx, {
      lotId: "private" as Id<"lots">,
    });

    expect(result).toEqual(lot);
  });

  it("allows the owner to read their own private lot", async () => {
    const lot = makeLiveLot({ _id: "private", status: "draft" });
    const { ctx } = createBrowseCtx({ lots: [lot] });
    vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
      authUser: { _id: "seller1" },
      userId: "seller1",
      profile: { role: "seller" },
    } as unknown as Awaited<ReturnType<typeof auth.getAuthenticatedProfile>>);

    const result = await getLotByIdHandler(ctx as unknown as QueryCtx, {
      lotId: "private" as Id<"lots">,
    });

    expect(result).toEqual(lot);
  });

  it("allows the owner matched by the resolved link id to read a private lot", async () => {
    const lot = makeLiveLot({
      _id: "private",
      status: "draft",
      sellerId: "link1",
    });
    const { ctx } = createBrowseCtx({ lots: [lot] });
    vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
      authUser: { _id: "auth9" },
      userId: "link1",
      profile: { role: "seller" },
    } as unknown as Awaited<ReturnType<typeof auth.getAuthenticatedProfile>>);

    const result = await getLotByIdHandler(ctx as unknown as QueryCtx, {
      lotId: "private" as Id<"lots">,
    });

    expect(result).toEqual(lot);
  });

  it("hides a private lot from a different signed-in user", async () => {
    const lot = makeLiveLot({
      _id: "private",
      status: "draft",
      sellerId: "seller1",
    });
    const { ctx } = createBrowseCtx({ lots: [lot] });
    vi.mocked(auth.getAuthenticatedProfile).mockResolvedValue({
      authUser: { _id: "other" },
      userId: "other",
      profile: { role: "buyer" },
    } as unknown as Awaited<ReturnType<typeof auth.getAuthenticatedProfile>>);

    const result = await getLotByIdHandler(ctx as unknown as QueryCtx, {
      lotId: "private" as Id<"lots">,
    });

    expect(result).toBeNull();
    expect(helpers.toLotDetail).not.toHaveBeenCalled();
  });
});
