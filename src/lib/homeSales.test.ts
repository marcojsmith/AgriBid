import { describe, it, expect } from "vitest";

import {
  formatLotCount,
  pickHomeSales,
  telLink,
  whatsappLink,
} from "./homeSales";

const NOW = 1_000_000;
const sale = (
  id: string,
  over: Partial<{
    status: "draft" | "published" | "closed";
    startTime: number;
    endTime: number;
    effectiveEndTime: number;
  }> = {}
) => ({
  id,
  status: "published" as const,
  startTime: NOW - 10,
  endTime: NOW + 100,
  effectiveEndTime: NOW + 100,
  ...over,
});

describe("pickHomeSales", () => {
  it("returns nothing when nothing is open", () => {
    expect(
      pickHomeSales(
        [sale("a", { endTime: NOW - 1, effectiveEndTime: NOW - 1 })],
        NOW
      )
    ).toEqual([]);
  });

  it("puts live sales first by close, then upcoming by opening", () => {
    const open = pickHomeSales(
      [
        sale("later-upcoming", {
          startTime: NOW + 500,
          endTime: NOW + 900,
          effectiveEndTime: NOW + 900,
        }),
        sale("live-late", { effectiveEndTime: NOW + 300 }),
        sale("soon-upcoming", {
          startTime: NOW + 200,
          endTime: NOW + 900,
          effectiveEndTime: NOW + 900,
        }),
        sale("live-soon", { effectiveEndTime: NOW + 50 }),
        sale("ended", { endTime: NOW - 1, effectiveEndTime: NOW - 1 }),
        sale("draft", { status: "draft" }),
      ],
      NOW
    );
    expect(open.map((s) => [s.id, s.bucket])).toEqual([
      ["live-soon", "live"],
      ["live-late", "live"],
      ["soon-upcoming", "upcoming"],
      ["later-upcoming", "upcoming"],
    ]);
  });
});

describe("formatLotCount", () => {
  it("words one, many and capped counts", () => {
    expect(formatLotCount(1)).toBe("1 lot");
    expect(formatLotCount(85)).toBe("85 lots");
    expect(formatLotCount(100, true)).toBe("100+ lots");
  });
});

describe("whatsappLink / telLink", () => {
  it("keeps digits only for wa.me", () => {
    expect(whatsappLink("+27 83 700 0000")).toBe("https://wa.me/27837000000");
  });
  it("returns undefined for empty input", () => {
    expect(whatsappLink("")).toBeUndefined();
    expect(whatsappLink(null)).toBeUndefined();
    expect(telLink(undefined)).toBeUndefined();
  });
  it("builds a tel link", () => {
    expect(telLink("083 7 000 000")).toBe("tel:0837000000");
  });
});
