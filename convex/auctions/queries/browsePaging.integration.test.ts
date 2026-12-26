/// <reference types="vite/client" />

/**
 * Paging and filtering of `getActiveLots` from indexes (performance P9b,
 * ADR 0046).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "../../_generated/api";
import schema from "../../schema";
import type { Doc, Id } from "../../_generated/dataModel";
import { matchesLotFilter } from "./browse";
import { BROWSE_MAX_ROWS_READ } from "../../constants";

/** See bids.paging.test.ts: the glob must cover all of `convex/`. */
const globbedModules = import.meta.glob("../../**/*.*s");
const THIS_DIR = "auctions/queries/";
const modules: Record<string, () => Promise<unknown>> = Object.fromEntries(
  Object.entries(globbedModules).map(([path, load]) => [
    path.startsWith("./") ? `../../${THIS_DIR}${path.slice(2)}` : path,
    load,
  ])
);

const NOW = 1_700_000_000_000;
const HOUR = 60 * 60 * 1000;

type TestContext = ReturnType<typeof convexTest>;
type Filters = Omit<
  (typeof api.auctions.getActiveLots)["_args"],
  "paginationOpts"
>;

let t: TestContext;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = convexTest(schema, modules);
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Inserts a sale.
 *
 * @param over - Fields to override on a sale that is open now
 * @returns The sale id
 */
async function addSale(
  over: Partial<Doc<"auctions">> = {}
): Promise<Id<"auctions">> {
  return await t.run((ctx) =>
    ctx.db.insert("auctions", {
      title: "Sale",
      status: "published",
      startTime: NOW - HOUR,
      endTime: NOW + 10 * HOUR,
      createdBy: "admin",
      createdAt: NOW,
      updatedAt: NOW,
      ...over,
    })
  );
}

/**
 * Inserts lots, in the given order.
 *
 * @param lots - Title and overrides of each
 * @returns The lot ids
 */
async function addLots(
  lots: (Partial<Doc<"lots">> & { title: string })[]
): Promise<Id<"lots">[]> {
  return await t.run(async (ctx) => {
    const ids: Id<"lots">[] = [];
    for (const over of lots) {
      ids.push(
        await ctx.db.insert("lots", {
          make: "Case",
          model: "M",
          year: 2020,
          operatingHours: 100,
          location: "Free State",
          startingPrice: 500,
          reservePrice: 0,
          currentPrice: 500,
          minIncrement: 10,
          sellerId: "seller",
          images: { additional: [] },
          status: "assigned",
          ...over,
        })
      );
    }
    return ids;
  });
}

/**
 * One page of the query.
 *
 * @param filters - Filter arguments
 * @param numItems - Page size
 * @param cursor - Page cursor
 * @returns The titles in order, and the paging fields
 */
async function page(
  filters: Filters = {},
  numItems = 50,
  cursor: string | null = null
) {
  const result = await t.query(api.auctions.getActiveLots, {
    paginationOpts: { numItems, cursor },
    ...filters,
  });
  return {
    titles: result.page.map((lot) => lot.title),
    isDone: result.isDone,
    cursor: result.continueCursor,
  };
}

/**
 * Every page of the query, joined.
 *
 * @param filters - Filter arguments
 * @param numItems - Page size
 * @returns All titles in order
 */
async function everyPage(filters: Filters = {}, numItems = 50) {
  const titles: string[] = [];
  let cursor: string | null = null;
  for (;;) {
    const next: Awaited<ReturnType<typeof page>> = await page(
      filters,
      numItems,
      cursor
    );
    titles.push(...next.titles);
    if (next.isDone) return titles;
    cursor = next.cursor;
  }
}

/**
 * Numbered titles, "L0" upward.
 *
 * @param count - How many
 * @returns The titles
 */
function names(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `L${String(i)}`);
}

describe("browsing past 1,000 lots", () => {
  it.each(["active", "all"] as const)(
    "loses none under %s, with filters",
    async (statusFilter) => {
      const auctionId = await addSale();
      await addLots(names(1005).map((title) => ({ title, auctionId })));

      for (const filters of [
        {},
        { make: "Case" },
        { minYear: 2019, maxYear: 2021 },
        { maxPrice: 600, maxHours: 200 },
        { auctionId },
      ]) {
        const titles = await everyPage({ statusFilter, ...filters }, 400);
        expect(new Set(titles).size).toBe(1005);
        expect(titles).toHaveLength(1005);
      }
    },
    30_000
  );
});

