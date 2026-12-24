import { loadSitemap } from "./_lib/loadSitemap.js";
import { siteOrigin } from "./_lib/siteOrigin.js";
import { renderSitemap, type SitemapSections } from "./_lib/sitemapXml.js";

/** A full sitemap is reused by the CDN for an hour. */
const CACHE_CONTROL = "public, max-age=0, s-maxage=3600";
/** The fallback is retried soon. */
const FALLBACK_CACHE_CONTROL = "public, max-age=0, s-maxage=60";

/**
 * Serves `/sitemap.xml` (see vercel.json). If the data cannot be read, only the
 * static pages are listed.
 *
 * @returns The sitemap
 */
export async function GET(): Promise<Response> {
  let sections: SitemapSections = { sales: [], sellers: [], lots: [] };
  let cacheControl = FALLBACK_CACHE_CONTROL;
  try {
    sections = await loadSitemap();
    cacheControl = CACHE_CONTROL;
  } catch (error) {
    console.error("Sitemap data unavailable", error);
  }
  // Streamed: Vercel caps a buffered response at 4.5 MB.
  const body = new Blob([renderSitemap(siteOrigin(), sections)]).stream();
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
}
