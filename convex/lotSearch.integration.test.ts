/// <reference types="vite/client" />

/**
 * Lot search over `lots.searchText` (performance P9, ADR 0045): the text
 * builder, the writers that keep it current, the backfill and the two-tier
 * search of `getActiveLots`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import type { Doc, Id } from "./_generated/dataModel";
import { MAX_RESULTS_CAP } from "./constants";
import {
  MAX_SEARCH_TEXT_LENGTH,
  buildLotSearchText,
} from "./lib/lotSearchText";

const modules = import.meta.glob("./**/*.*s");

const NOW = 1_700_000_000_000;
const HOUR = 60 * 60 * 1000;

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

let t: TestContext;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = createTestContext();
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Inserts a published sale that is open now.
 * @returns The sale id
 */
async function addSale(): Promise<Id<"auctions">> {
  return await t.run((ctx) =>
    ctx.db.insert("auctions", {
      title: "Sale",
      status: "published",
      startTime: NOW - HOUR,
      endTime: NOW + 10 * HOUR,
      createdBy: "admin",
      createdAt: NOW,
      updatedAt: NOW,
    })
  );
}

/**
 * Inserts a category.
 * @param name - Category name
 * @returns The category id
 */
async function addCategory(name: string): Promise<Id<"equipmentCategories">> {
  return await t.run((ctx) =>
    ctx.db.insert("equipmentCategories", { name, isActive: true })
  );
}

/**
 * Inserts an assigned lot without `searchText`, as rows from before the
 * backfill are.
 * @param title - Lot title
 * @param over - Fields to override
 * @returns The lot id
 */