describe("active browsing", () => {
  it("keeps each ordering", async () => {
    const auctionId = await addSale();
    await addLots([
      { title: "first", auctionId, year: 2021 },
      { title: "second", auctionId, year: 2019 },
      { title: "third", auctionId, year: 2020 },
    ]);

    expect(await everyPage({}, 2)).toEqual(["third", "second", "first"]);
    expect(await everyPage({ auctionId }, 2)).toEqual([
      "third",
      "second",
      "first",
    ]);
    expect(await everyPage({ make: "Case" }, 2)).toEqual([
      "first",
      "second",
      "third",
    ]);
    expect(await everyPage({ minYear: 2000 }, 2)).toEqual([
      "second",
      "third",
      "first",
    ]);
  });

  it("shows only lots open now", async () => {
    const open = await addSale();
    const upcoming = await addSale({ startTime: NOW + HOUR });
    const draft = await addSale({ status: "draft" });
    const ended = await addSale({ endTime: NOW - HOUR });
    await addLots([
      { title: "open", auctionId: open },
      { title: "extended", auctionId: ended, extendedEndTime: NOW + HOUR },
      { title: "upcoming", auctionId: upcoming },
      { title: "draft", auctionId: draft },
      { title: "hidden", auctionId: open, hiddenByFlags: true },
      { title: "loose" },
      { title: "review", auctionId: open, status: "pending_review" },
      { title: "open too", auctionId: open },
    ]);

    expect(await everyPage({}, 2)).toEqual(["open too", "extended", "open"]);
    expect(await everyPage({ auctionId: upcoming })).toEqual([]);
  });

  it("drops an ended lot that has not been settled", async () => {
    const ended = await addSale({ endTime: NOW - 1 });
    await addLots([{ title: "ended", auctionId: ended }]);

    expect(await everyPage()).toEqual([]);
  });

  it("is empty when no sale is open", async () => {
    await addSale({ startTime: NOW + HOUR });

    expect(await page()).toMatchObject({ titles: [], isDone: true });
  });

  it("does not shift pages as lots close or are settled", async () => {
    const auctionId = await addSale({ endTime: NOW + 10 });
    const later = NOW + 10 * HOUR;
    const ids = await addLots(
      names(9).map((title, i) => ({
        title,
        auctionId,
        ...(i !== 7 && { extendedEndTime: later }),
      }))
    );
    const first = await page({}, 3);
    expect(first.titles).toEqual(["L8", "L7", "L6"]);

    // L7 closes by the clock, L8 is settled, L5 closes before its page.
    vi.setSystemTime(NOW + 20);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", ids[8], { status: "sold" });
      await ctx.db.patch("lots", ids[5], { extendedEndTime: NOW });
    });

    const rest = await page({}, 20, first.cursor);
    expect(rest.titles).toEqual(["L4", "L3", "L2", "L1", "L0"]);
  });

  it("keeps its cursor as sales start and end", async () => {
    const auctionId = await addSale({ endTime: NOW + 10 });
    const upcoming = await addSale({ startTime: NOW + 10 });
    await addLots([{ title: "later", auctionId: upcoming }]);
    await addLots(names(4).map((title) => ({ title, auctionId })));
    const first = await page({}, 2);

    vi.setSystemTime(NOW + 20);
    // The same cursor still reads on: L1 and L0 have closed, "later" is above.
    expect((await page({}, 2, first.cursor)).titles).toEqual([]);
    expect((await page({}, 10)).titles).toEqual(["later"]);
  });

  it.each(["@abc:x", "@:x", "@12", "12:x", "nonsense"])(
    "refuses the cursor %s",
    async (cursor) => {
      await addSale();
      await expect(page({}, 10, cursor)).rejects.toThrow("InvalidCursor");
    }
  );

  it("shows no unstarted lot to a cursor claiming a later time", async () => {
    const auctionId = await addSale();
    const upcoming = await addSale({ startTime: NOW + HOUR });
    await addLots([{ title: "open", auctionId }]);
    await addLots([{ title: "soon", auctionId: upcoming }]);
    const { cursor } = await page({}, 1);
    const forged = cursor.replace(/^@\d+:/, "@9999999999999:");

    for (const paginationOpts of [
      { numItems: 10, cursor: forged },
      { numItems: 10, cursor: null, endCursor: forged },
    ]) {
      const result = await t.query(api.auctions.getActiveLots, {
        paginationOpts,
      });
      expect(result.page.map((lot) => lot.title)).not.toContain("soon");
    }
  });

  it.each([{}, { auctionId: true }])(
    "does not spend pages on closed lots of an unsettled sale: %o",
    async ({ auctionId: scoped }) => {
      const auctionId = await addSale({ endTime: NOW - 10 });
      await addLots([
        { title: "extended", auctionId, extendedEndTime: NOW + 100 },
      ]);
      await addLots(names(30).map((title) => ({ title, auctionId })));

      const filters = scoped ? { auctionId } : {};
      expect((await page(filters, 10)).titles).toEqual(["extended"]);
    }
  );

  it("shows only the lots of a staggered sale still to close", async () => {
    // One lot a second: lots 1 to 21 are due, 22 to 30 are not.
    const auctionId = await addSale({
      endTime: NOW - 20_000,
      lotCloseGapSeconds: 1,
    });
    await addLots([{ title: "unnumbered", auctionId }]);
    await addLots([
      {
        title: "late bid",
        auctionId,
        lotNumber: 2,
        extendedEndTime: NOW + 100,
      },
    ]);
    await addLots(
      names(30).map((title, i) => ({ title, auctionId, lotNumber: i + 1 }))
    );

    expect(await everyPage({}, 10)).toEqual([
      ...names(30).slice(21).reverse(),
      "late bid",
    ]);
  });

  // Future read switch: populate the projection, assert order and no duplicates,
  // and exercise close-time changes between pages. The projection is dormant.
  it.skip("reaches open lots without paging through a large unsettled staggered backlog", async () => {
    const auctionId = await addSale({
      endTime: NOW - 2_500_000,
      lotCloseGapSeconds: 1,
    });
    // Newer closed lots precede the older open lots in the default ordering.
    await addLots(
      names(21).map((title, i) => ({
        title: `open-${title}`,
        auctionId,
        lotNumber: 2502 + i,
      }))
    );
    await addLots(
      names(2500).map((title, i) => ({
        title: `closed-${title}`,
        auctionId,
        lotNumber: i + 1,
      }))
    );

    const titles: string[] = [];
    let cursor: string | null = null;
    let isDone = false;
    for (let pages = 0; pages < 15 && !isDone; pages++) {
      const next: Awaited<ReturnType<typeof page>> = await page(
        { view: "card" },
        24,
        cursor
      );
      titles.push(...next.titles);
      cursor = next.cursor;
      isDone = next.isDone;
    }
    expect(isDone).toBe(true);
    expect(titles).toEqual(
      names(21)
        .map((title) => `open-${title}`)
        .reverse()
    );
    expect(new Set(titles).size).toBe(21);
  }, 30_000);

  it("does not spend pages on a fully closed staggered sale", async () => {
    const open = await addSale();
    await addLots([{ title: "open", auctionId: open }]);
    const closed = await addSale({
      endTime: NOW - HOUR,
      lotCloseGapSeconds: 1,
    });
    await addLots(
      names(30).map((title, i) => ({
        title,
        auctionId: closed,
        lotNumber: i + 1,
      }))
    );

    expect((await page({}, 10)).titles).toEqual(["open"]);
  });

  it("marks a sale once when it opens", async () => {
    const opening = await addSale({ startTime: NOW + 10, updatedAt: NOW });
    await addSale({ startTime: NOW + HOUR, updatedAt: NOW });
    const announce = () => t.mutation(internal.cronJobs.announceSaleOpenings);

    expect(await announce()).toEqual({ marked: 0 });
    vi.setSystemTime(NOW + 20);
    expect(await announce()).toEqual({ marked: 1 });
    expect(await announce()).toEqual({ marked: 0 });
    const sale = await t.run((ctx) => ctx.db.get("auctions", opening));
    expect(sale?.updatedAt).toBe(NOW + 20);
  });

  it("does not spend pages on lots of sales yet to start", async () => {
    const auctionId = await addSale();
    const upcoming = await addSale({ startTime: NOW + HOUR });
    await addLots([{ title: "open", auctionId }]);
    await addLots(names(30).map((title) => ({ title, auctionId: upcoming })));

    expect((await page({}, 10)).titles).toEqual(["open"]);
  });

  it.each([
    { statusFilter: "all" as const, make: "Fendt" },
    { statusFilter: "closed" as const, minYear: 1990, maxYear: 1990 },
  ])(
    "returns a short page, not done, past its read bound: %o",
    async (filters) => {
      const auctionId = await addSale();
      const other = await addSale();
      const wanted = {
        make: "Fendt",
        year: 1990,
        status:
          filters.statusFilter === "closed"
            ? ("sold" as const)
            : ("assigned" as const),
      };
      await addLots([{ title: "wanted", auctionId, ...wanted }]);
      // Newer rows the page reads and leaves out.
      await addLots(
        names(BROWSE_MAX_ROWS_READ + 1).map((title) => ({
          title,
          auctionId: other,
          status: wanted.status,
          hiddenByFlags: true,
        }))
      );

      const first = await page(filters, 10);
      expect(first).toMatchObject({ titles: [], isDone: false });
      expect(await everyPage(filters, 10)).toEqual(["wanted"]);
    },
    30_000
  );

  it("keeps its cursor when an admin starts a draft sale", async () => {
    const auctionId = await addSale();
    await addLots(names(4).map((title) => ({ title, auctionId })));
    const first = await page({}, 2);
    await addSale({ status: "draft" });

    expect((await page({}, 2, first.cursor)).titles).toEqual(["L1", "L0"]);
  });

  it("restarts a list whose cursor is an old page offset", async () => {
    const auctionId = await addSale();
    await addLots([{ title: "one", auctionId }]);

    await expect(page({}, 20, "48")).rejects.toThrow("InvalidCursor");
  });
});

