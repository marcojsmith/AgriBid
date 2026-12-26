import { describe, expect, it } from "vitest";

import { isWatchVisible } from "./watchVisibility";

describe("card watch visibility", () => {
  it("follows closing time and final status", () => {
    expect(
      isWatchVisible({ status: "assigned", effectiveEndTime: 101 }, 100)
    ).toBe(true);
    expect(
      isWatchVisible({ status: "assigned", effectiveEndTime: 100 }, 100)
    ).toBe(false);
    expect(isWatchVisible({ status: "sold", effectiveEndTime: 101 }, 100)).toBe(
      false
    );
  });
});
