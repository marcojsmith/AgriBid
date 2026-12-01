import { describe, expect, it } from "vitest";

import {
  formatRandToCent,
  hasRatePrecision,
  percentOfCents,
  rateUnits,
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

  it("turns a fraction or a percentage into the same rate units", () => {
    expect(rateUnits(0.08, "fraction")).toBe(80_000);
    expect(rateUnits(8, "percent")).toBe(80_000);
    expect(rateUnits(0.015, "fraction")).toBe(15_000);
    expect(rateUnits(1.5, "percent")).toBe(15_000);
    // Exactly four decimal places of a percentage.
    expect(rateUnits(0.080049, "fraction")).toBe(80_049);
    expect(rateUnits(8.0049, "percent")).toBe(80_049);
    expect(rateUnits(0.123456, "fraction")).toBe(123_456);
    expect(rateUnits(12.3456, "percent")).toBe(123_456);
    expect(rateUnits(0.000001, "fraction")).toBe(1);
    expect(rateUnits(0.0001, "percent")).toBe(1);
    expect(rateUnits(1, "fraction")).toBe(1_000_000);
    expect(rateUnits(100, "percent")).toBe(1_000_000);
  });

  it("rounds a finer stored rate half up, the same in either form", () => {
    // 0.00645% (stored before input was limited to 4 decimal places).
    expect(rateUnits(0.0000645, "fraction")).toBe(65);
    expect(rateUnits(0.00645, "percent")).toBe(65);
    expect(rateUnits(0.00645 / 100, "fraction")).toBe(65);
    expect(rateUnits(0.0000644, "fraction")).toBe(64);
    expect(rateUnits(8.000049, "percent")).toBe(80_000);
    expect(rateUnits(0.08000049, "fraction")).toBe(80_000);
    expect(rateUnits(6.45e-9, "fraction")).toBe(0);
    expect(rateUnits(6.45e-7, "fraction")).toBe(1);
  });

  it("ignores the noise float arithmetic adds to a rate", () => {
    expect(rateUnits(1.1 / 100, "fraction")).toBe(11_000);
    expect(rateUnits(0.07 * 100, "percent")).toBe(70_000);
    expect(rateUnits(12.3456 / 100, "fraction")).toBe(123_456);
  });

  it("gives no rate units for nothing, a negative or a non-finite rate", () => {
    expect(rateUnits(0, "percent")).toBe(0);
    expect(rateUnits(-8, "percent")).toBe(0);
    expect(rateUnits(Number.NaN, "fraction")).toBe(0);
    expect(rateUnits(Number.POSITIVE_INFINITY, "percent")).toBe(0);
  });

  it("allows at most four decimal places of a percentage", () => {
    expect(hasRatePrecision(8.0049, "percent")).toBe(true);
    expect(hasRatePrecision(0.080049, "fraction")).toBe(true);
    expect(hasRatePrecision(12.3456, "percent")).toBe(true);
    expect(hasRatePrecision(0.0001, "percent")).toBe(true);
    expect(hasRatePrecision(0, "percent")).toBe(true);
    expect(hasRatePrecision(1.1 / 100, "fraction")).toBe(true);
    expect(hasRatePrecision(8.000049, "percent")).toBe(false);
    expect(hasRatePrecision(0.08000049, "fraction")).toBe(false);
    expect(hasRatePrecision(0.00645, "percent")).toBe(false);
    expect(hasRatePrecision(0.0000645, "fraction")).toBe(false);
    expect(hasRatePrecision(Number.NaN, "percent")).toBe(false);
    expect(hasRatePrecision(-8, "percent")).toBe(false);
  });

  it("takes a share of cents exactly, rounding half up", () => {
    // 1.5% of R 1 001 is 1 501.5 cents; 1001 * 0.015 * 100 reads 1501.4999.
    expect(percentOfCents(100_100, rateUnits(1.5, "percent"))).toBe(1502);
    expect(percentOfCents(107_900, rateUnits(1.5, "percent"))).toBe(1619);
    expect(percentOfCents(101_300, rateUnits(7.5, "percent"))).toBe(7598);
    // 15% VAT on R 25,10 is 376.5 cents.
    expect(percentOfCents(2510, rateUnits(15, "percent"))).toBe(377);
    expect(percentOfCents(2509, rateUnits(15, "percent"))).toBe(376);
    expect(percentOfCents(99_999_900, rateUnits(8, "percent"))).toBe(7_999_992);
    // 8.0049% of R 1 000 000.
    expect(percentOfCents(100_000_000, rateUnits(8.0049, "percent"))).toBe(
      8_004_900
    );
    expect(percentOfCents(10_000, rateUnits(0, "percent"))).toBe(0);
    expect(percentOfCents(0, rateUnits(8, "percent"))).toBe(0);
  });

  it("treats a negative or non-finite amount of cents as nothing", () => {
    expect(percentOfCents(-100, rateUnits(8, "percent"))).toBe(0);
    expect(percentOfCents(Number.NaN, rateUnits(8, "percent"))).toBe(0);
  });

  it("uses the separator it is given", () => {
    expect(formatRandToCent(2_835.68, NBSP)).toBe(`R${NBSP}2${NBSP}835,68`);
  });
});
