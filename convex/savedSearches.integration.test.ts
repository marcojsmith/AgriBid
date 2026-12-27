/// <reference types="vite/client" />

/**
 * Saved searches and their alerts (ADR 0050): ownership and limits, what
 * matches, what never alerts, one notice per search per sale, batches and
 * publication surviving an alert failure.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { buildLotSearchText } from "./lib/lotSearchText";
import { scheduleSavedSearchAlerts } from "./lib/savedSearchSchedule";
import {
  MAX_SAVED_SEARCHES,
  SAVED_SEARCH_ALERT_BATCH,
  SAVED_SEARCH_DELETE_BATCH,
  SAVED_SEARCH_MAX_NAME_LENGTH,
} from "./constants";

const modules = import.meta.glob("./**/*.*s");

const NOW = 1_700_000_000_000;
const HOUR = 60 * 60 * 1000;

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

let t: TestContext;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = createTestContext();
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: "admin",
      name: "Admin",
      role: "admin",
      isVerified: true,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const as = (userId: string) => t.withIdentity({ subject: userId });

/**
 * Runs every scheduled job, including the ones those jobs schedule.
 *
 * @returns Resolves once none is left
 */
const runJobs = () => t.finishAllScheduledFunctions(vi.runAllTimers);

async function addSale(
  fields: Partial<Doc<"auctions">> = {}
): Promise<Id<"auctions">> {
  return await t.run((ctx) =>
    ctx.db.insert("auctions", {
      title: "Spring sale",
      location: "Online",
      status: "published",
      startTime: NOW - HOUR,
      endTime: NOW + 100 * HOUR,
      createdBy: "admin",
      createdAt: NOW,
      updatedAt: NOW,
      ...fields,
    })
  );
}

async function addLot(
  auctionId: Id<"auctions"> | undefined,
  fields: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const lot = {
      title: "Tractor",
      make: "John Deere",
      model: "6120",
      year: 2015,
      operatingHours: 4000,
      location: "Pretoria",
      reservePrice: 0,
      startingPrice: 1000,
      currentPrice: 1000,
      minIncrement: 100,
      sellerId: "seller",
      status: "assigned" as const,
      images: [],
      ...fields,
    };
    return await ctx.db.insert("lots", {
      ...lot,
      auctionId,
      searchText: buildLotSearchText(lot, undefined),
    });
  });
}

interface NewSearch {
  name?: string;
  search?: string;
  make?: string;
  categoryId?: string;
  minYear?: number;
  maxYear?: number;
  minPrice?: number;
  maxPrice?: number;
  maxHours?: number;
}

async function save(
  userId: string,
  { name = "Deeres", ...filters }: NewSearch = { make: "John Deere" }
): Promise<Id<"savedSearches">> {
  const id = await as(userId).mutation(api.savedSearches.createSavedSearch, {
    name,
    ...filters,
  });
  // Alerts only consider searches that existed when the lots became public.
  vi.advanceTimersByTime(1000);
  return id;
}

/**
 * Runs the alert job, as publication schedules it.
 *
 * @param auctionId - The sale
 * @param lotId - The one added lot, if any
 */
async function alertSale(auctionId: Id<"auctions">, lotId?: Id<"lots">) {
  await t.mutation(internal.savedSearchAlerts.matchSale, {
    auctionId,
    ...(lotId && { lotId }),
    eventAt: Date.now(),
    cursor: null,
  });
  await runJobs();
}

async function notices(userId: string): Promise<Doc<"notifications">[]> {
  return await t.run(async (ctx) => {
    const rows = await ctx.db.query("notifications").collect();
    return rows.filter(
      (row) => row.recipientId === userId && row.kind === "savedSearchMatch"
    );
  });
}

