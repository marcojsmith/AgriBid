import { loadSitemap } from "./_lib/loadSitemap.js";
import { siteOrigin } from "./_lib/siteOrigin.js";
import { renderSitemap, type SitemapSections } from "./_lib/sitemapXml.js";

/** A full sitemap is reused by the CDN for an hour, and stale for a day more. */
const CACHE_CONTROL =
  "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400";
/** The redirect off a query string never changes. */
const REDIRECT_CACHE_CONTROL = "public, max-age=0, s-maxage=3600";
/** The fallback is retried soon. */
const FALLBACK_CACHE_CONTROL = "public, max-age=0, s-maxage=60";

/**
 * Serves `/sitemap.xml` (see vercel.json). If the data cannot be read, only the
 * static pages are listed. A query string would miss the CDN cache and rebuild
 * the whole sitemap, so it is redirected away before Convex is read.
 *
 * @param request - The incoming request
 * @returns The sitemap, or the redirect
 */
export async function GET(request: Request): Promise<Response> {
  if (new URL(request.url).search !== "") {
    return new Response(null, {
      status: 308,
      headers: {
        Location: "/sitemap.xml",
        "Cache-Control": REDIRECT_CACHE_CONTROL,
      },
    });
  }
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

/**
 * Answers HEAD as GET does, without the body.
 *
 * @param request - The incoming request
 * @returns The status and headers of {@link GET}
 */
export async function HEAD(request: Request): Promise<Response> {
  const { status, headers } = await GET(request);
  return new Response(null, { status, headers });
}
