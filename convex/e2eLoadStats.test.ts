// @vitest-environment node
import { describe, expect, it } from "vitest";

import { percentile, reachedAt, summarise } from "../e2e/loadStats.mjs";

const bid = (
  ms: number,
  outcome: "accepted" | "outbid" | "refused" | "error" = "accepted"
) => ({ ms, outcome });

describe("percentile", () => {
  it("takes the nearest rank, whatever the order", () => {
    const values = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(percentile(values, 95)).toBe(19);
    expect(percentile(values, 100)).toBe(20);
    expect(percentile([7], 50)).toBe(7);
  });

  it("is null with no samples", () => {
    expect(percentile([], 95)).toBeNull();
  });
});

describe("summarise", () => {
  it("meets the target when both p95s are under it", () => {
    const summary = summarise([bid(50), bid(60), bid(70, "outbid")]);
    expect(summary).toMatchObject({
      submitted: 3,
      accepted: 2,
      outbid: 1,
      p95: 70,
      acceptedP95: 60,
      met: true,
    });
  });

  it("says when the accepted p95 is only the slowest sample", () => {
    const some = (n: number) => Array.from({ length: n }, () => bid(10));
    expect(summarise(some(19)).acceptedP95IsMax).toBe(true);
    expect(summarise(some(20)).acceptedP95IsMax).toBe(false);
  });

  it("misses when accepted bids are slow, however fast the refusals", () => {
    const bids = [
      bid(300),
      ...Array.from({ length: 99 }, () => bid(5, "outbid")),
    ];
    expect(summarise(bids)).toMatchObject({ p95: 5, met: false });
  });

  it("misses at 200 ms, on an error and with nothing accepted", () => {
    expect(summarise([bid(200)]).met).toBe(false);
    expect(summarise([bid(10), bid(10, "error")]).met).toBe(false);
    expect(summarise([bid(10), bid(10, "refused")]).met).toBe(false);
    expect(summarise([bid(10, "outbid")]).met).toBe(false);
    expect(summarise([]).met).toBe(false);
  });
});

describe("reachedAt", () => {
  it("stops at the first level that missed", () => {
    expect(
      reachedAt([
        { bidders: 10, met: true },
        { bidders: 25, met: false },
        { bidders: 50, met: true },
      ])
    ).toBe(10);
    expect(reachedAt([{ bidders: 10, met: false }])).toBeNull();
  });
});
