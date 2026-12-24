/// <reference types="vite/client" />

/**
 * The lot page's two small sale reads must answer exactly what the sale page
 * queries they replace answered, while reading far fewer documents.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "../../_generated/api";
import schema from "../../schema";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { getEventFacetsHandler, getEventLotsHandler } from "./eventLots";
import { getPublishedAuctionHandler } from "./events";
import { getLotSaleSummaryHandler, getMoreInSaleHandler } from "./lotPage";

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

const makeContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof makeContext>;

/**
 * Inserts a published sale that is open now.
 *
 * @param t - The test backend
 * @param overrides - Fields to change
 * @returns The sale id
 */
async function insertAuction(
  t: TestContext,
  overrides: Partial<Doc<"auctions">> = {}
): Promise<Id<"auctions">> {
  return await t.run(
    async (ctx) =>
      await ctx.db.insert("auctions", {
        title: "Year End Sale",
        status: "published",
        startTime: NOW - 3 * HOUR,
        endTime: NOW + 2 * HOUR,
        createdBy: "admin",
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
      })
  );
}

/**
 * The fields of one lot; without a `lotNumber` it is un-numbered.
 *
 * @param auctionId - The sale
 * @param overrides - Fields to change
 * @returns The lot fields
 */
function lotFields(
  auctionId: Id<"auctions">,
  overrides: Partial<Doc<"lots">> = {}
) {
  return {
    title: "Lot",
    make: "John Deere",
    model: "8R",
    year: 2020,
    operatingHours: 100,
    location: "Bethlehem",
    reservePrice: 1000,
    startingPrice: 500,
    currentPrice: 500,
    minIncrement: 10,
    sellerId: "user_seller",
    status: "assigned" as const,
    auctionId,
    images: { additional: [] },
    ...overrides,
  };
}

/**
 * Inserts lots into a sale, in order.
 *
 * @param t - The test backend
 * @param auctionId - The sale
 * @param overrides - One set of changed fields per lot
 * @returns The lot ids
 */
async function insertLots(
  t: TestContext,
  auctionId: Id<"auctions">,
  overrides: Partial<Doc<"lots">>[]
): Promise<Id<"lots">[]> {
  return await t.run(async (ctx) => {
    const ids: Id<"lots">[] = [];
    for (const over of overrides) {
      ids.push(await ctx.db.insert("lots", lotFields(auctionId, over)));
    }
    return ids;
  });
}

/**
 * Inserts a counter row.
 *
 * @param t - The test backend
 * @param name - The counter name
 * @param total - Its value
 */
async function insertCounter(t: TestContext, name: string, total: number) {
  await t.run(async (ctx) => {
    await ctx.db.insert("counters", { name, total, updatedAt: NOW });
  });
}

/**
 * What the lot page showed before: the sale header and the facets.
 *
 * @param t - The test backend
 * @param auctionId - The sale
 * @returns The title and total, or null without a public sale
 */
async function todaySummary(t: TestContext, auctionId: Id<"auctions">) {
  const [sale, facets] = await Promise.all([
    t.query(api.auctions.getPublishedAuction, { auctionId }),
    t.query(api.auctions.getEventFacets, { auctionId }),
  ]);
  return (
    sale && {
      _id: sale._id,
      title: sale.title,
      total: facets.total,
      capped: facets.capped,
    }
  );
}

/**
 * What "More in this sale" showed before.
 *
 * @param t - The test backend
 * @param auctionId - The sale
 * @returns The cards
 */
async function todayMore(t: TestContext, auctionId: Id<"auctions">) {
  const result = await t.query(api.auctions.getEventLots, {
    auctionId,
    sort: "lot_number",
    limit: 5,
  });
  return result.lots;
}

/**
 * Wraps a database reader so every document it hands back is counted.
 *
 * @param target - The reader or query builder
 * @param tally - Where to add the documents
 * @param tally.docs - Documents read so far
 * @returns The counting wrapper
 */
function counting<T extends object>(target: T, tally: { docs: number }): T {
  return new Proxy(target, {
    get(obj, key) {
      const value: unknown = Reflect.get(obj, key, obj);
      if (typeof value !== "function") return value;
      return (...args: unknown[]): unknown => {
        const result: unknown = Reflect.apply(value, obj, args);
        if (key === Symbol.asyncIterator) {
          const iterator = result as AsyncIterator<unknown>;
          return {
            next: async () => {
              const step = await iterator.next();
              if (!step.done) tally.docs++;
              return step;
            },
            return: async () =>
              (await iterator.return?.()) ?? { done: true, value: undefined },
          };
        }
        if (key === "query" || key === "withIndex" || key === "order") {
          return counting(result as object, tally);
        }
        return (result as Promise<unknown>).then((found) => {
          if (Array.isArray(found)) tally.docs += found.length;
          else if (found) tally.docs++;
          return found;
        });
      };
    },
  });
}

