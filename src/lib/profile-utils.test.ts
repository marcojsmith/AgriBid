import { describe, expect, it } from "vitest";

import {
  PROFILE_FLAG_REASON_LABELS,
  REPORT_REASON_OPTIONS,
} from "./profile-utils";

describe("profile-utils", () => {
  it("offers the four current report reasons in order", () => {
    expect(REPORT_REASON_OPTIONS.map((o) => o.value)).toEqual([
      "misleading_listing",
      "suspected_fraud",
      "offensive_content",
      "other",
    ]);
  });

  it("labels every offered reason and the legacy ones", () => {
    for (const option of REPORT_REASON_OPTIONS) {
      expect(PROFILE_FLAG_REASON_LABELS[option.value]).toBe(option.label);
    }
    expect(PROFILE_FLAG_REASON_LABELS.fake_account).toContain("legacy");
  });
});
