import { describe, it, expect } from "vitest";

import { resolveLotSellerType, sellerLabelFor } from "./sellerLabel";

describe("sellerLabelFor", () => {
  it("labels a dealer as Dealer", () => {
    expect(sellerLabelFor("dealer")).toBe("Dealer");
  });

  it.each(["private_farmer", "farming_business", undefined] as const)(
    "labels %s as Private seller",
    (type) => {
      expect(sellerLabelFor(type)).toBe("Private seller");
    }
  );
});

describe("resolveLotSellerType", () => {
  const profile = { sellerType: "dealer" as const };

  it("uses the lot snapshot over the live profile once assigned", () => {
    expect(
      resolveLotSellerType({ sellerType: "private_farmer" }, profile)
    ).toBe("private_farmer");
  });

  it("falls back to the live profile when the lot has no type snapshot", () => {
    expect(resolveLotSellerType({}, profile)).toBe("dealer");
  });

  it("returns no type when never assigned and the profile is missing", () => {
    expect(resolveLotSellerType({}, null)).toBeUndefined();
  });
});