describe("saved search ownership", () => {
  it("lists only the caller's own searches, and nothing for a guest", async () => {
    await save("ann");
    await save("ben", { name: "Fords", make: "Ford" });

    const mine = await as("ann").query(api.savedSearches.listMySavedSearches);
    expect(mine.map((row) => row.name)).toEqual(["Deeres"]);
    expect(mine[0]).toMatchObject({ make: "John Deere", alertsEnabled: true });
    expect(mine[0]).not.toHaveProperty("userId");
    expect(await t.query(api.savedSearches.listMySavedSearches)).toEqual([]);
  });

  it("refuses every write from a guest", async () => {
    const id = await save("ann");
    await expect(
      t.mutation(api.savedSearches.createSavedSearch, {
        name: "x",
        make: "Ford",
      })
    ).rejects.toThrow();
    await expect(
      t.mutation(api.savedSearches.renameSavedSearch, { id, name: "x" })
    ).rejects.toThrow();
    await expect(
      t.mutation(api.savedSearches.deleteSavedSearch, { id })
    ).rejects.toThrow();
    await expect(
      t.mutation(api.savedSearches.setSavedSearchAlerts, {
        id,
        enabled: false,
      })
    ).rejects.toThrow();
  });

  it("answers another user's search like a missing one, admins included", async () => {
    const id = await save("ann");
    for (const other of ["ben", "admin"]) {
      await expect(
        as(other).mutation(api.savedSearches.renameSavedSearch, {
          id,
          name: "x",
        })
      ).rejects.toThrow("Saved search not found");
      await expect(
        as(other).mutation(api.savedSearches.deleteSavedSearch, { id })
      ).rejects.toThrow("Saved search not found");
      await expect(
        as(other).mutation(api.savedSearches.setSavedSearchAlerts, {
          id,
          enabled: false,
        })
      ).rejects.toThrow("Saved search not found");
    }
  });

  it("renames, switches alerts and deletes", async () => {
    const id = await save("ann");
    await as("ann").mutation(api.savedSearches.renameSavedSearch, {
      id,
      name: "  Big ones  ",
    });
    await as("ann").mutation(api.savedSearches.setSavedSearchAlerts, {
      id,
      enabled: false,
    });
    expect(
      await as("ann").query(api.savedSearches.listMySavedSearches)
    ).toMatchObject([{ name: "Big ones", alertsEnabled: false }]);

    await as("ann").mutation(api.savedSearches.deleteSavedSearch, { id });
    expect(
      await as("ann").query(api.savedSearches.listMySavedSearches)
    ).toEqual([]);
  });

  it("deletes what a search has alerted with it", async () => {
    const id = await save("ann");
    const sale = await addSale();
    await addLot(sale);
    await alertSale(sale);
    await as("ann").mutation(api.savedSearches.deleteSavedSearch, { id });
    await runJobs();
    expect(
      await t.run((ctx) => ctx.db.query("savedSearchAlerts").collect())
    ).toEqual([]);
  });
});

describe("deleting a search with many alerted sales", () => {
  it("removes its alert rows over several batches", async () => {
    const id = await save("ann");
    const sale = await addSale();
    await t.run(async (ctx) => {
      for (let i = 0; i < SAVED_SEARCH_DELETE_BATCH + 5; i++) {
        await ctx.db.insert("savedSearchAlerts", {
          searchId: id,
          auctionId: sale,
          lotIds: [],
        });
      }
    });
    await as("ann").mutation(api.savedSearches.deleteSavedSearch, { id });
    await runJobs();
    expect(
      await t.run((ctx) => ctx.db.query("savedSearchAlerts").collect())
    ).toEqual([]);
  });
});

describe("saved search limits and validation", () => {
  it(`keeps at most ${String(MAX_SAVED_SEARCHES)} per user`, async () => {
    for (let i = 0; i < MAX_SAVED_SEARCHES; i++) {
      await save("ann", { name: `S${String(i)}`, make: "Ford" });
    }
    await expect(save("ann")).rejects.toThrow("at most 20");
    await expect(save("ben")).resolves.toBeDefined();
  });

  it("limits how fast searches are written", async () => {
    const id = await save("ann");
    const rename = () =>
      as("ann").mutation(api.savedSearches.renameSavedSearch, {
        id,
        name: "x",
      });
    await expect(
      (async () => {
        for (let i = 0; i < 100; i++) await rename();
      })()
    ).rejects.toThrow("Too many");
  });

  it.each([
    ["an empty name", { name: "   ", make: "Ford" }],
    [
      "a long name",
      { name: "x".repeat(SAVED_SEARCH_MAX_NAME_LENGTH + 1), make: "Ford" },
    ],
    ["nothing to search for", { search: "  ", make: "" }],
    ["a long search", { search: "x".repeat(101) }],
    ["a long make", { make: "x".repeat(101) }],
    ["an unknown category", { categoryId: "nonsense" }],
    ["a fractional year", { minYear: 2000.5 }],
    ["years the wrong way round", { minYear: 2020, maxYear: 2010 }],
    ["prices the wrong way round", { minPrice: 10, maxPrice: 5 }],
    ["a negative price", { minPrice: -1 }],
    ["an infinite price", { maxPrice: Infinity }],
    ["zero hours", { maxHours: 0 }],
  ])("refuses %s", async (_label, fields) => {
    await expect(save("ann", { name: "n", ...fields })).rejects.toThrow();
  });

  it("validates a new name on rename", async () => {
    const id = await save("ann");
    await expect(
      as("ann").mutation(api.savedSearches.renameSavedSearch, {
        id,
        name: " ",
      })
    ).rejects.toThrow("name");
  });
});

