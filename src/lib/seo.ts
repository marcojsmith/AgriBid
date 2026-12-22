// src/lib/seo.ts
// Centralised SEO configuration and helpers

const PRODUCTION_FALLBACK = "https://agribid-iota.vercel.app";

/**
 * Get the site URL for the current context.
 *
 * In development mode with a browser context, returns `window.location.origin`
 * so canonical URLs match the dev server (e.g., localhost:5173 or Tailscale).
 * In production or SSR, returns the `VITE_SITE_URL` env var or the fallback.
 *
 * @returns The site origin without trailing slash
 */
export function getSiteUrl(): string {
  if (import.meta.env.DEV && typeof window !== "undefined") {
    return window.location.origin.replace(/\/+$/, "");
  }
  const rawUrl = (
    (import.meta.env.VITE_SITE_URL as string | undefined) ?? ""
  ).trim();
  return (rawUrl || PRODUCTION_FALLBACK).replace(/\/+$/, "");
}

const _rawSiteUrl = (
  (import.meta.env.VITE_SITE_URL as string | undefined) ?? ""
).trim();
export const SITE_URL = (_rawSiteUrl || PRODUCTION_FALLBACK).replace(
  /\/+$/,
  ""
);

export const SITE_NAME = "AgriBid";

export const DEFAULT_TITLE = "AgriBid · Farm equipment auctions";
export const DEFAULT_DESCRIPTION =
  "Online farm equipment auctions in South Africa";
export const DEFAULT_OG_IMAGE = `${SITE_URL}/api/og?kind=home`;

/** Organization logo for structured data: a square PNG shipped in `public/`. */
export const DEFAULT_LOGO = `${SITE_URL}/icon-512.png`;

/** Business details, as far as an admin has filled them in. */
export interface OrganizationDetails {
  businessName: string;
  businessDescription?: string | null;
  streetAddress?: string | null;
  addressLocality?: string | null;
  addressCountry?: string | null;
  postalCode?: string | null;
  telephone?: string | null;
  email?: string | null;
  website?: string | null;
  logoUrl?: string | null;
  sameAs?: string[] | null;
}

/**
 * Build the Organization JSON-LD object. A detail that is unset or blank is
 * left out, so search engines are never told an invented address or number.
 * Name, URL, logo and description fall back to the site's own values.
 *
 * @param details - Business details from the admin settings
 * @returns A schema.org Organization object; `undefined` fields are dropped
 * when serialised
 */
export function buildOrganizationSchema(details: OrganizationDetails) {
  const text = (value: string | null | undefined) =>
    value?.trim() ? value.trim() : undefined;

  const address = {
    streetAddress: text(details.streetAddress),
    addressLocality: text(details.addressLocality),
    addressCountry: text(details.addressCountry),
    postalCode: text(details.postalCode),
  };
  const contact = {
    telephone: text(details.telephone),
    email: text(details.email),
  };

  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: details.businessName,
    url: text(details.website) ?? SITE_URL,
    logo: text(details.logoUrl) ?? DEFAULT_LOGO,
    description: text(details.businessDescription) ?? DEFAULT_DESCRIPTION,
    address: Object.values(address).some(Boolean)
      ? { "@type": "PostalAddress", ...address }
      : undefined,
    contactPoint: Object.values(contact).some(Boolean)
      ? { "@type": "ContactPoint", ...contact, contactType: "customer service" }
      : undefined,
    sameAs: details.sameAs?.length ? details.sameAs : undefined,
  };
}

/**
 * Build a page title in the format "Page Name | AgriBid".
 *
 * @param pageTitle - The page-specific title component
 * @returns The formatted title string
 */
export function buildTitle(pageTitle: string): string {
  const trimmed = pageTitle.trim();
  return trimmed ? `${trimmed} | ${SITE_NAME}` : SITE_NAME;
}

/**
 * Build a BreadcrumbList JSON-LD schema object.
 *
 * @param crumbs - Ordered list of breadcrumb items with name and full URL
 * @returns A schema.org BreadcrumbList object
 */
export function buildBreadcrumbSchema(
  crumbs: { name: string; url?: string }[]
) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: crumb.url,
    })),
  };
}

/**
 * Build a canonical URL for a given path.
 *
 * @param path - The URL path (e.g. "/auction/123")
 * @returns The full canonical URL
 */
export function buildCanonical(path: string): string {
  const normalizedPath = path.trim().startsWith("/")
    ? path.trim()
    : `/${path.trim()}`;
  return `${SITE_URL}${normalizedPath}`;
}

/**
 * Truncate a string to maxLen chars, appending "…" if needed.
 *
 * @param text - The text to truncate
 * @param maxLen - Maximum allowed length
 * @returns The (possibly truncated) string
 */
export function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 1) + "…";
}

/**
 * Build a meta description from auction fields.
 *
 * @param title - Auction title, used as fallback when make/model/year are unavailable
 * @param year - Equipment manufacture year
 * @param make - Equipment make/brand
 * @param model - Equipment model
 * @param location - Auction location
 * @returns A description string of at most 160 characters
 */
export function buildAuctionDescription(
  title: string,
  year: number | undefined,
  make: string | undefined,
  model: string | undefined,
  location: string | undefined
): string {
  const parts = [
    year && make && model ? `${String(year)} ${make} ${model}` : title,
    location ? `located in ${location}` : null,
    "For sale by auction on AgriBid — South Africa's agricultural equipment marketplace.",
  ].filter(Boolean);
  return truncate(parts.join(", "), 160);
}
