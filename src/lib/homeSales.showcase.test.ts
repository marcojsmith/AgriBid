/// <reference types="vite/client" />

/**
 * `getHomeShowcase` picks Home's sales on the server so the lots can be asked
 * for together with the sales. Home only uses that answer when the pick matches
 * its own, so this holds the two rules against each other: a mismatch costs
 * every visit a second request.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import type { Id } from "../../convex/_generated/dataModel";
import { pickHomeSales } from "./homeSales";

const modules = import.meta.glob("../../convex/**/*.*s");

const NOW = 1_700_000_000_000;
const HOUR = 3_600_000;

/** One sale to seed: hours from now, and how many open lots it holds. */
interface Seed {
  start: number;
  end: number;
  lots?: number;
  /** Extends the first lot to this many hours from now. */
  extended?: number;
}

/**
 * Seeds the sales, then returns the sales the server read and the sales Home
 * would read from the same data.
 *
 * @param seeds - The sales, in insertion order
 * @returns Both picks, sorted (their order does not matter)
 */
async function picks(seeds: Seed[]) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (const { start, end, lots = 1, extended } of seeds) {
      const auctionId: Id<"auctions"> = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: NOW + start * HOUR,
        endTime: NOW + end * HOUR,
        createdBy: "admin",
        createdAt: NOW,
        updatedAt: NOW,
      });
      for (let i = 0; i < lots; i += 1) {
        await ctx.db.insert("lots", {
          title: "Lot",
          make: "Ford",
          model: "X",
          year: 2020,
          operatingHours: 1,
          location: "Free State",
          reservePrice: 0,
          startingPrice: 1,
          currentPrice: 1,
          minIncrement: 1,
          sellerId: "user_seller",
          status: "assigned",
          auctionId,
          images: { additional: [] },
          ...(i === 0 &&
            extended !== undefined && {
              extendedEndTime: NOW + extended * HOUR,
            }),
        });
      }
    }
  });

  const server = await t.query(api.auctions.getHomeShowcase, {});
  const { page } = await t.query(api.auctions.getPublishedAuctions, {
    status: "active",
    paginationOpts: { numItems: 12, cursor: null },
  });
  // As Home does: leave out a sale with no lot left, live ones first.
  const open = pickHomeSales(page, NOW).filter(
    (sale) => (sale.openLotCount ?? sale.lotCount) > 0
  );
  const live = open.filter((sale) => sale.bucket === "live");
  const own = (live.length > 0 ? live : open).slice(0, 4);
  return {
    server: [...server.saleIds].sort(),
    home: own.map((sale) => sale._id).sort(),
  };
}

describe("the server's pick of Home's sales", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, Seed[], number]>([
    [
      "more live sales than it takes, all closing together, one of them empty",
      [
        { start: -60, end: 5 },
        { start: -50, end: 5 },
        { start: -40, end: 5 },
        { start: -30, end: 5 },
        { start: -20, end: 5 },
        { start: -10, end: 5, lots: 0 },
        { start: -5, end: 5 },
        { start: -1, end: 5 },
      ],
      4,
    ],
    [
      "live sales closing at different times, beside an upcoming one",
      [
        { start: -5, end: 9 },
        { start: -5, end: 1 },
        { start: -5, end: 7 },
        { start: -5, end: 3 },
        { start: -5, end: 5 },
        { start: 1, end: 2 },
      ],
      4,
    ],
    [
      "upcoming sales only, some opening together",
      [
        { start: 3, end: 9 },
        { start: 2, end: 9 },
        { start: 2, end: 9 },
        { start: 2, end: 9 },
        { start: 2, end: 9 },
        { start: 1, end: 9, lots: 0 },
        { start: 2, end: 9 },
      ],
      4,
    ],
    [
      "a sale running on for an extended lot, and one that is over",
      [
        { start: -5, end: -1, extended: 1 },
        { start: -5, end: -1 },
        { start: -5, end: 5 },
      ],
      2,
    ],
    [
      "no live sale with a lot left",
      [
        { start: -5, end: 5, lots: 0 },
        { start: 1, end: 9 },
      ],
      1,
    ],
  ])("matches Home's with %s", async (_name, seeds, count) => {
    const result = await picks(seeds);
    expect(result.server).toEqual(result.home);
    expect(result.server).toHaveLength(count);
  });
});
