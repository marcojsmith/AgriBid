import { useEffect, useRef, useState, type ReactNode } from "react";
import { ConvexProviderWithAuth } from "convex/react";
import { api } from "convex/_generated/api";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createRoot } from "react-dom/client";
import { HelmetProvider } from "react-helmet-async";

import { ReportSellerForm } from "@/components/seller/ReportSellerSheet";
import { BrandingProvider } from "@/contexts/BrandingProvider";
import { FixtureWatchIdentity } from "@/contexts/WatchIdentity";
import SellerPage from "@/pages/SellerPage";

import { fixtureClient, useFixtureAuth } from "./fixtureClient";

const HOUR = 3_600_000;

/** One frame of `profile-r2` for the seller page. */
interface Frame {
  id: string;
  label: string;
  answers: Record<string, unknown>;
  /** Show the report sheet's content in place instead of the page. */
  report?: boolean;
}

/**
 * Names a query for the answers map.
 *
 * @param ref - The query reference
 * @returns Its function name
 */
const nameOf = (ref: FunctionReference<"query">): string =>
  getFunctionName(ref);

/**
 * A solid placeholder photo as a data URI (no network).
 *
 * @param colour - Fill colour
 * @returns The data URI
 */
function photo(colour: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${colour}"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * A current lot as the public summary returns it.
 *
 * @param n - Lot number
 * @param title - Make and model
 * @param year - Model year
 * @param hours - Hour meter
 * @param price - Opening price
 * @param colour - Photo colour
 * @param now - The clock (ms)
 * @returns The lot
 */
function currentLot(
  n: number,
  title: string,
  year: number,
  hours: number,
  price: number,
  colour: string,
  now: number
) {
  const [make = "", ...rest] = title.split(" ");
  return {
    _id: `lot${String(n)}`,
    make,
    model: rest.join(" "),
    title,
    year,
    operatingHours: hours,
    location: "Wolmaransstad",
    lotNumber: n,
    startingPrice: price,
    currentPrice: price,
    reserveState: n === 3 ? "none" : "applies",
    status: "assigned",
    auctionId: "sale1",
    auctionEndTime: now + 51 * HOUR,
    images: { front: photo(colour), additional: [] },
  };
}

/**
 * The frames of `profile-r2.html` that belong to the seller page, with times
 * relative to now so every date reads as in the mockup.
 *
 * @param now - The clock (ms)
 * @returns The frames
 */
function buildFrames(now: number): Frame[] {
  const seller = {
    publicName: "Wolmaransstad Boerdery",
    slug: "wolmaransstad-boerdery",
    location: "Wolmaransstad",
    province: "north_west",
    sellerLabel: "Private seller",
    soldCount: 12,
    soldCountCapped: false,
    memberSince: Date.UTC(2025, 10, 5),
    bio: "Tractors and implements from our own farm. Viewing by appointment.",
    isOwn: false,
    reviews: null,
  };
  const sold = [
    ["Massey Ferguson 8670", 640_000, "#7a2d2d"],
    ["Revaro T Rex 915 Loader", 118_000, "#b08a2e"],
    ["John Deere 1140", 52_000, "#3f6b3a"],
    ["Fiat 640", 38_000, "#5a6b7a"],
  ].map(([title, price, colour], i) => ({
    lotId: `sold${String(i)}`,
    title: title as string,
    image: photo(colour as string),
    soldPrice: price as number,
    soldAt: Date.UTC(2026, 9, 27, 9),
  }));
  const lots = {
    current: [
      currentLot(1, "John Deere 8370RT", 2016, 0, 2_000_000, "#2f6b2f", now),
      currentLot(2, "John Deere 8335R", 2013, 9500, 600_000, "#3d7a3a", now),
      currentLot(12, "Hydraulic Disc Harrow", 2018, 0, 17_000, "#a33a2a", now),
    ],
    currentSales: [
      {
        auctionId: "sale1",
        title: "Year End Commercial & Agricultural Auction",
        endTime: now + 51 * HOUR,
        lotCount: 3,
        capped: false,
      },
    ],
    sold,
    soldTotal: 12,
    soldTotalCapped: false,
  };
  const page = (over: Record<string, unknown> = {}) => ({
    kind: "ok",
    seller: { ...seller, ...over },
  });
  const base = {
    [nameOf(api.sellers.getSellerPage)]: page(),
    [nameOf(api.sellers.getSellerPageLots)]: lots,
    [nameOf(api.watchlist.getWatchedLotIdsForLots)]: ["lot2"],
    [nameOf(api.admin.platformSettings.getPlatformSettings)]: {
      watchAlertsEnabled: false,
      pushRemindersEnabled: false,
    },
  };
  const reviews = [
    ["Pieter", "Machine as described. Easy collection.", Date.UTC(2026, 9, 10)],
    ["Sanele", "Seller replied the same day.", Date.UTC(2026, 9, 3)],
    [
      "Annelie",
      "Honest about the condition. Would buy again.",
      Date.UTC(2026, 8, 20),
    ],
  ].map(([name, comment, createdAt]) => ({
    rating: 5,
    comment: comment as string,
    createdAt: createdAt as number,
    reviewerFirstName: name as string,
  }));
  return [
    {
      id: "seller",
      label: "Seller: current sale",
      answers: base,
    },
    {
      id: "seller-reviews",
      label: "Seller: three or more reviews",
      answers: {
        ...base,
        [nameOf(api.sellers.getSellerPage)]: page({
          reviews: { avgRating: 4.8, count: 5 },
        }),
        [nameOf(api.sellers.getSellerPageReviews)]: reviews,
      },
    },
    {
      id: "seller-two-sales",
      label: "Seller: lots in two sales, one block per sale",
      answers: {
        ...base,
        [nameOf(api.sellers.getSellerPageLots)]: {
          ...lots,
          current: [
            ...lots.current,
            {
              ...currentLot(
                7,
                "Massey Ferguson 7726",
                2018,
                3200,
                850_000,
                "#8a2d2d",
                now
              ),
              auctionId: "sale2",
              auctionEndTime: now + 75 * HOUR,
            },
            {
              ...currentLot(
                8,
                "Case IH Puma 185",
                2015,
                6100,
                620_000,
                "#a33a2a",
                now
              ),
              auctionId: "sale2",
              auctionEndTime: now + 75 * HOUR,
            },
          ],
          currentSales: [
            ...lots.currentSales,
            {
              auctionId: "sale2",
              title: "Autumn Machinery Auction",
              endTime: now + 75 * HOUR,
              lotCount: 24,
              capped: true,
            },
          ],
        },
      },
    },
    {
      id: "seller-private",
      label: "Seller: private seller, no lots in a sale",
      answers: {
        ...base,
        [nameOf(api.sellers.getSellerPage)]: page({
          publicName: "Hennie V.",
          slug: "hennie-v",
          location: "Jansenville",
          province: "eastern_cape",
          sellerLabel: "Private seller",
          soldCount: 3,
          memberSince: Date.UTC(2026, 8, 4),
          bio: null,
        }),
        [nameOf(api.sellers.getSellerPageLots)]: {
          current: [],
          currentSales: [],
          sold: sold.slice(2),
          soldTotal: 3,
          soldTotalCapped: false,
        },
      },
    },
    {
      id: "seller-own",
      label: "Seller: your own page (no report flag)",
      answers: {
        ...base,
        [nameOf(api.sellers.getSellerPage)]: page({ isOwn: true }),
      },
    },
    {
      id: "seller-report",
      label: "Report sheet content (tap the flag on a page for the real sheet)",
      answers: base,
      report: true,
    },
  ];
}

/**
 * One frame: the real page inside a fixture client and its own in-memory
 * router, so no frame touches the URL or any backend.
 *
 * @param props - Component props
 * @param props.frame - The frame to render
 * @returns The titled frame
 */
function FrameView({ frame }: { frame: Frame }): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const el = document.createElement("div");
    node.appendChild(el);
    const root = createRoot(el);
    root.render(
      <FixtureWatchIdentity>
        <ConvexProviderWithAuth
          client={fixtureClient(frame.answers)}
          useAuth={useFixtureAuth}
        >
          <BrandingProvider>
            <HelmetProvider>
              <MemoryRouter
                initialEntries={["/sellers/wolmaransstad-boerdery"]}
              >
                {frame.report ? (
                  <div className="mx-auto max-w-lg rounded-t-lg border border-border bg-card px-4 pt-4 pb-5">
                    <h3 className="mb-2 font-display text-xl font-semibold">
                      Report this seller
                    </h3>
                    <ReportSellerForm
                      sellerName="Wolmaransstad Boerdery"
                      onSubmit={() => undefined}
                    />
                  </div>
                ) : (
                  <Routes>
                    <Route path="/sellers/:slug" element={<SellerPage />} />
                  </Routes>
                )}
              </MemoryRouter>
            </HelmetProvider>
          </BrandingProvider>
        </ConvexProviderWithAuth>
      </FixtureWatchIdentity>
    );
    return () => {
      setTimeout(() => {
        root.unmount();
        el.remove();
      }, 0);
    };
  }, [frame]);
  return (
    <section
      aria-label={frame.id}
      className="rounded-md border border-border p-4"
    >
      <h3 className="mb-3 text-sm font-semibold text-muted-foreground">
        {frame.id}: {frame.label}
      </h3>
      <div ref={host} className="mx-auto max-w-page" />
    </section>
  );
}

/**
 * The "Seller page" section of the design-system page: every frame of
 * `profile-r2` that belongs to the public seller page, rendered by the real
 * page with fixture data. Dark mode: use the page's theme switch.
 *
 * @returns The frames
 */
export function DesignSystemSeller() {
  // The clock is fixed at mount so the frames stay stable while the page ticks.
  const [frames] = useState(() => buildFrames(Date.now()));
  return (
    <div className="space-y-8">
      {frames.map((frame) => (
        <FrameView key={frame.id} frame={frame} />
      ))}
    </div>
  );
}
