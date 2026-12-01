import { describe, expect, it } from "vitest";

import { SELLER_PAYOUT_CASES } from "@/test/sellerPayoutCases";

import {
  DEFAULT_VAT_RATE_PCT,
  calculateBuyerTotal,
  parseVatRate,
  calculateSellerPayout,
  premiumFromRate,
} from "./vat";

describe("calculateBuyerTotal: VAT only on the premium", () => {
  it("matches the worked R 400 000 example for every seller", () => {
    expect(
      calculateBuyerTotal({ bid: 400_000, premium: 48_000, vatRatePct: 15 })
    ).toEqual({ bid: 400_000, premium: 48_000, vat: 7_200, total: 455_200 });
  });

  it("never charges VAT on the bid", () => {
    expect(
      calculateBuyerTotal({ bid: 400_000, premium: 0, vatRatePct: 15 })
    ).toEqual({ bid: 400_000, premium: 0, vat: 0, total: 400_000 });
  });
});

describe("calculateBuyerTotal", () => {
  it("still rounds every buyer amount to whole rand (seller cents do not apply)", () => {
    expect(
      calculateBuyerTotal({ bid: 3_123.4, premium: 374.76, vatRatePct: 15 })
    ).toEqual({ bid: 3_123, premium: 375, vat: 56, total: 3_554 });
  });

  it("applies VAT to the premium", () => {
    expect(
      calculateBuyerTotal({ bid: 100_000, premium: 10_000, vatRatePct: 15 })
    ).toEqual({ bid: 100_000, premium: 10_000, vat: 1_500, total: 111_500 });
  });

  it("adds no VAT at a 0% rate", () => {
    expect(
      calculateBuyerTotal({ bid: 1_000, premium: 50, vatRatePct: 0 })
    ).toEqual({ bid: 1_000, premium: 50, vat: 0, total: 1_050 });
  });

  it("rounds to whole rand and keeps the lines summing to the total", () => {
    const result = calculateBuyerTotal({
      bid: 1_001,
      premium: 50.4,
      vatRatePct: 15,
    });
    expect(result).toEqual({ bid: 1_001, premium: 50, vat: 8, total: 1_059 });
    expect(result.bid + result.premium + result.vat).toBe(result.total);
  });

  it("rounds a half rand of premium up", () => {
    expect(
      calculateBuyerTotal({ bid: 100, premium: 0.5, vatRatePct: 0 }).premium
    ).toBe(1);
  });

  it("treats negative and non-finite inputs as zero", () => {
    expect(
      calculateBuyerTotal({
        bid: Number.NaN,
        premium: -5,
        vatRatePct: Number.POSITIVE_INFINITY,
      })
    ).toEqual({ bid: 0, premium: 0, vat: 0, total: 0 });
  });

  it("clamps the VAT rate to 100%", () => {
    expect(
      calculateBuyerTotal({ bid: 100, premium: 40, vatRatePct: 500 }).vat
    ).toBe(40);
  });
});

describe("calculateSellerPayout from a commission rate", () => {
  it.each(SELLER_PAYOUT_CASES)("$label", (c) => {
    expect(
      calculateSellerPayout({
        salePrice: c.salePrice,
        commissionPct: c.commissionPct,
        vatRatePct: 15,
      })
    ).toEqual({
      salePrice: c.salePrice,
      commission: c.commission,
      vat: c.vat,
      payout: c.payout,
    });
  });

  it("adds a percentage commission to fixed seller fees", () => {
    expect(
      calculateSellerPayout({
        salePrice: 1001,
        commission: 100,
        commissionPct: 1.5,
        vatRatePct: 15,
      })
    ).toEqual({
      salePrice: 1001,
      commission: 115.02,
      vat: 17.25,
      payout: 868.73,
    });
  });
});

describe("calculateSellerPayout", () => {
  it("takes the commission and VAT on the commission off the sale price", () => {
    expect(
      calculateSellerPayout({
        salePrice: 400_000,
        commission: 32_000,
        vatRatePct: 15,
      })
    ).toEqual({
      salePrice: 400_000,
      commission: 32_000,
      vat: 4_800,
      payout: 363_200,
    });
  });

  it("rounds each part to cents so the lines add up", () => {
    const result = calculateSellerPayout({
      salePrice: 1_000.4,
      commission: 80.6,
      vatRatePct: 15,
    });
    expect(result).toEqual({
      salePrice: 1_000.4,
      commission: 80.6,
      vat: 12.09,
      payout: 907.71,
    });
    expect(result.salePrice - result.commission - result.vat).toBeCloseTo(
      result.payout,
      9
    );
  });

  it("keeps the cents of an 8% commission (R 3 123 sale)", () => {
    expect(
      calculateSellerPayout({
        salePrice: 3_123,
        commission: 249.84,
        vatRatePct: 15,
      })
    ).toEqual({
      salePrice: 3_123,
      commission: 249.84,
      vat: 37.48,
      payout: 2_835.68,
    });
  });

  it("treats negative and non-finite inputs as zero and clamps the rate", () => {
    expect(
      calculateSellerPayout({
        salePrice: Number.NaN,
        commission: -1,
        vatRatePct: 15,
      })
    ).toEqual({ salePrice: 0, commission: 0, vat: 0, payout: 0 });
    expect(
      calculateSellerPayout({ salePrice: 100, commission: 10, vatRatePct: 500 })
        .vat
    ).toBe(10);
  });
});

describe("parseVatRate", () => {
  it.each([
    ["15", 15],
    [" 7.5 ", 7.5],
    ["0", 0],
    ["100", 100],
  ])("accepts %s", (raw, expected) => {
    expect(parseVatRate(raw)).toBe(expected);
  });

  it.each(["", "  ", "abc", "-1", "100.5", "Infinity"])("rejects %j", (raw) => {
    expect(parseVatRate(raw)).toBeNull();
  });
});

describe("premiumFromRate", () => {
  it("multiplies the stored fractional rate onto the bid", () => {
    expect(premiumFromRate(200_000, 0.05)).toBeCloseTo(10_000);
  });

  it("feeds calculateBuyerTotal", () => {
    const premium = premiumFromRate(200_000, 0.05);
    expect(
      calculateBuyerTotal({ bid: 200_000, premium, vatRatePct: 15 }).total
    ).toBe(211_500);
  });
});

describe("DEFAULT_VAT_RATE_PCT", () => {
  it("is the South African standard rate", () => {
    expect(DEFAULT_VAT_RATE_PCT).toBe(15);
  });
});
