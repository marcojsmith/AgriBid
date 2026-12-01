import { describe, expect, it } from "vitest";

import {
  formatRandToCent,
  percentOfCents,
  roundToCents,
  toCents,
} from "./money";

const NBSP = String.fromCharCode(0xa0);

describe("money", () => {
  it("rounds to cents", () => {
    expect(toCents(249.84)).toBe(24_984);
    expect(roundToCents(37.476)).toBe(37.48);
    expect(roundToCents(1.005 + 0.0001)).toBe(1.01);
  });

  it("shows cents only when there are some", () => {
    expect(formatRandToCent(47_216)).toBe("R 47 216");
    expect(formatRandToCent(2_835.68)).toBe("R 2 835,68");
    expect(formatRandToCent(37.4)).toBe("R 37,40");
    expect(formatRandToCent(0.05)).toBe("R 0,05");
    expect(formatRandToCent(1_234_567.891)).toBe("R 1 234 567,89");
  });

  it("signs negatives and never shows -R 0", () => {
    expect(formatRandToCent(-100.5)).toBe("-R 100,50");
    expect(formatRandToCent(-0.001)).toBe("R 0");
  });

  it("takes a percentage of cents exactly, rounding half up", () => {
    // 1.5% of R 1 001 is 1 501.5 cents; 1001 * 0.015 * 100 reads 1501.4999.
    expect(percentOfCents(100_100, 1.5)).toBe(1502);
    expect(percentOfCents(107_900, 1.5)).toBe(1619);
    expect(percentOfCents(101_300, 7.5)).toBe(7598);
    // 15% VAT on R 25,10 is 376.5 cents.
    expect(percentOfCents(2510, 15)).toBe(377);
    expect(percentOfCents(2509, 15)).toBe(376);
    expect(percentOfCents(99_999_900, 8)).toBe(7_999_992);
    // A rate carried as a fraction picks up float noise (0.07 * 100).
    expect(percentOfCents(10_000, 0.07 * 100)).toBe(700);
    expect(percentOfCents(10_000, 0)).toBe(0);
    expect(percentOfCents(0, 8)).toBe(0);
  });

  it("treats a negative or non-finite percentage of cents as nothing", () => {
    expect(percentOfCents(-100, 8)).toBe(0);
    expect(percentOfCents(10_000, -8)).toBe(0);
    expect(percentOfCents(Number.NaN, 8)).toBe(0);
    expect(percentOfCents(10_000, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("uses the separator it is given", () => {
    expect(formatRandToCent(2_835.68, NBSP)).toBe(`R${NBSP}2${NBSP}835,68`);
  });
});