describe("what a saved search matches", () => {
  it.each<[string, NewSearch]>([
    ["a title word", { search: "harvester" }],
    ["a description word", { search: "cab" }],
    ["a make", { make: "Ford" }],
    ["a year range", { minYear: 2000, maxYear: 2012 }],
    ["a price range", { minPrice: 2000, maxPrice: 9000 }],
    ["an hours cap", { maxHours: 3000 }],
    ["a search with filters", { search: "tractor", make: "Ford" }],
  ])("finds what browse finds for %s", async (_label, filters) => {
    const sale = await addSale();
    await addLot(sale);
    await addLot(sale, {
      title: "Combine harvester",
      make: "Claas",
      year: 2005,
      currentPrice: 5000,
      operatingHours: 2000,
    });
    await addLot(sale, {
      make: "Ford",
      year: 0,
      operatingHours: 0,
      description: "Air conditioned cab",
    });
    await save("ann", { name: "n", ...filters });
    await alertSale(sale);

    const browsed = await t.query(api.auctions.getActiveLots, {
      paginationOpts: { numItems: 50, cursor: null },
      statusFilter: "active",
      auctionId: sale,
      ...filters,
    });
    const alerted = await t.run(async (ctx) =>
      (await ctx.db.query("savedSearchAlerts").collect()).flatMap(
        (row) => row.lotIds
      )
    );
    expect([...alerted].sort()).toEqual(
      browsed.page.map((lot) => lot._id).sort()
    );
    expect(alerted.length).toBeGreaterThan(0);
  });

  it("finds lots by category", async () => {
    const categoryId = await t.run((ctx) =>
      ctx.db.insert("equipmentCategories", { name: "Balers", isActive: true })
    );
    const sale = await addSale();
    const baler = await addLot(sale, { categoryId });
    await addLot(sale);
    await save("ann", { categoryId });
    await alertSale(sale);
    const [row] = await t.run((ctx) =>
      ctx.db.query("savedSearchAlerts").collect()
    );
    expect(row.lotIds).toEqual([baler]);
  });
});

