import { describe, expect, it } from "vitest";

import { formatRandToCent, roundToCents, toCents } from "./money";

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

  it("uses the separator it is given", () => {
    expect(formatRandToCent(2_835.68, NBSP)).toBe(`R${NBSP}2${NBSP}835,68`);
  });
});
