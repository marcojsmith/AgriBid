import { useEffect, useRef, useState, type ReactNode } from "react";
import { ConvexProviderWithAuth } from "convex/react";
import { api } from "convex/_generated/api";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createRoot } from "react-dom/client";

import t6070 from "@/assets/fixtures/nh-t6070.jpg";
import {
  countsFor,
  listingLotId,
  makeListingRow,
  makeSaleDetails,
  mockupRows,
} from "@/components/my-listings/fixtures";
import { BrandingProvider } from "@/contexts/BrandingProvider";
import type { ListingRow } from "@/lib/myListings";
import MyListings from "@/pages/dashboard/MyListings";
import ReviewTopBid from "@/pages/dashboard/ReviewTopBid";
import SaleDetails from "@/pages/dashboard/SaleDetails";

import { fixtureClient, useFixtureAuth, type Answers } from "./fixtureClient";

const DAY = 86_400_000;

/** One frame of `mylistings-r1-sol`. */
interface Frame {
  id: string;
  label: string;
  url: string;
  state?: unknown;
  answers: Answers;
}

/**
 * Names a query for the answers map.
 *
 * @param ref - The query reference
 * @returns Its function name
 */
const nameOf = (ref: FunctionReference<"query">): string =>
  getFunctionName(ref);

const LIST = nameOf(api.myListings.listMyLots);
const COUNTS = nameOf(api.myListings.getMyListingCounts);

/**
 * List and count answers for a set of rows.
 *
 * @param rows - The rows the list shows
 * @param counted - The rows the counts are taken from (default `rows`)
 * @param totalAll - Override the All count
 * @param hasMore - Whether "Show more" appears
 * @returns The answers
 */
function listing(
  rows: ListingRow[],
  counted: ListingRow[] = rows,
  totalAll?: number,
  hasMore = false
): Answers {
  return {
    [LIST]: { rows, hasMore, limitReached: false, minPhotos: 8 },
    // No tax invoices in these frames.
    [nameOf(api.invoices.getMyLotDocuments)]: null,
    [COUNTS]: countsFor(counted, totalAll),
    [nameOf(api.sell.getSellSettings)]: {
      approvalBusinessDays: 2,
      minPhotos: 8,
      commissionPct: 8,
      vatRatePct: 15,
    },
    [nameOf(api.admin.getBusinessInfo)]: {
      businessName: "AgriBid",
      whatsapp: "+27 83 700 0000",
    },
  };
}

/**
 * The frames, with times relative to `now` so deadlines read as in the mockup.
 *
 * @param now - The clock (ms)
 * @returns The frames
 */
