import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import {
  SITE_URL,
  SITE_NAME,
  DEFAULT_TITLE,
  DEFAULT_DESCRIPTION,
  DEFAULT_OG_IMAGE,
  DEFAULT_LOGO,
  buildTitle,
  buildCanonical,
  truncate,
  buildAuctionDescription,
  buildBreadcrumbSchema,
  getSiteUrl,
} from "./seo";

/**
 * Whether a URL on this site is backed by a file shipped from `public/`.
 *
 * @param url - Absolute URL under SITE_URL
 * @returns True when the file exists
 */
const isPublicAsset = (url: string) =>
  url.startsWith(`${SITE_URL}/`) &&
  existsSync(resolve(process.cwd(), "public", url.slice(SITE_URL.length + 1)));

describe("SEO constants", () => {
  it("SITE_NAME is AgriBid", () => {
    expect(SITE_NAME).toBe("AgriBid");
  });

  it("SITE_URL falls back to agribid-iota.vercel.app when env var is absent", () => {
    expect(SITE_URL).toBe("https://agribid-iota.vercel.app");
  });
});

describe("getSiteUrl", () => {
  const originalImportMeta = import.meta;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "import.meta", {
      value: originalImportMeta,
      writable: true,
      configurable: true,
    });
  });

  it("returns production fallback when window is undefined (SSR)", () => {
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: undefined,
      writable: true,
      configurable: true,
    });
    expect(getSiteUrl()).toBe("https://agribid-iota.vercel.app");
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      writable: true,
      configurable: true,
    });
  });
});

