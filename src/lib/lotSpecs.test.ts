import { describe, expect, it } from "vitest";

import {
  buildSpecChanges,
  getLotSpecsError,
  parseDrive,
  parseOptionalNumber,
  parseSellerType,
} from "./lotSpecs";

describe("lotSpecs helpers", () => {
  it("parses select values and rejects unknown ones", () => {
    expect(parseDrive("4wd")).toBe("4wd");
    expect(parseDrive("")).toBeUndefined();
    expect(parseSellerType("dealer")).toBe("dealer");
    expect(parseSellerType("nope")).toBeUndefined();
  });

  it("parses optional numbers", () => {
    expect(parseOptionalNumber("")).toBeUndefined();
    expect(parseOptionalNumber("  ")).toBeUndefined();
    expect(parseOptionalNumber("12.5")).toBe(12.5);
  });

  describe("getLotSpecsError", () => {
    it("accepts empty and in-range specs", () => {
      expect(getLotSpecsError({})).toBeNull();
      expect(
        getLotSpecsError({
          powerKw: 2000,
          frontTyrePct: 0,
          rearTyrePct: 100,
          transmission: "x".repeat(100),
          serialNumber: "SN1",
        })
      ).toBeNull();
    });

    it("rejects out-of-range numbers", () => {
      expect(getLotSpecsError({ powerKw: 2001 })).toBe(
        "Power must be between 0 and 2000 kW"
      );
      expect(getLotSpecsError({ powerKw: -1 })).toContain("Power");
      expect(getLotSpecsError({ powerKw: Number.NaN })).toContain("Power");
      expect(getLotSpecsError({ frontTyrePct: 101 })).toBe(
        "Front tyre must be between 0 and 100%"
      );
      expect(getLotSpecsError({ rearTyrePct: 101 })).toBe(
        "Rear tyre must be between 0 and 100%"
      );
    });

    it("rejects over-long text", () => {
      expect(getLotSpecsError({ transmission: "x".repeat(101) })).toBe(
        "Transmission must be at most 100 characters"
      );
      expect(getLotSpecsError({ serialNumber: "x".repeat(101) })).toBe(
        "Serial number must be at most 100 characters"
      );
    });
  });

  describe("buildSpecChanges", () => {
    const saved = {
      powerKw: 90,
      drive: "4wd" as const,
      transmission: "CVT",
      frontTyrePct: 60,
      rearTyrePct: 40,
      serialNumber: "SN1",
    };

    it("sends nothing when nothing changed", () => {
      expect(buildSpecChanges(saved, { ...saved })).toEqual({});
      expect(buildSpecChanges({}, { transmission: "  " })).toEqual({});
    });

    it("sends only changed values, trimmed", () => {
      expect(
        buildSpecChanges(saved, { ...saved, powerKw: 0, serialNumber: " X " })
      ).toEqual({ powerKw: 0, serialNumber: "X" });
    });

    it("sends null for a saved value that was blanked", () => {
      expect(
        buildSpecChanges(saved, {
          powerKw: undefined,
          drive: undefined,
          transmission: " ",
          frontTyrePct: undefined,
          rearTyrePct: undefined,
          serialNumber: "",
        })
      ).toEqual({
        powerKw: null,
        drive: null,
        transmission: null,
        frontTyrePct: null,
        rearTyrePct: null,
        serialNumber: null,
      });
    });
  });
});
