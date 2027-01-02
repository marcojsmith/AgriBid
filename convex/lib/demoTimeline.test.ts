import { describe, expect, it } from "vitest";

import { MS_PER_DAY } from "../constants";
import type { Id } from "../_generated/dataModel";
import { DEMO_BIDDER_IDS } from "./demoData";
import {
  FEATURED_DEMO_BID_COUNT,
  countLotImages,
  pickShowcaseLots,
  planDemoBids,
  saleWindow,
  shiftTimestamp,
} from "./demoTimeline";

describe("pickShowcaseLots", () => {
  const good = (title: string, startingPrice: number, photoCount = 5) => ({
    title,
    startingPrice,
    photoCount,
  });

  it("takes the dearest lots with enough photos, skipping non-runners", () => {
    const picks = pickShowcaseLots(
      [
        good("Cheap implement", 5_000),
        good("Tractor Loader - NON RUNNER", 900_000),
        good("Combine harvester", 800_000),
        good("Tractor", 300_000, 3),
        good("Tractor 2", 400_000),
        { ...good("Plough", 600_000), description: "Selling as scrap" },
      ],
      2
    );
    expect(picks).toEqual([2, 4]);
  });

  it("returns fewer when too few qualify", () => {
    expect(pickShowcaseLots([good("Spares tractor", 1)], 5)).toEqual([]);
  });
});

describe("re-timing", () => {
  const now = Date.UTC(2026, 10, 23, 12, 0, 0);

  it("keeps the live sale live and the upcoming sale ahead", () => {
    const live = saleWindow("live", 0, now);
    expect(live.status).toBe("published");
    expect(live.startTime).toBeLessThan(now);
    // Must outlast the weekly reset (7 days) or the settle cron would
    // settle and detach the lots before the reset re-times them.
    expect(live.endTime - now).toBeGreaterThan(7 * MS_PER_DAY);
    const upcoming = saleWindow("upcoming", 0, now);
    expect(upcoming.endTime - now).toBeGreaterThan(7 * MS_PER_DAY);
    expect(upcoming.startTime).toBeGreaterThan(now);
    expect(upcoming.endTime).toBeGreaterThan(upcoming.startTime);
  });

  it("spaces closed sales in the past, newest first", () => {
    const first = saleWindow("closed", 1, now);
    const second = saleWindow("closed", 2, now);
    expect(first.status).toBe("closed");
    expect(first.endTime).toBeLessThan(now);
    expect(second.endTime).toBeLessThan(first.startTime);
    expect(saleWindow("closed", 0, now).endTime).toBe(first.endTime);
  });

  it("is idempotent for a fixed now and shifts timestamps consistently", () => {
    expect(saleWindow("live", 0, now)).toEqual(saleWindow("live", 0, now));
    expect(shiftTimestamp(1000, 500)).toBe(1500);
    expect(shiftTimestamp(undefined, 500)).toBeUndefined();
  });
});

describe("planDemoBids", () => {
  it("plans ascending bids by rotating bidders", () => {
    const bids = planDemoBids(100000, 2500, 1);
    expect(bids.length).toBeGreaterThanOrEqual(2);
    expect(bids.length).toBeLessThanOrEqual(4);
    expect(bids.map((b) => b.amount)).toEqual(
      [...bids.map((b) => b.amount)].sort((a, b) => a - b)
    );
    expect(bids[0].amount).toBe(102500);
    expect(new Set(bids.map((b) => b.bidderId)).size).toBe(bids.length);
    expect(bids[0].agoMs).toBeGreaterThan(bids[bids.length - 1].agoMs);
  });

  it("keeps the default bid count of 2 + seed % 3 for every seed", () => {
    for (let seed = 0; seed < 9; seed++) {
      const bids = planDemoBids(100000, 2500, seed);
      expect(bids).toHaveLength(2 + (seed % 3));
      expect(bids[bids.length - 1].amount).toBe(100000 + bids.length * 2500);
    }
  });

  it("plans an explicit count: the featured lot gets 8 bids to start + 8 increments", () => {
    expect(FEATURED_DEMO_BID_COUNT).toBe(8);
    const bids = planDemoBids(100000, 2500, 2, FEATURED_DEMO_BID_COUNT);
    expect(bids).toHaveLength(8);
    expect(bids[0].amount).toBe(102500);
    expect(bids[7].amount).toBe(100000 + 8 * 2500);
    bids.forEach((bid, i) => {
      expect(bid.amount).toBe(100000 + (i + 1) * 2500);
    });
  });

  it("steps each bid by the sale's increment table when there is one", () => {
    const bids = planDemoBids(500, 2500, 0, 3, [
      { from: 0, increment: 100 },
      { from: 700, increment: 250 },
    ]);
    expect(bids.map((bid) => bid.amount)).toEqual([600, 700, 950]);
  });

  it("spaces an explicit count over the last two days, oldest first", () => {
    const bids = planDemoBids(100000, 2500, 2, FEATURED_DEMO_BID_COUNT);
    const agos = bids.map((bid) => bid.agoMs);
    // Strictly decreasing: sorted newest-first and no two bids at the same time.
    expect(agos).toEqual([...agos].sort((a, b) => b - a));
    expect(new Set(agos).size).toBe(agos.length);
    expect(Math.max(...agos)).toBeLessThanOrEqual(2 * MS_PER_DAY);
    expect(Math.min(...agos)).toBeGreaterThan(0);
  });

  it("uses only demo bidders with consecutive bidders always distinct", () => {
    for (const count of [1, 2, 3, 4, 6, 8, 12]) {
      for (let seed = 0; seed < 6; seed++) {
        const bids = planDemoBids(100000, 2500, seed, count);
        expect(bids).toHaveLength(count);
        for (const bid of bids) {
          expect(DEMO_BIDDER_IDS).toContain(bid.bidderId);
        }
        // Walk the plan once: no bid may repeat the bidder before it.
        const repeats = bids.reduce(
          (acc, bid) => ({
            previous: bid.bidderId,
            repeated: acc.repeated || bid.bidderId === acc.previous,
          }),
          { previous: "", repeated: false }
        );
        expect(repeats.repeated).toBe(false);
      }
    }
  });

  it("rejects a bid count that is not a positive whole number", () => {
    expect(() => planDemoBids(100000, 2500, 1, 0)).toThrow(RangeError);
    expect(() => planDemoBids(100000, 2500, 1, 1.5)).toThrow(RangeError);
    expect(() => planDemoBids(100000, 2500, 1, Number.NaN)).toThrow(RangeError);
  });
});

describe("countLotImages", () => {
  const id = (value: string) => value as Id<"_storage">;

  it("counts the list and the named-slot shapes", () => {
    expect(countLotImages([id("a"), id("b")])).toBe(2);
    expect(countLotImages({ front: id("a"), additional: [id("b")] })).toBe(2);
    expect(countLotImages({ additional: [] })).toBe(0);
  });
});
