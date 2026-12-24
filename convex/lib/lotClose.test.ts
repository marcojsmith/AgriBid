import { describe, expect, it } from "vitest";

import {
  lastDueLotNumber,
  lotCloseTime,
  MAX_LOT_CLOSE_GAP_SECONDS,
  scheduledLotCloseTime,
  validateLotCloseGap,
} from "./lotClose";

const END = 1_000_000;

describe("scheduledLotCloseTime", () => {
  it("is the sale's end for a sale without a gap, whatever the lot number", () => {
    expect(scheduledLotCloseTime({ lotNumber: 40 }, { endTime: END })).toBe(
      END
    );
  });

  it("adds the gap for each earlier lot number", () => {
    const sale = { endTime: END, lotCloseGapSeconds: 30 };

    expect(scheduledLotCloseTime({ lotNumber: 1 }, sale)).toBe(END);
    expect(scheduledLotCloseTime({ lotNumber: 2 }, sale)).toBe(END + 30_000);
    // A hole in the numbers leaves its slot empty: nobody else moves.
    expect(scheduledLotCloseTime({ lotNumber: 5 }, sale)).toBe(END + 120_000);
  });

  it("closes a lot with no number at the sale's end", () => {
    expect(
      scheduledLotCloseTime({}, { endTime: END, lotCloseGapSeconds: 30 })
    ).toBe(END);
  });
});

describe("lotCloseTime", () => {
  it("prefers the lot's own soft-close extension", () => {
    const sale = { endTime: END, lotCloseGapSeconds: 30 };

    expect(
      lotCloseTime({ lotNumber: 2, extendedEndTime: END + 45_000 }, sale)
    ).toBe(END + 45_000);
    expect(lotCloseTime({ lotNumber: 2 }, sale)).toBe(END + 30_000);
  });
});

describe("lastDueLotNumber", () => {
  const sale = { endTime: END, lotCloseGapSeconds: 30 };

  it("counts the lot numbers that have closed", () => {
    expect(lastDueLotNumber(sale, END)).toBe(1);
    expect(lastDueLotNumber(sale, END + 29_999)).toBe(1);
    expect(lastDueLotNumber(sale, END + 30_000)).toBe(2);
    expect(lastDueLotNumber(sale, END + 95_000)).toBe(4);
  });
});

describe("validateLotCloseGap", () => {
  it.each([1, 30, MAX_LOT_CLOSE_GAP_SECONDS])("accepts %d seconds", (gap) => {
    expect(() => {
      validateLotCloseGap(gap);
    }).not.toThrow();
  });

  it.each([0, -30, 1.5, MAX_LOT_CLOSE_GAP_SECONDS + 1, NaN, Infinity])(
    "rejects %d",
    (gap) => {
      expect(() => {
        validateLotCloseGap(gap);
      }).toThrow("whole number of seconds");
    }
  );
});
