import { describe, expect, it } from "vitest";

import {
  getMinIncrement,
  incrementAt,
  MAX_INCREMENT_BANDS,
  sameIncrementTable,
  shownMinIncrement,
  validateIncrementTable,
} from "./increment";
import type { IncrementBand } from "./increment";

const TABLE: IncrementBand[] = [
  { from: 0, increment: 100 },
  { from: 1000, increment: 250 },
  { from: 5000, increment: 1000 },
];

const lot = { minIncrement: 50, startingPrice: 500, currentPrice: 500 };

describe("incrementAt", () => {
  it("uses the lot's own increment without a table", () => {
    expect(incrementAt(900_000, lot)).toBe(50);
    expect(incrementAt(900_000, lot, undefined)).toBe(50);
  });

  it("keeps the fallback for a lot with no increment of its own", () => {
    expect(incrementAt(0, { minIncrement: 0, startingPrice: 500 })).toBe(100);
    expect(incrementAt(0, { minIncrement: 0, startingPrice: 20_000 })).toBe(
      500
    );
    expect(getMinIncrement(lot)).toBe(50);
  });

  it.each([
    [0, 100],
    [999, 100],
    [1000, 250],
    [1001, 250],
    [4999, 250],
    [5000, 1000],
    [10_000_000, 1000],
  ])("uses the band for a price of %i", (price, increment) => {
    expect(incrementAt(price, lot, TABLE)).toBe(increment);
  });
});

describe("shownMinIncrement", () => {
  it("is the stored increment without a table, even when it is 0", () => {
    expect(shownMinIncrement(lot)).toBe(50);
    expect(shownMinIncrement({ ...lot, minIncrement: 0 })).toBe(0);
  });

  it("is the band of the current price with a table", () => {
    expect(shownMinIncrement({ ...lot, currentPrice: 1000 }, TABLE)).toBe(250);
  });
});

describe("validateIncrementTable", () => {
  it("accepts a valid table", () => {
    expect(() => {
      validateIncrementTable(TABLE);
      validateIncrementTable([{ from: 0, increment: 1 }]);
    }).not.toThrow();
  });

  it("accepts an increment that stays the same in a higher band", () => {
    expect(() => {
      validateIncrementTable([
        { from: 0, increment: 100 },
        { from: 1000, increment: 100 },
      ]);
    }).not.toThrow();
  });

  it.each<[string, IncrementBand[], RegExp]>([
    ["an empty table", [], /at least one band/],
    ["a first band above 0", [{ from: 100, increment: 10 }], /start at R0/],
    [
      "an increment that falls as the price rises",
      [
        { from: 0, increment: 500 },
        { from: 1000, increment: 100 },
      ],
      /cannot be smaller/,
    ],
    [
      "a repeated price",
      [
        { from: 0, increment: 10 },
        { from: 0, increment: 20 },
      ],
      /higher than the one before/,
    ],
    [
      "prices out of order",
      [
        { from: 0, increment: 10 },
        { from: 500, increment: 20 },
        { from: 400, increment: 30 },
      ],
      /higher than the one before/,
    ],
    ["a zero increment", [{ from: 0, increment: 0 }], /whole rand/],
    ["a negative increment", [{ from: 0, increment: -5 }], /whole rand/],
    ["a fractional increment", [{ from: 0, increment: 10.5 }], /whole rand/],
    ["an infinite increment", [{ from: 0, increment: Infinity }], /whole rand/],
    ["a huge increment", [{ from: 0, increment: 1e11 }], /whole rand/],
    [
      "a fractional price",
      [
        { from: 0, increment: 10 },
        { from: 100.5, increment: 20 },
      ],
      /whole rand/,
    ],
    [
      "a price that is not a number",
      [
        { from: 0, increment: 10 },
        { from: NaN, increment: 20 },
      ],
      /whole rand/,
    ],
    [
      "too many bands",
      Array.from({ length: MAX_INCREMENT_BANDS + 1 }, (_, i) => ({
        from: i * 100,
        increment: 10,
      })),
      /at most/,
    ],
  ])("refuses %s", (_, table, message) => {
    expect(() => {
      validateIncrementTable(table);
    }).toThrow(message);
  });
});

describe("sameIncrementTable", () => {
  it("compares band by band", () => {
    expect(sameIncrementTable(undefined, undefined)).toBe(true);
    expect(sameIncrementTable(TABLE, [...TABLE])).toBe(true);
    expect(sameIncrementTable(TABLE, undefined)).toBe(false);
    expect(sameIncrementTable(undefined, TABLE)).toBe(false);
    expect(sameIncrementTable(TABLE, TABLE.slice(0, 2))).toBe(false);
    expect(
      sameIncrementTable(TABLE, [
        TABLE[0],
        TABLE[1],
        { from: 5000, increment: 2000 },
      ])
    ).toBe(false);
  });
});
