import { escapeHtml } from "./shareHtml.js";

/** Most URLs one sitemap file may hold (sitemaps.org protocol). */
export const MAX_SITEMAP_URLS = 50_000;

/** Pages that exist whatever the data holds. */
const STATIC_PATHS = ["/", "/sell", "/faq", "/auctions"];

/** One listed page. */
export interface SitemapEntry {
  /** A sale id, lot id or seller slug. */
  key: string;
  /** Milliseconds since the epoch. */
  lastModified?: number;
}

/** The data-driven pages of the sitemap. */
export interface SitemapSections {
  sales: SitemapEntry[];
  sellers: SitemapEntry[];
  lots: SitemapEntry[];
}

/**
 * Renders the sitemap. When there are more pages than the protocol allows, lots
 * are cut first.
 *
 * @param origin - Site origin without a trailing slash
 * @param sections - Sales, sellers and lots; all empty gives the static pages
 * @returns The XML document
 */
export function renderSitemap(
  origin: string,
  sections: SitemapSections
): string {
  const url = (path: string, lastModified?: number) => {
    const lastmod =
      lastModified === undefined
        ? ""
        : `<lastmod>${new Date(lastModified).toISOString().slice(0, 10)}</lastmod>`;
    // `escapeHtml` covers the XML entities needed in element text.
    return `<url><loc>${escapeHtml(origin + path)}</loc>${lastmod}</url>`;
  };
  const listed = (prefix: string, entries: SitemapEntry[]) =>
    entries.map((e) =>
      url(`${prefix}${encodeURIComponent(e.key)}`, e.lastModified)
    );
  const urls = [
    ...STATIC_PATHS.map((path) => url(path)),
    ...listed("/auctions/", sections.sales),
    ...listed("/sellers/", sections.sellers),
    ...listed("/auction/", sections.lots),
  ].slice(0, MAX_SITEMAP_URLS);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}
