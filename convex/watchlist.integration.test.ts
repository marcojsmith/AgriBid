/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  getWatchedLotIdsForLotsHandler,
  getWatchedLotIdsHandler,
  isWatchedHandler,
} from "./watchlist";
import schema from "./schema";
import { getWatcherCount } from "./lib/lotCounters";

const modules = import.meta.glob("./**/*.*s");

describe("bounded watch lookups", () => {
  it("increments the watcher count only once for concurrent desired watches", async () => {
    const t = convexTest(schema, modules);
    const lotId = await t.run((ctx) =>
      ctx.db.insert("lots", {
        title: "Lot",
        make: "Make",
        model: "Model",
        year: 2020,
        operatingHours: 0,
        location: "Town",
        reservePrice: 1,
        startingPrice: 1,
        currentPrice: 1,
        minIncrement: 1,
        sellerId: "seller",
        status: "unsold",
        images: [],
      })
    );
    const alice = t.withIdentity({ subject: "alice" });
    await Promise.all([
      alice.mutation(api.watchlist.toggleWatchlist, {
        lotId,
        viewerId: "alice",
        watching: true,
      }),
      alice.mutation(api.watchlist.toggleWatchlist, {
        lotId,
        viewerId: "alice",
        watching: true,
      }),
    ]);
    expect(await t.run((ctx) => getWatcherCount(ctx, lotId))).toBe(1);
    const rows = await t.run((ctx) =>
      ctx.db
        .query("watchlist")
        .withIndex("by_user_lot", (q) =>
          q.eq("userId", "alice").eq("lotId", lotId)
        )
        .collect()
    );
    expect(rows).toHaveLength(1);
  });
  it("finds watches beyond 1000 and never returns another user's watches", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const lots = [];
      for (let i = 0; i < 1002; i++) {
        const lotId = await ctx.db.insert("lots", {
          title: `Lot ${String(i)}`,
          make: "Make",
          model: "Model",
          year: 2020,
          operatingHours: 0,
          location: "Town",
          reservePrice: 1,
          startingPrice: 1,
          currentPrice: 1,
          minIncrement: 1,
          sellerId: "seller",
          status: "draft",
          images: [],
        });
        lots.push(lotId);
        if (i < 1001)
          await ctx.db.insert("watchlist", { userId: "alice", lotId });
      }
      await ctx.db.insert("watchlist", { userId: "bob", lotId: lots[1001] });
      return lots;
    });
    const args = { lotIds: [ids[1000], ids[1001]] };
    await expect(
      t
        .withIdentity({ subject: "bob" })
        .mutation(api.watchlist.toggleWatchlist, {
          lotId: ids[1001],
          viewerId: "alice",
        })
    ).rejects.toThrow("Account changed");
    const bob = t.withIdentity({ subject: "bob" });
    await Promise.all([
      bob.mutation(api.watchlist.toggleWatchlist, {
        lotId: ids[1001],
        viewerId: "bob",
        watching: true,
      }),
      bob.mutation(api.watchlist.toggleWatchlist, {
        lotId: ids[1001],
        viewerId: "bob",
        watching: true,
      }),
    ]);
    expect(
      await t.withIdentity({ subject: "bob" }).query(api.watchlist.isWatched, {
        lotId: ids[1001],
      })
    ).toBe(true);
    expect(
      await t
        .withIdentity({ subject: "alice" })
        .query(api.watchlist.getWatchedLotIdsForLots, args)
    ).toEqual([ids[1000]]);
    expect(
      await t
        .withIdentity({ subject: "bob" })
        .query(api.watchlist.getWatchedLotIdsForLots, args)
    ).toEqual([ids[1001]]);
    expect(await t.query(api.watchlist.getWatchedLotIdsForLots, args)).toEqual(
      []
    );
    expect(
      await t
        .withIdentity({ subject: "alice" })
        .query(api.watchlist.getWatchedLotIdsForLots, {
          ...args,
          viewerId: "bob",
        })
    ).toBeNull();
    expect(
      await t
        .withIdentity({ subject: "alice" })
        .query(api.watchlist.isWatched, { lotId: ids[1000] })
    ).toBe(true);
    const legacy = await t
      .withIdentity({ subject: "alice" })
      .query(api.watchlist.getWatchedLotIds, {});
    expect(legacy).toHaveLength(1000);
    expect(legacy).not.toContain(ids[1000]);

    // Count watch documents returned by the real indexed reads, separately
    // from probes that miss. The same 500 rows support each comparison.
    await t.run(async (ctx) => {
      for (const lotId of ids.slice(0, 500))
        await ctx.db.insert("watchlist", { userId: "carol", lotId });
      for (const lotId of ids.slice(0, 3))
        await ctx.db.insert("watchlist", { userId: "small", lotId });
    });
    const measurement = await t
      .withIdentity({ subject: "carol" })
      .run(async (ctx) => {
        let documents = 0;
        let probes = 0;
        const instrumented = {
          ...ctx,
          db: {
            query: () => ({
              withIndex: (
                _index: string,
                apply: (q: {
                  eq: (key: string, value: string) => unknown;
                }) => unknown
              ) => {
                let userId = "";
                let lotId = "" as Id<"lots">;
                const bounds = {
                  eq: (key: string, value: string) => {
                    if (key === "userId") userId = value;
                    if (key === "lotId") lotId = value as Id<"lots">;
                    return bounds;
                  },
                };
                apply(bounds);
                return {
                  first: async () => {
                    probes++;
                    const row = await ctx.db
                      .query("watchlist")
                      .withIndex("by_user_lot", (q) =>
                        q.eq("userId", userId).eq("lotId", lotId)
                      )
                      .first();
                    if (row) documents++;
                    return row;
                  },
                  take: async (limit: number) => {
                    const rows = await ctx.db
                      .query("watchlist")
                      .withIndex("by_user", (q) => q.eq("userId", userId))
                      .take(limit);
                    documents += rows.length;
                    return rows;
                  },
                };
              },
            }),
          },
        } as unknown as QueryCtx;
        const all = await getWatchedLotIdsHandler(instrumented);
        const baseline = {
          documents,
          probes,
          bytes: new TextEncoder().encode(JSON.stringify(all)).length,
        };
        documents = 0;
        probes = 0;
        await isWatchedHandler(instrumented, { lotId: ids[0] });
        const single = { documents, probes };
        documents = 0;
        probes = 0;
        const readPage = async (context: QueryCtx, lotIds: Id<"lots">[]) => {
          const first = await getWatchedLotIdsForLotsHandler(context, {
            lotIds: lotIds.slice(0, 12),
          });
          const second = await getWatchedLotIdsForLotsHandler(context, {
            lotIds: lotIds.slice(12, 24),
          });
          return (
            new TextEncoder().encode(JSON.stringify(first)).length +
            new TextEncoder().encode(JSON.stringify(second)).length
          );
        };
        const gridBytes = await readPage(instrumented, [
          ...ids.slice(0, 6),
          ...ids.slice(500, 506),
          ...ids.slice(6, 12),
          ...ids.slice(506, 512),
        ]);
        const firstPage = {
          documents,
          probes,
          bytes: gridBytes,
        };
        const nextBytes = await readPage(instrumented, [
          ...ids.slice(12, 18),
          ...ids.slice(512, 518),
          ...ids.slice(18, 24),
          ...ids.slice(518, 524),
        ]);
        const twoPages = {
          documents,
          probes,
          bytes: firstPage.bytes + nextBytes,
        };
        const small = {
          ...instrumented,
          auth: {
            getUserIdentity: () => Promise.resolve({ subject: "small" }),
          },
        } as unknown as QueryCtx;
        documents = 0;
        probes = 0;
        const smallAll = await getWatchedLotIdsHandler(small);
        const smallBaseline = {
          documents,
          probes,
          bytes: new TextEncoder().encode(JSON.stringify(smallAll)).length,
        };
        documents = 0;
        probes = 0;
        const smallGridBytes = await readPage(small, ids.slice(0, 24));
        return {
          baseline,
          single,
          grid: firstPage,
          twoPages,
          smallBaseline,
          smallGrid: {
            documents,
            probes,
            bytes: smallGridBytes,
          },
        };
      });
    expect(measurement.baseline.documents).toBe(500);
    expect(measurement.single).toEqual({ documents: 1, probes: 1 });
    expect(measurement.grid).toMatchObject({ documents: 12, probes: 24 });
    expect(measurement.twoPages).toMatchObject({ documents: 24, probes: 48 });
    expect(measurement.smallBaseline.documents).toBe(3);
    expect(measurement.smallGrid).toMatchObject({ documents: 3, probes: 24 });
    console.info("500-watch measurement:", measurement);
  }, 30000);
});
