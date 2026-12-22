import { describe, expect, it } from "vitest";

import { isPayByOverdue } from "./payBy";

const at = (iso: string) => Date.parse(`${iso}+02:00`);

describe("isPayByOverdue", () => {
  it("is not late at any time on the pay-by day in South Africa", () => {
    const payBy = at("2026-12-22T10:00:00");
    expect(isPayByOverdue(payBy, at("2026-12-21T23:59:59"))).toBe(false);
    expect(isPayByOverdue(payBy, at("2026-12-22T10:00:01"))).toBe(false);
    expect(isPayByOverdue(payBy, at("2026-12-22T23:59:59.999"))).toBe(false);
  });

  it("is late from South African midnight, not UTC midnight", () => {
    const payBy = at("2026-12-22T10:00:00");
    expect(isPayByOverdue(payBy, at("2026-12-23T00:00:00"))).toBe(true);
    expect(isPayByOverdue(payBy, Date.parse("2026-12-22T22:00:00Z"))).toBe(
      true
    );
  });

  it("reads an early-morning deadline as its South African day", () => {
    // 01:00 SAST on the 23rd is still the 22nd in UTC.
    const payBy = at("2026-12-23T01:00:00");
    expect(isPayByOverdue(payBy, at("2026-12-23T12:00:00"))).toBe(false);
  });
});
