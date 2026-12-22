import { Helmet } from "react-helmet-async";

import {
  DEFAULT_OG_IMAGE,
  SITE_NAME,
  SITE_URL,
  buildAuctionDescription,
  buildTitle,
} from "@/lib/seo";

import type { LotDetail } from "./types";

/**
 * The lot page's title, meta tags and product structured data.
 *
 * @param props - Component props
 * @param props.lot - The lot
 * @param props.title - The lot's display title
 * @param props.place - Where the lot stands, empty when unknown
 * @param props.canonical - The lot's canonical URL
 * @param props.isLive - Whether the lot takes bids now
 * @returns The head tags
 */
export function LotSeo({
  lot,
  title,
  place,
  canonical,
  isLive,
}: {
  lot: LotDetail;
  title: string;
  place: string;
  canonical: string;
  isLive: boolean;
}) {
  const pageTitle = buildTitle(title);
  const description = buildAuctionDescription(
    lot.title,
    lot.year,
    lot.make,
    lot.model,
    place || lot.location
  );
  const ogImage = lot.photos.at(0)?.url ?? DEFAULT_OG_IMAGE;

  return (
    <Helmet>
      <title>{pageTitle}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={canonical} />
      <meta property="og:title" content={pageTitle} />
      <meta property="og:description" content={description} />
      <meta property="og:type" content="product" />
      <meta property="og:url" content={canonical} />
      <meta property="og:image" content={ogImage} />
      <meta property="og:locale" content="en_ZA" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="robots" content={isLive ? "index, follow" : "noindex"} />
      <script type="application/ld+json">
        {JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Product",
          name: title,
          description,
          image: lot.photos.map((photo) => photo.url),
          brand: { "@type": "Brand", name: lot.make },
          offers: {
            "@type": "Offer",
            url: canonical,
            priceCurrency: "ZAR",
            price: lot.currentPrice,
            availability: isLive
              ? "https://schema.org/InStock"
              : "https://schema.org/SoldOut",
            seller: {
              "@type": "Organization",
              name: SITE_NAME,
              url: SITE_URL,
            },
          },
        })}
      </script>
    </Helmet>
  );
}
