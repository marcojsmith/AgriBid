# 0041 - Generate the sitemap on request

Date: 2026-12-24 | Status: Accepted

## Context

`/sitemap.xml` was a static file listing three pages. Sales, lots and seller pages change daily.

## Decision

A Vercel function (`api/sitemap.ts`) reads `sitemap.getSitemapPage` page by page and renders the XML. A route before `handle: filesystem` sends `/sitemap.xml` to it. Visibility follows the public lot, sale and seller page rules, judged as an anonymous visitor.

## Consequences

The CDN keeps a full sitemap for an hour and may serve it stale for a day more while it rebuilds, so a lot hidden by reports can stay listed that long (the page itself is closed at once). A query string is redirected to `/sitemap.xml`, so it cannot force a rebuild. If any read fails or the reads take more than 20 s, only the static pages are served, cached for a minute. Vite's dev server no longer serves a sitemap.

Known limits:

- `sitemap.getSitemapPage` is a public query, so it can be called directly, without the CDN in front. It returns only public ids, slugs and times, with fixed page sizes.
- The lot section pages the whole `lots` table, and the seller section every profile with a slug (20 per call), under a shared 20 s budget. Once the data outgrows it, the sitemap falls back to the static pages.
- Past 50,000 URLs, lots are cut.

The next step, when these limits bite, is a copy built in the background (with a sitemap index past 50,000 URLs).