async function addLot(
  title: string,
  over: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run((ctx) =>
    ctx.db.insert("lots", {
      title,
      make: "",
      model: "",
      year: 0,
      operatingHours: 0,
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

/**
 * Reads a lot.
 * @param lotId - The lot
 * @returns The stored document
 */
async function getLot(lotId: Id<"lots">) {
  return await t.run((ctx) => ctx.db.get("lots", lotId));
}

/** Runs the backfill and every batch it schedules. */
async function backfill(): Promise<void> {
  await t.mutation(internal.lotSearch.backfillSearchText, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

/**
 * Signs in as an admin.
 * @returns A test accessor acting as the admin
 */
async function asAdmin() {
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: "admin",
      role: "admin",
      isVerified: true,
      createdAt: NOW,
      updatedAt: NOW,
    })
  );
  return t.withIdentity({ subject: "admin" });
}

/**
 * One page of `getActiveLots` titles, in result order.
 * @param term - Search term
 * @param extra - Further query arguments
 * @param extra.numItems - Page size
 * @param extra.cursor - Page cursor
 * @param extra.statusFilter - Which lots
 * @param extra.make - Make filter
 * @param extra.categoryId - Category filter
 * @param extra.auctionId - Sale filter
 * @returns Titles and paging fields
 */
async function search(
  term: string,
  extra: {
    numItems?: number;
    cursor?: string | null;
    statusFilter?: "active" | "closed" | "all";
    make?: string;
    categoryId?: string;
    auctionId?: Id<"auctions">;
  } = {}
) {
  const { numItems = 20, cursor = null, ...args } = extra;
  const result = await t.query(api.auctions.getActiveLots, {
    paginationOpts: { numItems, cursor },
    search: term,
    ...args,
  });
  return {
    titles: result.page.map((lot) => lot.title),
    totalCount: result.totalCount,
    isDone: result.isDone,
    cursor: result.continueCursor,
  };
}

describe("buildLotSearchText", () => {
  const lot = {
    title: "Big red tractor",
    make: "Massey Ferguson",
    model: "290",
    year: 2015,
    description: "Fitted with a loader",
  };

  it("joins title, make, model, year, category and description", () => {
    expect(buildLotSearchText(lot, "Tractor")).toBe(
      "Big red tractor Massey Ferguson 290 2015 Tractor Fitted with a loader"
    );
  });

  it("leaves out year 0, blank make and model, and missing parts", () => {
    expect(
      buildLotSearchText(
        { title: "Tractor", make: " ", model: "", year: 0 },
        undefined
      )
    ).toBe("Tractor");
  });

  it("indexes nothing but those fields", () => {
    const withPrivate = {
      ...lot,
      serialNumber: "SECRETSERIAL",
      collectionAddress: "SECRETADDRESS",
      rejectionReason: "SECRETREASON",
      sellerId: "SECRETSELLER",
      location: "SECRETTOWN",
    };
    expect(buildLotSearchText(withPrivate, "Tractor")).not.toContain("SECRET");
  });

  it("caps the length", () => {
    const long = { ...lot, description: "word ".repeat(5000) };
    expect(buildLotSearchText(long, "Tractor").length).toBe(
      MAX_SEARCH_TEXT_LENGTH
    );
  });
});

describe("searching", () => {
  let sale: Id<"auctions">;

  beforeEach(async () => {
    sale = await addSale();
  });

  it("finds title matches before the backfill", async () => {
    await addLot("Ferguson plough", { auctionId: sale });
    await addLot("Baler", { auctionId: sale, make: "Ferguson" });

    expect((await search("ferguson")).titles).toEqual(["Ferguson plough"]);
  });

  it("adds make, model, year, category and description matches after it", async () => {
    const category = await addCategory("Harvester");
    await addLot("A", { auctionId: sale, make: "Claas" });
    await addLot("B", { auctionId: sale, model: "Lexion" });
    await addLot("C", { auctionId: sale, year: 2011 });
    await addLot("D", { auctionId: sale, categoryId: category });
    await addLot("E", { auctionId: sale, description: "includes header" });
    await backfill();

    for (const [term, title] of [
      ["claas", "A"],
      ["lexion", "B"],
      ["2011", "C"],
      ["harvester", "D"],
      ["header", "E"],
    ]) {
      expect((await search(term)).titles).toEqual([title]);
    }
  });

  it("keeps title matches first, in the same order, without duplicates", async () => {
    await addLot("Loose", { auctionId: sale, description: "deere parts" });
    await addLot("Deere one", { auctionId: sale });
    await addLot("Deere two", { auctionId: sale });
    const before = (await search("deere")).titles;
    await backfill();

    const after = await search("deere");
    expect(after.titles).toEqual([...before, "Loose"]);
    expect(after.totalCount).toBe(3);
  });

  it("pages across the boundary between the two tiers with no gap or repeat", async () => {
    for (let i = 0; i < 3; i++) {
      await addLot(`Deere ${String(i)}`, { auctionId: sale });
      await addLot(`Other ${String(i)}`, {
        auctionId: sale,
        description: "deere",
      });
    }
    await backfill();
    const all = (await search("deere")).titles;
    expect(all).toHaveLength(6);

    for (const numItems of [1, 2, 4, 5]) {
      const paged: string[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: Awaited<ReturnType<typeof search>> = await search("deere", {
          numItems,
          cursor,
        });
        paged.push(...page.titles);
        if (page.isDone) break;
        cursor = page.cursor;
      }
      expect(paged).toEqual(all);
    }
  });

  it("applies the filters to text matches", async () => {
    const category = await addCategory("Tractor");
    const other = await addSale();
    await addLot("Wanted", {
      auctionId: sale,
      description: "loader",
      make: "Case",
      categoryId: category,
    });
    await addLot("Elsewhere", { auctionId: other, description: "loader" });
    await addLot("Sold", {
      auctionId: sale,
      status: "sold",
      description: "loader",
    });
    await addLot("Hidden", {
      auctionId: sale,
      hiddenByFlags: true,
      description: "loader",
    });
    await addLot("Unapproved", {
      status: "pending_review",
      description: "loader",
    });
    await backfill();

    expect(
      (
        await search("loader", {
          auctionId: sale,
          make: "Case",
          categoryId: category,
        })
      ).titles
    ).toEqual(["Wanted"]);
    expect((await search("loader", { statusFilter: "closed" })).titles).toEqual(
      ["Sold"]
    );
    expect(
      (await search("loader", { statusFilter: "all" })).titles.sort()
    ).toEqual(["Elsewhere", "Sold", "Wanted"]);
  });
});

describe("searching across statuses", () => {
  it("pages text matches of every public status with no gap or repeat", async () => {
    const sale = await addSale();
    const statuses = [
      "sold",
      "assigned",
      "unsold",
      "under_consideration",
      "sold",
      "assigned",
    ] as const;
    for (const [i, status] of statuses.entries()) {
      await addLot(`Lot ${String(i)}`, {
        auctionId: sale,
        status,
        description: "loader",
      });
    }
    await backfill();

    // Text matches come status by status, in a fixed order.
    const expected = ["Lot 1", "Lot 5", "Lot 3", "Lot 0", "Lot 4", "Lot 2"];
    const all = await search("loader", { statusFilter: "all" });
    expect(all.titles).toEqual(expected);
    expect(all.totalCount).toBe(6);

    for (const numItems of [1, 2, 5]) {
      const paged: string[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: Awaited<ReturnType<typeof search>> = await search(
          "loader",
          { numItems, cursor, statusFilter: "all" }
        );
        paged.push(...page.titles);
        if (page.isDone) break;
        cursor = page.cursor;
      }
      expect(paged).toEqual(expected);
    }
  });
});

describe("search text matches under Active", () => {
  it("shows text matches of open lots only", async () => {
    const sale = await addSale();
    await addLot("Open", { auctionId: sale, description: "loader" });
    await addLot("Ended", {
      auctionId: sale,
      description: "loader",
      extendedEndTime: NOW - 1,
    });
    await addLot("Loose", { description: "loader" });
    await addLot("Sold", {
      auctionId: sale,
      status: "sold",
      description: "loader",
    });
    await backfill();

    const result = await search("loader");
    expect(result.titles).toEqual(["Open"]);
    expect(result.totalCount).toBe(1);
  });

  it("shares one allowance of text matches across the statuses", async () => {
    await t.run(async (ctx) => {
      const insert = (title: string, status: Doc<"lots">["status"]) =>
        ctx.db.insert("lots", {
          title,
          searchText: `${title} loader`,
          status,
          make: "",
          model: "",
          year: 0,
          operatingHours: 0,
          location: "Free State",
          startingPrice: 500,
          reservePrice: 0,
          currentPrice: 500,
          minIncrement: 10,
          sellerId: "seller",
          images: { additional: [] },
        });
      for (let i = 0; i < MAX_RESULTS_CAP; i++) {
        await insert("Considered", "under_consideration");
      }
      await insert("First sold", "sold");
      await insert("Second sold", "sold");
    });

    // 1,001 rows are read: every considered lot and one sold one.
    const last = await search("loader", {
      statusFilter: "closed",
      cursor: String(MAX_RESULTS_CAP),
    });
    expect(last.titles).toEqual(["First sold"]);
    expect(last.isDone).toBe(true);
    expect(last.totalCount).toBe("1000+");
  });
});

describe("backfill", () => {
  it("adds searchText, changes nothing else and is safe to run again", async () => {
    const category = await addCategory("Baler");
    const lotId = await addLot("Round baler", {
      make: "Claas",
      categoryId: category,
    });
    const before = await getLot(lotId);

    await backfill();
    const after = await getLot(lotId);
    expect(after).toEqual({
      ...before,
      searchText: "Round baler Claas Baler",
    });

    const rerun = await t.mutation(internal.lotSearch.backfillSearchText, {});
    expect(rerun).toMatchObject({ updated: 0, isDone: true });
  });

  it("walks every page and reports lots that search cannot improve", async () => {
    for (let i = 0; i < 120; i++) await addLot(`Lot ${String(i)}`);
    await addLot("Tractor", { seedId: "wbt:lot:1" });
    await addLot("Tractor");
    await addLot("Tractor", { make: "Case" });

    const before = await t.action(internal.lotSearch.verifySearchText, {});
    expect(before).toEqual({
      lots: 123,
      stale: 123,
      titledOnlyTractor: 2,
      titledOnlyTractorImported: 1,
    });
    await backfill();
    const after = await t.action(internal.lotSearch.verifySearchText, {});
    expect(after).toMatchObject({ lots: 123, stale: 0 });
  });
});

describe("keeping searchText current", () => {
  it("follows a category rename", async () => {
    const admin = await asAdmin();
    const category = await addCategory("Plough");
    const ids: Id<"lots">[] = [];
    for (let i = 0; i < 120; i++) {
      ids.push(await addLot(`Lot ${String(i)}`, { categoryId: category }));
    }
    await backfill();

    await admin.mutation(api.admin.categories.updateCategory, {
      id: category,
      name: "Disc plough",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect((await getLot(ids[0]))?.searchText).toBe("Lot 0 Disc plough");
    expect((await getLot(ids[119]))?.searchText).toBe("Lot 119 Disc plough");
  });

  it("follows an admin edit", async () => {
    const admin = await asAdmin();
    const lotId = await addLot("Old name", { status: "approved" });

    await admin.mutation(api.auctions.mutations.update.adminUpdateLot, {
      lotId,
      updates: { make: "Kubota", description: "low hours" },
    });

    expect((await getLot(lotId))?.searchText).toBe("Old name Kubota low hours");
  });

  it("follows a seller's draft, its saves and an edit", async () => {
    await t.run((ctx) =>
      ctx.db.insert("profiles", {
        userId: "maker",
        role: "seller",
        isVerified: true,
        createdAt: NOW,
        updatedAt: NOW,
      })
    );
    const seller = t.withIdentity({ subject: "maker" });
    const lotId = await seller.mutation(
      api.auctions.mutations.create.saveDraft,
      { make: "Fendt", model: "724" }
    );
    expect((await getLot(lotId))?.searchText).toBe("Fendt 724 Fendt 724");

    await seller.mutation(api.auctions.mutations.create.saveDraft, {
      lotId,
      year: 2019,
      description: "front linkage",
    });
    expect((await getLot(lotId))?.searchText).toBe(
      "Fendt 724 Fendt 724 2019 front linkage"
    );

    await seller.mutation(api.auctions.mutations.update.updateLot, {
      lotId,
      updates: { model: "828" },
    });
    expect((await getLot(lotId))?.searchText).toBe(
      "Fendt 724 Fendt 828 2019 front linkage"
    );
  });

  it("is written by the importer", async () => {
    await t.mutation(internal.wbtImport.ensureSeller, {});
    const auctionId = await t.mutation(internal.wbtImport.upsertSale, {
      seedId: "wbt:auction:1",
      role: "live",
      closedOrder: 0,
      title: "Imported",
      description: "d",
    });
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId,
      lots: [
        {
          seedId: "wbt:lot:1",
          title: "Massey Ferguson 290",
          make: "Massey Ferguson",
          model: "290",
          year: 0,
          operatingHours: 0,
          location: "Pretoria",
          category: "Tractor",
          lotNumber: 1,
          photos: [],
          status: "assigned",
          startingPrice: 100,
          currentPrice: 100,
          reservePrice: 0,
          minIncrement: 10,
          hasWinningBid: false,
          bidCount: 0,
          index: 0,
          total: 1,
        },
      ],
    });
    const lot = await t.run((ctx) => ctx.db.query("lots").unique());
    expect(lot?.searchText).toBe(
      "Massey Ferguson 290 Massey Ferguson 290 Tractor"
    );
  });
});
