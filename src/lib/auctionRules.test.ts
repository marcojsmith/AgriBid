import { describe, it, expect } from "vitest";

import {
  PAY_BY_BUSINESS_DAYS,
  SOFT_CLOSE_THRESHOLD_MS,
} from "../../convex/constants";
import {
  COLLECTION_WINDOW_DAYS,
  PAY_BY_WINDOW_TEXT,
  SOFT_CLOSE_MINUTES,
  businessDaysText,
  softCloseRule,
} from "./auctionRules";

describe("auctionRules", () => {
  it("derives the soft-close minutes from the backend constant", () => {
    expect(SOFT_CLOSE_MINUTES * 60_000).toBe(SOFT_CLOSE_THRESHOLD_MS);
    expect(SOFT_CLOSE_MINUTES).toBe(2);
  });

  it("words the soft-close rule from that constant", () => {
    expect(softCloseRule()).toBe(
      "A bid in the last 2 minutes restarts a 2-minute countdown"
    );
  });

  it("states the pay-by window from the backend's enforced constant", () => {
    expect(PAY_BY_BUSINESS_DAYS).toBe(2);
    expect(PAY_BY_WINDOW_TEXT).toBe("2 business days");
  });

  it("words business days in the singular for one day", () => {
    expect(businessDaysText(1)).toBe("1 business day");
    expect(businessDaysText(2)).toBe("2 business days");
  });

  it("states the collection window", () => {
    expect(COLLECTION_WINDOW_DAYS).toBe(7);
  });
});
