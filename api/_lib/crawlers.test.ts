// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { isPreviewCrawler, PREVIEW_CRAWLER_UA } from "./crawlers";

const CRAWLERS = [
  "WhatsApp/2.23.20.0 A",
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  "Twitterbot/1.0",
  "Mozilla/5.0 (compatible; LinkedInBot/1.0; +https://www.linkedin.com)",
  "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  "TelegramBot (like TwitterBot)",
  "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
];

const BROWSERS = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
];

const { routes } = JSON.parse(
  readFileSync(path.join(process.cwd(), "vercel.json"), "utf8")
) as {
  routes: {
    src?: string;
    dest?: string;
    handle?: string;
    headers?: Record<string, string>;
    continue?: boolean;
    status?: number;
    has?: { type: string; key: string; value: string }[];
  }[];
};
// Routes after `handle: hit` only run for files that exist.
const hit = routes.findIndex((route) => route.handle === "hit");
const routing = routes.slice(0, hit);
const crawlerRoutes = routes.filter((route) =>
  route.dest?.startsWith("/api/share?")
);

describe("isPreviewCrawler", () => {
  it.each(CRAWLERS)("matches %s", (ua) => {
    expect(isPreviewCrawler(ua)).toBe(true);
  });

  it.each(BROWSERS)("does not match %s", (ua) => {
    expect(isPreviewCrawler(ua)).toBe(false);
  });

  it("does not match a missing user agent", () => {
    expect(isPreviewCrawler(null)).toBe(false);
  });
});

describe("vercel.json crawler rewrites", () => {
  it("guards every share route with the same crawler allowlist", () => {
    expect(crawlerRoutes).toHaveLength(4);
    for (const { has } of crawlerRoutes) {
      expect(has).toEqual([
        {
          type: "header",
          key: "user-agent",
          value: `.*(?:${PREVIEW_CRAWLER_UA}).*`,
        },
      ]);
      const pattern = new RegExp(has?.[0]?.value ?? "$^");
      expect(CRAWLERS.every((ua) => pattern.test(ua))).toBe(true);
      expect(BROWSERS.some((ua) => pattern.test(ua))).toBe(false);
    }
  });

  it("matches crawler home before the static index, and keeps API and assets ahead of fallback routing", () => {
    const filesystem = routes.findIndex(
      (route) => route.handle === "filesystem"
    );
    const [root, ...fallbacks] = crawlerRoutes;
    expect(root).toMatchObject({
      src: "^/$",
      dest: "/api/share?kind=home&path=/",
    });
    expect(routes.indexOf(root)).toBeLessThan(filesystem);
    expect(fallbacks.every((route) => routes.indexOf(route) > filesystem)).toBe(
      true
    );
  });

  it("captures only a Convex id, so a path cannot add query parameters", () => {
    for (const [prefix, route] of [
      ["/auction/", crawlerRoutes[1]],
      ["/auctions/", crawlerRoutes[2]],
    ] as const) {
      const src = new RegExp(route.src ?? "$^");
      const id = "a1".repeat(16);
      expect(src.exec(`${prefix}${id}`)?.[1]).toBe(id);
      expect(src.test(`${prefix}${id}&path=/other`)).toBe(false);
      expect(src.test(`${prefix}${id}=x`)).toBe(false);
    }
  });

  it("keeps the service worker uncached and varies HTML by user agent", () => {
    const filesystem = routes.findIndex(
      (route) => route.handle === "filesystem"
    );
    const worker = routes.findIndex((route) => route.src === "^/sw\\.js$");
    expect(worker).toBeGreaterThanOrEqual(0);
    expect(worker).toBeLessThan(filesystem);
    expect(routes[worker]).toMatchObject({
      headers: { "Cache-Control": "no-cache" },
      continue: true,
    });
    const home = routes.find((route) => route.src === "^/$" && !route.dest);
    expect(home).toMatchObject({
      headers: { Vary: "User-Agent" },
      continue: true,
    });
    expect(routing.at(-1)?.headers).toEqual({ Vary: "User-Agent" });
  });

  it("returns 404 for unknown API paths and missing assets", () => {
    const filesystem = routes.findIndex(
      (route) => route.handle === "filesystem"
    );
    expect(routes.slice(filesystem + 1, filesystem + 3)).toEqual([
      { src: "^/api(/.*)?$", status: 404 },
      {
        src: "^/assets/.*",
        status: 404,
        headers: { "Cache-Control": "no-store" },
      },
    ]);
  });

  it("caches only existing hashed assets for a year", () => {
    expect(hit).toBeGreaterThanOrEqual(0);
    expect(routes.slice(hit + 1)).toEqual([
      {
        src: "^/assets/.*",
        headers: { "Cache-Control": "public, max-age=31536000, immutable" },
        continue: true,
      },
    ]);
    const immutable = routes.filter((route) =>
      route.headers?.["Cache-Control"]?.includes("immutable")
    );
    expect(immutable).toEqual(routes.slice(hit + 1));
  });

  it("ends routing with the SPA catch-all", () => {
    const last = routing.at(-1);
    expect(last).toMatchObject({ src: "^/(.*)$", dest: "/index.html" });
    expect(last?.has).toBeUndefined();
  });
});
