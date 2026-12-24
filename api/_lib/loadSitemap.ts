import { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api.js";
import { CONVEX_TIMEOUT_MS, withTimeout } from "./loadShare.js";
import {
  MAX_SITEMAP_URLS,
  type SitemapEntry,
  type SitemapSections,
} from "./sitemapXml.js";

/** Milliseconds all reads together may take before the sitemap falls back. */
export const SITEMAP_DEADLINE_MS = 20_000;

/**
 * Reads every sitemap section from Convex, page by page.
 *
 * @returns The sales, sellers and lots
 * @throws When Convex is not configured, a call fails or time runs out. A
 *   partial list is never returned.
 */
export async function loadSitemap(): Promise<SitemapSections> {
  const url = process.env.VITE_CONVEX_URL;
  if (!url) throw new Error("VITE_CONVEX_URL is not set");
  const client = new ConvexHttpClient(url);
  const deadline = Date.now() + SITEMAP_DEADLINE_MS;

  const readSection = async (
    section: keyof SitemapSections
  ): Promise<SitemapEntry[]> => {
    const entries: SitemapEntry[] = [];
    let cursor: string | null = null;
    // Nothing past the protocol's limit would be listed, so stop there.
    while (entries.length < MAX_SITEMAP_URLS) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("Sitemap reads timed out");
      const page: {
        entries: SitemapEntry[];
        isDone: boolean;
        continueCursor: string;
      } = await withTimeout(
        client.query(api.sitemap.getSitemapPage, { section, cursor }),
        Math.min(left, CONVEX_TIMEOUT_MS)
      );
      entries.push(...page.entries);
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    return entries;
  };

  const [sales, sellers, lots] = await Promise.all([
    readSection("sales"),
    readSection("sellers"),
    readSection("lots"),
  ]);
  return { sales, sellers, lots };
}