describe("SEO constants (continued)", () => {
  it("DEFAULT_TITLE contains site name", () => {
    expect(DEFAULT_TITLE).toContain(SITE_NAME);
  });

  it("DEFAULT_DESCRIPTION is non-empty", () => {
    expect(DEFAULT_DESCRIPTION.length).toBeGreaterThan(0);
  });

  it("default text is the home text, with no tagline", () => {
    expect(DEFAULT_TITLE).toBe("AgriBid · Farm equipment auctions");
    expect(DEFAULT_DESCRIPTION).toBe(
      "Online farm equipment auctions in South Africa"
    );
    expect(DEFAULT_DESCRIPTION).not.toMatch(/built for farmers/i);
  });

  it("DEFAULT_OG_IMAGE points at the home share image", () => {
    expect(DEFAULT_OG_IMAGE).toBe(`${SITE_URL}/api/og?kind=home`);
  });

  it("DEFAULT_OG_IMAGE is an absolute URL", () => {
    expect(DEFAULT_OG_IMAGE).toMatch(/^https?:\/\//);
  });

  it("DEFAULT_LOGO is a file that exists in public/", () => {
    expect(isPublicAsset(DEFAULT_LOGO)).toBe(true);
  });
});

describe("buildTitle", () => {
  it("appends site name with separator", () => {
    expect(buildTitle("Home")).toBe("Home | AgriBid");
  });

  it("uses the provided page title verbatim", () => {
    expect(buildTitle("2022 John Deere 6R 150")).toBe(
      "2022 John Deere 6R 150 | AgriBid"
    );
  });

  it("handles empty string", () => {
    expect(buildTitle("")).toBe("AgriBid");
  });
});

describe("buildCanonical", () => {
  it("prepends SITE_URL to a root path", () => {
    expect(buildCanonical("/")).toBe(`${SITE_URL}/`);
  });

  it("prepends SITE_URL to a nested path", () => {
    expect(buildCanonical("/auction/abc123")).toBe(
      `${SITE_URL}/auction/abc123`
    );
  });

  it("does not double-slash", () => {
    const result = buildCanonical("/sell");
    expect(result).not.toContain("//sell");
  });
});

describe("truncate", () => {
  it("returns original string when within limit", () => {
    expect(truncate("short text", 20)).toBe("short text");
  });

  it("truncates and appends ellipsis when over limit", () => {
    const result = truncate("abcdefghij", 6);
    expect(result).toHaveLength(6);
    expect(result).toMatch(/…$/);
  });

  it("returns string unchanged when exactly at limit", () => {
    expect(truncate("hello", 5)).toBe("hello");
  });

  it("keeps result within maxLen after truncation", () => {
    const result = truncate("a".repeat(200), 160);
    expect(result.length).toBe(160);
  });
});

describe("buildAuctionDescription", () => {
  it("uses make/model/year when all provided", () => {
    const result = buildAuctionDescription(
      "Tractor Listing",
      2020,
      "John Deere",
      "6R 150",
      "Johannesburg"
    );
    expect(result).toContain("2020 John Deere 6R 150");
  });

  it("does not claim a lot is live, since closed lots use it too", () => {
    const result = buildAuctionDescription(
      "Plough",
      undefined,
      undefined,
      undefined,
      undefined
    );
    expect(result).toContain("For sale by auction on AgriBid");
    expect(result).not.toContain("Live");
  });

  it("falls back to title when make/model/year are missing", () => {
    const result = buildAuctionDescription(
      "Tractor Listing",
      undefined,
      undefined,
      undefined,
      undefined
    );
    expect(result).toContain("Tractor Listing");
  });

  it("includes location when provided", () => {
    const result = buildAuctionDescription(
      "Tractor",
      2021,
      "Kubota",
      "M7",
      "Cape Town"
    );
    expect(result).toContain("Cape Town");
  });

  it("omits location phrase when location is undefined", () => {
    const result = buildAuctionDescription(
      "Tractor",
      2021,
      "Kubota",
      "M7",
      undefined
    );
    expect(result).not.toContain("located in");
  });

  it("always includes platform reference", () => {
    const result = buildAuctionDescription(
      "Harvester",
      undefined,
      undefined,
      undefined,
      undefined
    );
    expect(result).toContain("AgriBid");
  });

  it("respects 160-char limit", () => {
    const result = buildAuctionDescription(
      "A".repeat(200),
      2019,
      "B".repeat(50),
      "C".repeat(50),
      "D".repeat(50)
    );
    expect(result.length).toBeLessThanOrEqual(160);
  });
});

describe("buildBreadcrumbSchema", () => {
  it("returns a BreadcrumbList schema with correct context", () => {
    const schema = buildBreadcrumbSchema([
      { name: "Home", url: "https://agribid-iota.vercel.app/" },
    ]);
    expect(schema["@context"]).toBe("https://schema.org");
    expect(schema["@type"]).toBe("BreadcrumbList");
  });

  it("maps crumbs to ListItem entries with correct positions", () => {
    const schema = buildBreadcrumbSchema([
      { name: "Home", url: "https://agribid-iota.vercel.app/" },
      { name: "Auction", url: "https://agribid-iota.vercel.app/auction/abc" },
    ]);
    expect(schema.itemListElement).toHaveLength(2);
    expect(schema.itemListElement[0]).toMatchObject({
      "@type": "ListItem",
      position: 1,
      name: "Home",
      item: "https://agribid-iota.vercel.app/",
    });
    expect(schema.itemListElement[1]).toMatchObject({
      "@type": "ListItem",
      position: 2,
      name: "Auction",
    });
  });

  it("handles an empty crumbs array", () => {
    const schema = buildBreadcrumbSchema([]);
    expect(schema.itemListElement).toHaveLength(0);
  });

  it("positions are 1-based", () => {
    const schema = buildBreadcrumbSchema([
      { name: "A", url: "https://agribid-iota.vercel.app/a" },
      { name: "B", url: "https://agribid-iota.vercel.app/b" },
      { name: "C", url: "https://agribid-iota.vercel.app/c" },
    ]);
    const positions = schema.itemListElement.map((e) => e.position);
    expect(positions).toEqual([1, 2, 3]);
  });
});
