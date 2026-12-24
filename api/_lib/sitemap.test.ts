// @vitest-environment node
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());

vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = query;
  },
}));

import { GET, HEAD } from "../sitemap";
import { SITEMAP_DEADLINE_MS } from "./loadSitemap";
import { MAX_SITEMAP_URLS, renderSitemap } from "./sitemapXml";

const ORIGIN = "https://agribid.test";
const FULL_CACHE =
  "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400";

/**
 * Calls the function as Vercel would.
 *
 * @param search - Query string, with its "?"
 * @returns The response
 */
function get(search = ""): Promise<Response> {
  return GET(new Request(`${ORIGIN}/sitemap.xml${search}`));
}

interface Entry {
  key: string;
  lastModified?: number;
}

/**
 * Answers the sitemap query from fixed pages per section.
 *
 * @param pages - Each section's pages
 */
function answer(pages: Partial<Record<string, Entry[][]>>) {
  query.mockImplementation(
    (_ref, args: { section: string; cursor: string | null }) => {
      const list = pages[args.section] ?? [[]];
      const index = Number(args.cursor ?? 0);
      return Promise.resolve({
        entries: list[index],
        isDone: index === list.length - 1,
        continueCursor: String(index + 1),
      });
    }
  );
}

/**
 * The `<loc>` values of a sitemap.
 *
 * @param xml - The document
 * @returns The URLs in order
 */
function locs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
}

const STATIC = ["/", "/sell", "/faq", "/auctions"].map((p) => `${ORIGIN}${p}`);

beforeEach(() => {
  query.mockReset();
  vi.stubEnv("VITE_CONVEX_URL", "https://convex.test");
  vi.stubEnv("SITE_URL", ORIGIN);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("GET /api/sitemap", () => {
  it("lists static pages, sales, sellers and lots from every page", async () => {
    answer({
      sales: [[{ key: "sale1", lastModified: Date.UTC(2026, 0, 2) }]],
      sellers: [[{ key: "acme-farms" }]],
      lots: [[{ key: "lot1" }], [{ key: "lot2" }]],
    });

    const res = await get();
    const xml = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "application/xml; charset=utf-8"
    );
    expect(res.headers.get("cache-control")).toBe(FULL_CACHE);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(locs(xml)).toEqual([
      ...STATIC,
      `${ORIGIN}/auctions/sale1`,
      `${ORIGIN}/sellers/acme-farms`,
      `${ORIGIN}/auction/lot1`,
      `${ORIGIN}/auction/lot2`,
    ]);
    expect(xml).toContain(
      `<loc>${ORIGIN}/auctions/sale1</loc><lastmod>2026-01-02</lastmod>`
    );
  });

  it.each<[string, () => void]>([
    ["a query fails", () => query.mockRejectedValue(new Error("down"))],
    [
      "one section fails",
      () =>
        query.mockImplementation((_ref, args: { section: string }) =>
          args.section === "lots"
            ? Promise.reject(new Error("down"))
            : Promise.resolve({
                entries: [{ key: "x" }],
                isDone: true,
                continueCursor: "",
              })
        ),
    ],
    [
      "Convex is not configured",
      () => {
        vi.stubEnv("VITE_CONVEX_URL", "");
      },
    ],
  ])(
    "serves only the static pages, briefly cached, when %s",
    async (_n, set) => {
      set();

      const res = await get();

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe(
        "public, max-age=0, s-maxage=60"
      );
      expect(locs(await res.text())).toEqual(STATIC);
    }
  );

  it("gives up on a backend that never answers", async () => {
    vi.useFakeTimers();
    query.mockReturnValue(new Promise(() => undefined));

    const pending = get();
    await vi.advanceTimersByTimeAsync(SITEMAP_DEADLINE_MS);

    expect(locs(await (await pending).text())).toEqual(STATIC);
  });

  it("stops paging when the time budget is spent", async () => {
    vi.useFakeTimers();
    query.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return { entries: [], isDone: false, continueCursor: "more" };
    });

    const pending = get();
    await vi.advanceTimersByTimeAsync(SITEMAP_DEADLINE_MS + 1000);
    const res = await pending;
    const calls = query.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);

    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=60"
    );
    expect(query.mock.calls.length).toBe(calls);
  });
});

describe("query strings", () => {
  it.each(["?x=1", "?utm_source=a&b=2"])(
    "redirects %s to the plain URL without reading Convex",
    async (search) => {
      const res = await get(search);

      expect(res.status).toBe(308);
      expect(res.headers.get("location")).toBe("/sitemap.xml");
      expect(res.headers.get("cache-control")).toBe(
        "public, max-age=0, s-maxage=3600"
      );
      expect(query).not.toHaveBeenCalled();
    }
  );
});

describe("HEAD /api/sitemap", () => {
  const head = (search = "") =>
    HEAD(new Request(`${ORIGIN}/sitemap.xml${search}`, { method: "HEAD" }));

  it("answers with the GET headers and no body", async () => {
    answer({});

    const res = await head();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "application/xml; charset=utf-8"
    );
    expect(res.headers.get("cache-control")).toBe(FULL_CACHE);
    expect(res.body).toBeNull();
  });

  it("redirects a query string like GET", async () => {
    const res = await head("?x=1");

    expect(res.status).toBe(308);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("renderSitemap", () => {
  it("encodes path segments and escapes XML", () => {
    const xml = renderSitemap("https://a.test/?x=1&y=<2>", {
      sales: [],
      sellers: [{ key: "a b&<c>" }],
      lots: [],
    });

    expect(xml).toContain("https://a.test/?x=1&amp;y=&lt;2&gt;/sell");
    expect(xml).toContain("/sellers/a%20b%26%3Cc%3E</loc>");
  });

  it("never lists more URLs than the protocol allows", () => {
    const lots = Array.from({ length: MAX_SITEMAP_URLS }, (_v, i) => ({
      key: `lot${String(i)}`,
    }));

    const xml = renderSitemap(ORIGIN, { sales: [], sellers: [], lots });

    expect(locs(xml)).toHaveLength(MAX_SITEMAP_URLS);
  });
});

describe("vercel.json", () => {
  interface Route {
    src?: string;
    dest?: string;
    handle?: string;
    has?: unknown;
    continue?: boolean;
  }
  const { routes } = JSON.parse(readFileSync("vercel.json", "utf8")) as {
    routes: Route[];
  };

  /**
   * The route that ends the pre-filesystem phase for a path, ignoring user agent
   * conditions (all of them, as for a crawler).
   *
   * @param path - Request path
   * @returns The first matching terminal route
   */
  const firstMatch = (path: string) =>
    routes
      .slice(
        0,
        routes.findIndex((r) => r.handle === "filesystem")
      )
      .find((r) => r.src && !r.continue && new RegExp(r.src).test(path));

  it("sends /sitemap.xml to the function for every visitor", () => {
    const route = firstMatch("/sitemap.xml");
    expect(route?.dest).toBe("/api/sitemap");
    expect(route?.has).toBeUndefined();
  });

  it("leaves other paths alone", () => {
    for (const path of ["/sitemapxxml", "/sitemap.xml/x", "/robots.txt"]) {
      expect(firstMatch(path)).toBeUndefined();
    }
  });

  it("no longer ships a static sitemap", () => {
    expect(() => readFileSync("public/sitemap.xml")).toThrow();
  });
});
