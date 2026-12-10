import { describe, expect, it } from "vitest";

import type { QueryCtx } from "../_generated/server";
import { readSales } from "./dashboardBusiness";

/** The index calls one `withIndex` made, in order. */
interface IndexRead {
  index: string;
  calls: string[];
}

/**
 * A context whose lot reads record the index range they ask for and return no
 * rows, so the range itself can be checked.
 *
 * @returns The context and the recorded reads
 */
function recordingCtx(): { ctx: QueryCtx; reads: IndexRead[] } {
  const reads: IndexRead[] = [];
  const db = {
    query: () => ({
      withIndex: (
        index: string,
        build: (q: Record<string, unknown>) => unknown
      ) => {
        const calls: string[] = [];
        const q: Record<string, unknown> = {};
        for (const op of ["eq", "gt", "gte", "lt", "lte"]) {
          q[op] = (field: string, value: unknown) => {
            calls.push(`${op}:${field}=${String(value)}`);
            return q;
          };
        }
        build(q);
        reads.push({ index, calls });
        return { take: () => Promise.resolve([]) };
      },
    }),
  };
  return { ctx: { db } as unknown as QueryCtx, reads };
}

describe("readSales index range", () => {
  it("leaves the current period open at the top, so a later settlement re-runs the query", async () => {
    const { ctx, reads } = recordingCtx();
    await readSales(ctx, { from: 100, to: 200 }, true);
    expect(reads).toHaveLength(2);
    for (const read of reads) {
      expect(read.index).toBe("by_status_settledAt");
      expect(
        read.calls.some((call) => call.startsWith("gte:settledAt=100"))
      ).toBe(true);
      expect(read.calls.some((call) => call.startsWith("lte:"))).toBe(false);
    }
  });

  it("closes a finished or fixed period at its end", async () => {
    const { ctx, reads } = recordingCtx();
    await readSales(ctx, { from: 100, to: 200 }, false);
    for (const read of reads) {
      expect(read.calls).toContain("lte:settledAt=200");
    }
  });
});
