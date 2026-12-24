import { describe, expect, it } from "vitest";

import { cardSrcSet, heroSrcSet } from "./cardPhoto";

const card = { small: "/s.webp", large: "/l.webp" };

describe("cardSrcSet", () => {
  it("offers the small and large copies by their widths", () => {
    expect(cardSrcSet(card)).toBe("/s.webp 320w, /l.webp 640w");
  });

  it("is undefined without copies, so the original is used alone", () => {
    expect(cardSrcSet(undefined)).toBeUndefined();
    expect(cardSrcSet(null)).toBeUndefined();
  });
});

describe("heroSrcSet", () => {
  it("keeps the original for wide screens", () => {
    expect(heroSrcSet(card, "/o.jpg")).toBe("/l.webp 640w, /o.jpg 1600w");
  });

  it("is undefined without copies", () => {
    expect(heroSrcSet(undefined, "/o.jpg")).toBeUndefined();
  });
});
