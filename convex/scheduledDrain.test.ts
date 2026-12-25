/// <reference types="vite/client" />

/**
 * Guards the `convex-test` patch: draining scheduled functions must wait as
 * long as the work takes. A scheduled function's first run imports its module,
 * which on a loaded machine can take seconds.
 */

import { setTimeout as sleep } from "node:timers/promises";

import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

/** Far longer than a fixed number of event loop turns lasts. */
const SLOW_LOAD_MS = 2_000;

afterEach(() => {
  vi.useRealTimers();
});

it("finishes a scheduled function whose module is slow to load", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, {
    ...modules,
    "./auctions/internal.ts": async () => {
      await sleep(SLOW_LOAD_MS);
      return await modules["./auctions/internal.ts"]();
    },
  });
  await t.run(async (ctx) => {
    await ctx.scheduler.runAfter(
      0,
      internal.auctions.internal.settleExpiredLots,
      {}
    );
  });

  await t.finishAllScheduledFunctions(vi.runAllTimers);

  const jobs = await t.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect()
  );
  expect(jobs.map((job) => job.state.kind)).toEqual(["success"]);
});