describe("alerts", () => {
  it("writes one notice per search per sale with the number of matches", async () => {
    await save("ann");
    const sale = await addSale();
    await addLot(sale);
    await addLot(sale);
    await addLot(sale, { make: "Ford" });
    await alertSale(sale);

    const rows = await notices("ann");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: "2 lots match “Deeres”",
      message: "In Spring sale. Tap to see the sale.",
      link: `/auctions/${sale}`,
      category: "bids",
      target: { type: "sale", auctionId: sale },
      snapshot: { count: 2, searchName: "Deeres", saleName: "Spring sale" },
    });
    // In-app only: no push is queued.
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect()
    );
    expect(jobs.filter((job) => job.name.includes("push"))).toEqual([]);
  });

  it("uses the singular for one lot, and one notice per search", async () => {
    await save("ann");
    await save("ann", { name: "Cheap", maxPrice: 5000 });
    const sale = await addSale();
    await addLot(sale);
    await alertSale(sale);
    expect((await notices("ann")).map((row) => row.title).sort()).toEqual([
      "1 lot matches “Cheap”",
      "1 lot matches “Deeres”",
    ]);
  });

  it("alerts a lot once, and updates the sale's notice for later lots", async () => {
    await save("ann");
    const sale = await addSale();
    await addLot(sale);
    await alertSale(sale);
    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("notifications").collect();
      await ctx.db.patch("notifications", row._id, { isRead: true });
    });

    // A retry, or a republish: nothing changes.
    await alertSale(sale);
    expect(await notices("ann")).toMatchObject([
      { title: "1 lot matches “Deeres”", isRead: true },
    ]);

    const added = await addLot(sale);
    await alertSale(sale, added);
    expect(await notices("ann")).toMatchObject([
      { title: "2 lots match “Deeres”", isRead: false },
    ]);
  });

  it("alerts the same lot again in a different sale", async () => {
    await save("ann");
    const first = await addSale();
    const lotId = await addLot(first);
    await alertSale(first);
    const second = await addSale({ title: "Autumn sale" });
    await t.run((ctx) => ctx.db.patch("lots", lotId, { auctionId: second }));
    await alertSale(second, lotId);
    expect(await notices("ann")).toHaveLength(2);
  });

  it("only looks at the added lot for an addition", async () => {
    await save("ann");
    const sale = await addSale();
    await addLot(sale);
    const added = await addLot(sale);
    await alertSale(sale, added);
    expect(await notices("ann")).toMatchObject([{ snapshot: { count: 1 } }]);
  });

  it("never alerts a user about their own lots", async () => {
    await save("seller");
    await save("ann");
    const sale = await addSale();
    await addLot(sale);
    await alertSale(sale);
    expect(await notices("seller")).toEqual([]);
    expect(await notices("ann")).toHaveLength(1);
  });

  it("treats the searcher's auth id as the seller too", async () => {
    const id = await save("ann");
    await t.run((ctx) =>
      ctx.db.patch("savedSearches", id, { authId: "seller" })
    );
    const sale = await addSale();
    const lotId = await addLot(sale);
    await alertSale(sale);
    await alertSale(sale, lotId);
    expect(await notices("ann")).toEqual([]);
  });

  it("queues a check only for searches an added lot can match", async () => {
    const wanted = await save("ann");
    await save("ben", { make: "Ford" });
    await save("seller");
    const sale = await addSale();
    const lotId = await addLot(sale);
    await t.mutation(internal.savedSearchAlerts.matchSale, {
      auctionId: sale,
      lotId,
      eventAt: Date.now(),
      cursor: null,
    });
    const queued = await t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter(
        (job) => job.name.includes("matchSearch")
      )
    );
    expect(queued.map((job) => job.args[0] as unknown)).toEqual([
      { searchId: wanted, auctionId: sale, lotId },
    ]);
    await runJobs();
  });

  it.each<[string, Partial<Doc<"lots">>]>([
    ["hidden", { hiddenByFlags: true }],
    ["unassigned", { status: "approved" }],
    ["sold", { status: "sold" }],
    ["unsold", { status: "unsold" }],
    ["under consideration", { status: "under_consideration" }],
    ["closed", { extendedEndTime: NOW - 1 }],
  ])(
    "does not queue search jobs for an added lot that is %s",
    async (_label, fields) => {
      await save("ann");
      const sale = await addSale();
      const lotId = await addLot(sale, fields);
      await t.mutation(internal.savedSearchAlerts.matchSale, {
        auctionId: sale,
        lotId,
        eventAt: Date.now(),
        cursor: null,
      });
      const jobs = await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect()
      );
      expect(jobs).toHaveLength(0);
    }
  );

  it("stops before paging a stale addition even with more than one batch of searches", async () => {
    await t.run(async (ctx) => {
      for (let i = 0; i < SAVED_SEARCH_ALERT_BATCH + 3; i++) {
        await ctx.db.insert("savedSearches", {
          userId: `user${String(i)}`,
          authId: `user${String(i)}`,
          name: "n",
          make: "John Deere",
          alertsEnabled: true,
          createdAt: NOW,
          updatedAt: NOW,
        });
      }
    });
    vi.advanceTimersByTime(1000);
    const sale = await addSale();
    const lotId = await addLot(sale, { hiddenByFlags: true });
    await t.mutation(internal.savedSearchAlerts.matchSale, {
      auctionId: sale,
      lotId,
      eventAt: Date.now(),
      cursor: null,
    });
    expect(
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect()
      )
    ).toHaveLength(0);
  });

  it("still alerts an extended lot after the sale's scheduled close", async () => {
    await save("ann");
    const sale = await addSale({ endTime: NOW - 1 });
    const lotId = await addLot(sale, { extendedEndTime: NOW + HOUR });
    await alertSale(sale, lotId);
    expect(await notices("ann")).toHaveLength(1);
  });

  it("does not queue searches when an added lot moved to another sale", async () => {
    await save("ann");
    const sale = await addSale();
    const other = await addSale();
    const lotId = await addLot(other);
    await t.mutation(internal.savedSearchAlerts.matchSale, {
      auctionId: sale,
      lotId,
      eventAt: Date.now(),
      cursor: null,
    });
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect()
    );
    expect(jobs).toHaveLength(0);
  });

  it.each<[string, Partial<Doc<"auctions">>, Partial<Doc<"lots">>]>([
    ["a lot of a draft sale", { status: "draft" }, {}],
    ["a lot of a closed sale", { status: "closed" }, {}],
    ["a lot hidden by reports", {}, { hiddenByFlags: true }],
    ["a lot waiting for review", {}, { status: "pending_review" }],
    ["an approved lot", {}, { status: "approved" }],
    ["a sold lot", {}, { status: "sold" }],
    ["a lot that has closed", { endTime: NOW - 1 }, {}],
  ])("never alerts %s", async (_label, saleFields, lotFields) => {
    await save("ann");
    const sale = await addSale(saleFields);
    await addLot(sale, lotFields);
    await alertSale(sale);
    expect(await notices("ann")).toEqual([]);
  });

  it("alerts a published sale that has not started yet", async () => {
    await save("ann");
    const sale = await addSale({ startTime: NOW + HOUR });
    await addLot(sale);
    await alertSale(sale);
    expect(await notices("ann")).toHaveLength(1);
  });

  it("skips searches with alerts off and searches saved afterwards", async () => {
    const id = await save("ann");
    await as("ann").mutation(api.savedSearches.setSavedSearchAlerts, {
      id,
      enabled: false,
    });
    const sale = await addSale();
    await addLot(sale);
    const eventAt = Date.now();
    vi.advanceTimersByTime(1000);
    await save("ben");
    await t.mutation(internal.savedSearchAlerts.matchSale, {
      auctionId: sale,
      eventAt,
      cursor: null,
    });
    await runJobs();
    expect(await notices("ann")).toEqual([]);
    expect(await notices("ben")).toEqual([]);
  });

  it("carries on in batches until every search is checked", async () => {
    const total = SAVED_SEARCH_ALERT_BATCH + 3;
    await t.run(async (ctx) => {
      for (let i = 0; i < total; i++) {
        await ctx.db.insert("savedSearches", {
          userId: `user${String(i)}`,
          authId: `user${String(i)}`,
          name: "n",
          make: "John Deere",
          alertsEnabled: true,
          createdAt: NOW,
          updatedAt: NOW,
        });
      }
    });
    vi.advanceTimersByTime(1000);
    const sale = await addSale();
    await addLot(sale);
    await alertSale(sale);
    expect(
      await t.run((ctx) => ctx.db.query("notifications").collect())
    ).toHaveLength(total);
  });

  it("keeps alerting the others when one search fails", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    // Two rows for one search and sale make its `.unique()` read throw.
    const broken = await save("ann");
    await save("ben");
    const sale = await addSale();
    await addLot(sale);
    await t.run(async (ctx) => {
      for (let i = 0; i < 2; i++) {
        await ctx.db.insert("savedSearchAlerts", {
          searchId: broken,
          auctionId: sale,
          lotIds: [],
        });
      }
    });
    await alertSale(sale);
    expect(await notices("ben")).toHaveLength(1);
    expect(await notices("ann")).toEqual([]);
    error.mockRestore();
  });
});