describe("filters", () => {
  const lots = [
    { title: "plain" },
    { title: "no year", year: 0 },
    { title: "old", year: 1990 },
    { title: "no hours", operatingHours: 0 },
    { title: "worn", operatingHours: 9000 },
    { title: "dear", currentPrice: 9000 },
    { title: "other make", make: "Fendt" },
  ];
  const cases: Filters[] = [
    { minYear: 1980 },
    { maxYear: 2000 },
    { minPrice: 600 },
    { maxPrice: 600 },
    { maxHours: 500 },
    { make: "Fendt" },
  ];

  it.each(["active", "closed", "all"] as const)(
    "%s results agree with matchesLotFilter",
    async (statusFilter) => {
      const auctionId = await addSale();
      const status = statusFilter === "closed" ? "sold" : "assigned";
      await addLots(lots.map((lot) => ({ ...lot, auctionId, status })));
      const stored = await t.run((ctx) => ctx.db.query("lots").collect());

      for (const filters of cases) {
        const expected = stored
          .filter((lot) =>
            matchesLotFilter(lot, {
              ...filters,
              auctionId: undefined,
              categoryId: filters.categoryId,
            })
          )
          .map((lot) => lot.title)
          .sort();
        const found = await everyPage({ statusFilter, ...filters });
        expect([...found].sort()).toEqual(expected);
      }
    }
  );
});

