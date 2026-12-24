# 0041 - Generate the sitemap on request

Date: 2026-12-24 | Status: Accepted

## Context

`/sitemap.xml` was a static file listing three pages. Sales, lots and seller pages change daily.

## Decision

A Vercel function (`api/sitemap.ts`) reads `sitemap.getSitemapPage` page by page and renders the XML. A route before `handle: filesystem` sends `/sitemap.xml` to it. Visibility follows the public lot, sale and seller page rules, judged as an anonymous visitor.

## Consequences

The CDN keeps a full sitemap for an hour, so a lot hidden by reports can stay listed that long (the page itself is closed at once). If any read fails or the reads take more than 20 s, only the static pages are served, cached for a minute. Past 50,000 URLs, lots are cut; a sitemap index would be the next step. The lot section reads the whole `lots` table, and the seller section reads every profile with a slug, 20 per call, so a few thousand sellers would reach the 20 s limit. Vite's dev server no longer serves a sitemap.
