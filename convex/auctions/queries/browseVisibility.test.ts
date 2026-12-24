/// <reference types="vite/client" />

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "../../_generated/api";
import schema from "../../schema";
import type { Doc, Id } from "../../_generated/dataModel";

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

/**
 * Inserts a sale.
 *
 * @param t - convex-test context
 * @param status - Sale status
 * @param startTime - Opening time
 * @returns The sale id
 */
async function addSale(
  t: TestContext,
  status: Doc<"auctions">["status"],
  startTime = NOW - HOUR
): Promise<Id<"auctions">> {
  return await t.run((ctx) =>
    ctx.db.insert("auctions", {
      title: `${status} sale`,
      status,
      startTime,
      endTime: NOW + 10 * HOUR,
      createdBy: "admin",
      createdAt: NOW,
      updatedAt: NOW,
    })
  );
}

/**
 * Inserts a lot titled "Tractor <name>".
 *
 * @param t - convex-test context
 * @param name - Distinguishes the lot in assertions
 * @param over - Lot fields to override
 */
async function addLot(
  t: TestContext,
  name: string,
  over: Partial<Doc<"lots">>
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("lots", {
      title: `Tractor ${name}`,
      make: "John Deere",
      model: "8R",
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
    });
  });
}

/**
 * One page of `getActiveLots`.
 *
 * @param t - convex-test context
 * @param statusFilter - Which lots
 * @param extra - Search and paging arguments
 * @param extra.search - Search term
 * @param extra.numItems - Page size
 * @param extra.cursor - Page cursor
 * @returns Lot names in order, plus the paging fields
 */
async function browse(
  t: TestContext,
  statusFilter: "active" | "closed" | "all",
  extra: { search?: string; numItems?: number; cursor?: string | null } = {}
) {
  const result = await t.query(api.auctions.getActiveLots, {
    paginationOpts: {
      numItems: extra.numItems ?? 20,
      cursor: extra.cursor ?? null,
    },
    statusFilter,
    search: extra.search,
  });
  return {
    names: result.page.map((lot) => lot.title.replace("Tractor ", "")).sort(),
    totalCount: result.totalCount,
    isDone: result.isDone,
    cursor: result.continueCursor,
  };
}

let t: TestContext;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = convexTest(schema, modules);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("getActiveLots never shows draft-sale or hidden lots", () => {
  beforeEach(async () => {
    const live = await addSale(t, "published");
    const drafts = [await addSale(t, "draft"), await addSale(t, "draft")];
    await addLot(t, "live", { auctionId: live });
    await addLot(t, "sold", { auctionId: live, status: "sold" });
    await addLot(t, "loose-sold", { status: "sold" });
    for (const [i, auctionId] of drafts.entries()) {
      await addLot(t, `draft-live-${String(i)}`, { auctionId });
      await addLot(t, `draft-sold-${String(i)}`, {
        auctionId,
        status: "sold",
      });
    }
    await addLot(t, "hidden-live", { auctionId: live, hiddenByFlags: true });
    await addLot(t, "hidden-sold", {
      auctionId: live,
      status: "sold",
      hiddenByFlags: true,
    });
  });

  it.each([
    ["active", ["live"]],
    ["closed", ["loose-sold", "sold"]],
    ["all", ["live", "loose-sold", "sold"]],
  ] as const)("%s, with and without a search term", async (filter, names) => {
    for (const search of [undefined, "Tractor"]) {
      const result = await browse(t, filter, { search });
      expect(result.names).toEqual(names);
      expect(result.totalCount).toBe(names.length);
    }
  });
});

describe("getActiveLots paging while lots close", () => {
  let live: Id<"auctions">;

  beforeEach(async () => {
    live = await addSale(t, "published");
  });

  it("does not skip open lots that follow a lot which closed", async () => {
    // Newest first: d, c, b, a.
    await addLot(t, "a", { auctionId: live });
    await addLot(t, "b", { auctionId: live });
    await addLot(t, "c", { auctionId: live });
    await addLot(t, "d", { auctionId: live, extendedEndTime: NOW + HOUR });

    const first = await browse(t, "active", { numItems: 2 });
    expect(first.names).toEqual(["c", "d"]);

    vi.setSystemTime(NOW + 2 * HOUR);
    const second = await browse(t, "active", {
      numItems: 2,
      cursor: first.cursor,
    });
    expect(second.names).toEqual(["a", "b"]);
    expect(second.isDone).toBe(true);
    expect(second.totalCount).toBe(3);
  });

  it("returns a short or empty page that is not done while open lots follow", async () => {
    await addLot(t, "open", { auctionId: live });
    await addLot(t, "ended-1", { auctionId: live, extendedEndTime: NOW - 1 });
    await addLot(t, "ended-2", { auctionId: live, extendedEndTime: NOW - 1 });

    const first = await browse(t, "active", { numItems: 2 });
    expect(first).toMatchObject({ names: [], isDone: false, totalCount: 1 });

    const second = await browse(t, "active", {
      numItems: 2,
      cursor: first.cursor,
    });
    expect(second).toMatchObject({ names: ["open"], isDone: true });
  });

  it("is done when only closed lots are left", async () => {
    await addLot(t, "ended", { auctionId: live, extendedEndTime: NOW - 1 });
    await addLot(t, "open", { auctionId: live });
    const first = await browse(t, "active", { numItems: 1 });
    expect(first.names).toEqual(["open"]);
    // The index cannot say the rest has ended; the next page does.
    const second = await browse(t, "active", {
      numItems: 1,
      cursor: first.cursor,
    });
    expect(second).toMatchObject({ names: [], isDone: true });
  });

  it("leaves lots of a sale that has not opened out of Active", async () => {
    const later = await addSale(t, "published", NOW + HOUR);
    await addLot(t, "now", { auctionId: live });
    await addLot(t, "later", { auctionId: later });
    expect((await browse(t, "active")).names).toEqual(["now"]);
    expect((await browse(t, "all")).names).toEqual(["later", "now"]);
  });
});

describe("getActiveLots by category", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns only that category, with or without a search, and none for junk", async () => {
    const t = convexTest(schema, modules);
    const sale = await addSale(t, "published");
    const tractors = await t.run((ctx) =>
      ctx.db.insert("equipmentCategories", {
        name: "Tractors",
        isActive: true,
      })
    );
    await addLot(t, "A", { auctionId: sale, categoryId: tractors });
    await addLot(t, "B", { auctionId: sale });

    const titles = async (args: {
      categoryId: string;
      search?: string;
      statusFilter?: "all";
    }) =>
      (
        await t.query(api.auctions.getActiveLots, {
          paginationOpts: { numItems: 10, cursor: null },
          ...args,
        })
      ).page.map((row) => row.title);

    expect(await titles({ categoryId: tractors })).toEqual(["Tractor A"]);
    expect(await titles({ categoryId: tractors, search: "Tractor" })).toEqual([
      "Tractor A",
    ]);
    expect(await titles({ categoryId: tractors, statusFilter: "all" })).toEqual(
      ["Tractor A"]
    );
    expect(await titles({ categoryId: "junk" })).toEqual([]);
  });
});