describe("publication", () => {
  async function approvedLot(): Promise<Id<"lots">> {
    const images = await t.run((ctx) =>
      Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          ctx.storage.store(new Blob([String(i)], { type: "image/jpeg" }))
        )
      )
    );
    return await addLot(undefined, {
      status: "approved",
      images,
      province: "gauteng",
      collectionAddress: "encrypted",
    });
  }

  async function publishWithOneLot() {
    const auctionId = await addSale({ status: "draft" });
    await as("admin").mutation(
      api.auctions.mutations.assignment.assignLotToAuction,
      { auctionId, lotId: await approvedLot() }
    );
    await as("admin").mutation(
      api.auctions.mutations.adminCrud.publishAuctionContainer,
      { auctionId }
    );
    return auctionId;
  }

  it("alerts on publication and on adding to a published sale", async () => {
    await save("ann");
    const auctionId = await publishWithOneLot();
    await runJobs();
    expect(await notices("ann")).toMatchObject([{ snapshot: { count: 1 } }]);

    await as("admin").mutation(
      api.auctions.mutations.assignment.addLotToPublishedSale,
      { auctionId, lotId: await approvedLot() }
    );
    await runJobs();
    expect(await notices("ann")).toMatchObject([{ snapshot: { count: 2 } }]);
  });

  it("publishes even when the alert job cannot be queued", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const ctx = {
      scheduler: {
        runAfter: vi.fn().mockRejectedValue(new Error("scheduler down")),
      },
    } as unknown as MutationCtx;
    await expect(
      scheduleSavedSearchAlerts(ctx, "sale" as Id<"auctions">)
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });

  it("leaves matching to a job after the publish mutation", async () => {
    await save("ann");
    const auctionId = await publishWithOneLot();
    expect(await notices("ann")).toEqual([]);
    const sale = await t.run((ctx) => ctx.db.get("auctions", auctionId));
    expect(sale?.status).toBe("published");
    await runJobs();
    expect(await notices("ann")).toHaveLength(1);
  });
});