/**
 * Counts the documents one handler reads.
 *
 * @param t - The test backend
 * @param run - Calls the handler
 * @returns The number of documents
 */
async function docsRead(
  t: TestContext,
  run: (ctx: QueryCtx) => Promise<unknown>
): Promise<number> {
  const tally = { docs: 0 };
  await t.run(async (ctx) => {
    await run({ ...ctx, db: counting(ctx.db, tally) });
  });
  return tally.docs;
}

describe("lot page sale reads", () => {
  let t: TestContext;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    t = makeContext();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("getLotSaleSummary", () => {
    it("returns only the title and the counter's total", async () => {
      const sale = await insertAuction(t, { description: "Private" });
      await insertLots(t, sale, [{}, {}]);
      await insertCounter(t, `lots:${sale}`, 85);

      const summary = await t.query(api.auctions.getLotSaleSummary, {
        auctionId: sale,
      });

      expect(summary).toEqual({
        _id: sale,
        title: "Year End Sale",
        total: 85,
        capped: false,
      });
      expect(summary).toEqual(await todaySummary(t, sale));
    });

    it("keeps today's number for a sale without a counter", async () => {
      const sale = await insertAuction(t);
      await insertLots(t, sale, [
        {},
        { status: "sold" },
        { status: "unsold" },
        { status: "under_consideration" },
        { hiddenByFlags: true },
        { status: "approved" },
        { status: "rejected" },
      ]);

      const summary = await t.query(api.auctions.getLotSaleSummary, {
        auctionId: sale,
      });

      expect(summary).toMatchObject({ total: 4, capped: false });
      expect(summary).toEqual(await todaySummary(t, sale));
    });

    it("stays capped like today without a counter in a large sale", async () => {
      const sale = await insertAuction(t);
      await insertLots(
        t,
        sale,
        Array.from({ length: 101 }, (_, i) => ({ lotNumber: i + 1 }))
      );

      const summary = await t.query(api.auctions.getLotSaleSummary, {
        auctionId: sale,
      });

      expect(summary).toMatchObject({ total: 100, capped: true });
      expect(summary).toEqual(await todaySummary(t, sale));
    });

    it("is null for a draft or missing sale and reads no lots", async () => {
      const draft = await insertAuction(t, { status: "draft" });
      await insertLots(t, draft, [{}]);
      await insertCounter(t, `lots:${draft}`, 1);
      const gone = await insertAuction(t);
      await t.run(async (ctx) => {
        await ctx.db.delete("auctions", gone);
      });

      for (const auctionId of [draft, gone]) {
        expect(
          await t.query(api.auctions.getLotSaleSummary, { auctionId })
        ).toBeNull();
      }
      expect(
        await docsRead(t, (ctx) =>
          getLotSaleSummaryHandler(ctx, { auctionId: draft })
        )
      ).toBe(1);
    });
  });

  describe("getMoreInSale", () => {
    it("returns the same cards in the same order, skipping hidden and ineligible lots", async () => {
      const sale = await insertAuction(t);
      const [second] = await insertLots(t, sale, [
        { title: "Two", lotNumber: 2, extendedEndTime: NOW + 3 * HOUR },
        { title: "Hidden", lotNumber: 1, hiddenByFlags: true },
        { title: "Rejected", lotNumber: 3, status: "rejected" },
        { title: "Approved", lotNumber: 4, status: "approved" },
        { title: "Sold", lotNumber: 5, status: "sold" },
        { title: "Unsold", lotNumber: 6, status: "unsold" },
        { title: "Considering", lotNumber: 7, status: "under_consideration" },
        { title: "Tie, older", lotNumber: 8 },
        { title: "Tie, newer", lotNumber: 8 },
        { title: "Nine", lotNumber: 9 },
      ]);
      await insertCounter(t, `watchers:${second}`, 7);
      await insertCounter(t, `bids:${second}`, 3);

      const more = await t.query(api.auctions.getMoreInSale, {
        auctionId: sale,
      });

      expect(more.map((lot) => lot.title)).toEqual([
        "Two",
        "Sold",
        "Unsold",
        "Considering",
        "Tie, older",
      ]);
      expect(more[0]).toMatchObject({ watchers: 7, bids: 3 });
      expect(more).toEqual(await todayMore(t, sale));
    });

    it("puts un-numbered lots after the numbered ones, oldest first", async () => {
      const sale = await insertAuction(t);
      await insertLots(t, sale, [
        { title: "Loose, older" },
        { title: "Loose, hidden", hiddenByFlags: true },
        { title: "Two", lotNumber: 2 },
        { title: "Loose, newer" },
        { title: "One", lotNumber: 1 },
      ]);

      const more = await t.query(api.auctions.getMoreInSale, {
        auctionId: sale,
      });

      expect(more.map((lot) => lot.title)).toEqual([
        "One",
        "Two",
        "Loose, older",
        "Loose, newer",
      ]);
      expect(more).toEqual(await todayMore(t, sale));
    });

    it("carries the small photo copies", async () => {
      const sale = await insertAuction(t);
      const [original, thumb, small, large] = await t.run(async (ctx) => {
        const ids: Id<"_storage">[] = [];
        for (const name of ["original", "thumb", "small", "large"]) {
          ids.push(await ctx.storage.store(new Blob([name])));
        }
        return ids;
      });
      await insertLots(t, sale, [
        {
          lotNumber: 1,
          images: { front: original, additional: [] },
          photoSizes: { [original]: { thumb, small, large } },
        },
      ]);

      const more = await t.query(api.auctions.getMoreInSale, {
        auctionId: sale,
      });

      expect(more[0].leadImageCard).toBeDefined();
      expect(more).toEqual(await todayMore(t, sale));
    });

    it("finds the fifth lot behind many hidden ones", async () => {
      const sale = await insertAuction(t);
      await insertLots(
        t,
        sale,
        Array.from({ length: 100 }, (_, i) => ({
          lotNumber: i + 1,
          hiddenByFlags: i < 95,
        }))
      );

      const more = await t.query(api.auctions.getMoreInSale, {
        auctionId: sale,
      });

      expect(more.map((lot) => lot.lotNumber)).toEqual([96, 97, 98, 99, 100]);
      expect(more).toEqual(await todayMore(t, sale));
    });

    it("is empty for a draft or missing sale and reads no lots", async () => {
      const draft = await insertAuction(t, { status: "draft" });
      await insertLots(t, draft, [{ lotNumber: 1 }]);
      const gone = await insertAuction(t);
      await t.run(async (ctx) => {
        await ctx.db.delete("auctions", gone);
      });

      for (const auctionId of [draft, gone]) {
        expect(
          await t.query(api.auctions.getMoreInSale, { auctionId })
        ).toEqual([]);
      }
      expect(
        await docsRead(t, (ctx) =>
          getMoreInSaleHandler(ctx, { auctionId: draft })
        )
      ).toBe(1);
    });
  });

  it("reads a small, fixed number of documents for a full sale", async () => {
    const auctionId = await insertAuction(t);
    const lots = await insertLots(
      t,
      auctionId,
      Array.from({ length: 100 }, (_, i) => ({ lotNumber: i + 1 }))
    );
    await insertCounter(t, `lots:${auctionId}`, 100);
    for (const lotId of lots) {
      await insertCounter(t, `watchers:${lotId}`, 1);
      await insertCounter(t, `bids:${lotId}`, 1);
    }

    const before =
      (await docsRead(t, (ctx) =>
        getPublishedAuctionHandler(ctx, { auctionId })
      )) +
      (await docsRead(t, (ctx) => getEventFacetsHandler(ctx, { auctionId }))) +
      (await docsRead(t, (ctx) =>
        getEventLotsHandler(ctx, {
          auctionId,
          sort: "lot_number",
          limit: 5,
        })
      ));
    const summary = await docsRead(t, (ctx) =>
      getLotSaleSummaryHandler(ctx, { auctionId })
    );
    const more = await docsRead(t, (ctx) =>
      getMoreInSaleHandler(ctx, { auctionId })
    );

    // Sale + 100 lots; sale + 100 lots + counter; sale + 100 lots + 10 counters.
    expect(before).toBe(314);
    // Sale + counter.
    expect(summary).toBe(2);
    // Sale + 5 lots + their 10 counters, and only once the section is near.
    expect(more).toBe(16);
  });
});