describe("the card view", () => {
  it("returns only what the card shows, without a count", async () => {
    const auctionId = await addSale();
    await addLots([
      { title: "one", auctionId, description: "long", lotNumber: 4 },
    ]);

    for (const filters of [
      {},
      { search: "one" },
      { statusFilter: "all" as const },
    ]) {
      const result = await t.query(api.auctions.getActiveLots, {
        paginationOpts: { numItems: 10, cursor: null },
        view: "card",
        ...filters,
      });
      expect(result.totalCount).toBeUndefined();
      expect(Object.keys(result.page[0]).sort()).toEqual([
        "_id",
        "auctionEndTime",
        "auctionStartTime",
        "auctionStatus",
        "bids",
        "currentPrice",
        "location",
        "lotNumber",
        "make",
        "model",
        "operatingHours",
        "reserveState",
        "startingPrice",
        "status",
        "title",
        "watchers",
        "year",
      ]);
    }
  });

  it("leaves older app builds the full row and the count", async () => {
    const auctionId = await addSale();
    await addLots([{ title: "one", auctionId, description: "long" }]);

    const result = await t.query(api.auctions.getActiveLots, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(result.totalCount).toBe(1);
    expect(result.page[0]).toMatchObject({
      description: "long",
      isSeller: false,
    });
  });
});

describe("an old offset cursor on a list that is not index paged", () => {
  it("is served by search, which still pages by offset", async () => {
    const auctionId = await addSale();
    await addLots(names(3).map((title) => ({ title, auctionId })));

    expect((await page({ search: "L2" }, 20, "0")).titles).toEqual(["L2"]);
  });
});