function buildFrames(now: number): Frame[] {
  const all = mockupRows(now, t6070);
  const group = (statuses: string[]) =>
    all.filter((row) => statuses.includes(row.status));
  const decision = all[0];
  const dealerRows = [0, 1, 2, 3, 6, 8].flatMap((i) => {
    const row = all.at(i);
    return row ? [row] : [];
  });
  return [
    {
      id: "main",
      label: "To do: decision, not approved, draft",
      url: "/dashboard/listings",
      answers: listing(
        group(["under_consideration", "rejected", "draft"]),
        all
      ),
    },
    {
      id: "progress",
      label: "In progress: live, scheduled, waiting, approved",
      url: "/dashboard/listings?filter=progress",
      answers: listing(group(["assigned", "pending_review", "approved"]), all),
    },
    {
      id: "closed",
      label: "Closed: sold paid, sold unpaid, unsold with Relist",
      url: "/dashboard/listings?filter=closed",
      answers: listing(group(["sold", "unsold"]), all),
    },
    {
      id: "all",
      label: "All eleven lots, grouped",
      url: "/dashboard/listings?filter=all",
      answers: listing(all),
    },
    {
      id: "sent",
      label: "After Send for approval (from Sell)",
      url: "/dashboard/listings",
      state: { sentForApproval: true, lotId: listingLotId("t6070") },
      answers: listing([
        makeListingRow({
          lotId: listingLotId("t6070"),
          title: "New Holland T6070",
          status: "pending_review",
          photo: t6070,
          startingPrice: 400_000,
          reservePrice: 450_000,
          photoCount: 8,
        }),
        ...group(["draft"]),
      ]),
    },
    {
      id: "empty",
      label: "First-time seller",
      url: "/dashboard/listings",
      answers: listing([]),
    },
    {
      id: "dealer",
      label: "Dealer with 60 lots: search, sort, Show more",
      url: "/dashboard/listings?filter=all",
      answers: listing(dealerRows, all, 60, true),
    },
    {
      id: "decision",
      label: "Review top bid (tap Accept or Decline for the sheets)",
      url: "/dashboard/listings/lot_jx110/review",
      answers: {
        ...listing(all),
        [nameOf(api.myListings.getMyLot)]: decision,
      },
    },
    {
      id: "sold",
      label: "Sale details: paid, collection arranged",
      url: "/dashboard/listings/lot_jd1140/sale",
      answers: {
        ...listing(all),
        [nameOf(api.sellerSales.getMySaleDetails)]: makeSaleDetails(now, t6070),
      },
    },
    {
      id: "sold-ready",
      label: "Sale details: paid, ready to arrange (add the date)",
      url: "/dashboard/listings/lot_jd1140/sale",
      answers: {
        ...listing(all),
        [nameOf(api.sellerSales.getMySaleDetails)]: makeSaleDetails(
          now,
          t6070,
          { collection: { canRecord: true } }
        ),
      },
    },
    {
      id: "sold-unpaid",
      label: "Sale details: waiting for the buyer's payment",
      url: "/dashboard/listings/lot_revaro/sale",
      answers: {
        ...listing(all),
        [nameOf(api.sellerSales.getMySaleDetails)]: makeSaleDetails(
          now,
          t6070,
          {
            lotId: listingLotId("revaro"),
            title: "Revaro T Rex 915 Loader",
            payout: {
              salePrice: 118_000,
              commission: 9440,
              commissionRate: 0.08,
              vatRatePct: 15,
              vat: 1416,
              payout: 107_144,
            },
            payoutStatus: { kind: "waiting_payment", payoutDays: 7 },
            buyerPayment: { status: "awaiting", payBy: now + DAY },
            collection: { canRecord: false },
          }
        ),
      },
    },
  ];
}

/**
 * The router entry of a frame.
 *
 * @param frame - The frame
 * @returns The entry
 */
function toEntry(frame: Frame) {
  const url = new URL(frame.url, "https://fixture.invalid");
  return { pathname: url.pathname, search: url.search, state: frame.state };
}

/**
 * One frame: the real pages inside a fixture client and their own in-memory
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
      <ConvexProviderWithAuth
        client={fixtureClient(frame.answers)}
        useAuth={useFixtureAuth}
      >
        <BrandingProvider>
          <MemoryRouter initialEntries={[toEntry(frame)]}>
            <Routes>
              <Route path="/dashboard/listings" element={<MyListings />} />
              <Route
                path="/dashboard/listings/:lotId/review"
                element={<ReviewTopBid />}
              />
              <Route
                path="/dashboard/listings/:lotId/sale"
                element={<SaleDetails />}
              />
              <Route path="*" element={null} />
            </Routes>
          </MemoryRouter>
        </BrandingProvider>
      </ConvexProviderWithAuth>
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
      data-frame={frame.id}
      className="rounded-md border border-border p-4"
    >
      <h3 className="mb-3 text-sm font-semibold text-muted-foreground">
        {frame.id}: {frame.label}
      </h3>
      <div ref={host} />
    </section>
  );
}

/**
 * Every state of My listings (`mylistings-r1-sol`) rendered from fixtures,
 * for the dev-only design-system page: the four filters, the Sell handoff,
 * the first-time seller, a dealer, Review top bid and Sale details. Switch
 * the theme on that page for the dark frames; resize for 375 and 1440.
 *
 * @returns The frames
 */
export function DesignSystemMyListings() {
  const [frames] = useState(() => buildFrames(Date.now()));
  return (
    <div className="space-y-6">
      {frames.map((frame) => (
        <FrameView key={frame.id} frame={frame} />
      ))}
    </div>
  );
}
