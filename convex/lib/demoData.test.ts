import { describe, expect, it } from "vitest";

import {
  DEMO_BIDDER_IDS,
  DEMO_BIDDER_PREFIX,
  DEMO_CATALOGUE_SEED_PREFIX,
  isDemoBidder,
  isRetiredDemoLot,
} from "./demoData";

describe("demo data marks", () => {
  it("keeps the prefix stored rows carry", () => {
    expect(DEMO_CATALOGUE_SEED_PREFIX).toBe("wbt:");
  });

  it("recognises demo bidder ids only", () => {
    for (const id of DEMO_BIDDER_IDS) expect(isDemoBidder(id)).toBe(true);
    expect(DEMO_BIDDER_PREFIX).toBe("mock-");
    expect(isDemoBidder("user_2abc")).toBe(false);
  });

  it("calls a seeded lot outside the demo catalogue retired", () => {
    expect(isRetiredDemoLot({ seedId: "jd-s780" })).toBe(true);
    expect(isRetiredDemoLot({ seedId: "wbt:lot:1" })).toBe(false);
    expect(isRetiredDemoLot({})).toBe(false);
  });
});
