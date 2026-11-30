import { useEffect, useRef, type ReactNode } from "react";
import { ConvexProviderWithAuth } from "convex/react";
import { api } from "convex/_generated/api";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter } from "react-router-dom";
import { createRoot } from "react-dom/client";
import { HelmetProvider } from "react-helmet-async";

import t6070 from "@/assets/fixtures/nh-t6070.jpg";
import {
  CATEGORIES,
  KNOWN_ADDRESSES,
  NEW_SELLER,
  READY_SELLER,
  SELL_SETTINGS,
  makeSellDraft,
} from "@/components/listing-wizard/fixtures";
import { BrandingProvider } from "@/contexts/BrandingProvider";
import type { SellDraft } from "@/lib/sellForm";
import Sell from "@/pages/Sell";
import MyListings from "@/pages/dashboard/MyListings";

import { fixtureClient, useFixtureAuth, type Answers } from "./fixtureClient";

/** One frame of `sell-r1`. */
interface Frame {
  id: string;
  label: string;
  page: "sell" | "listings";
  /** URL, and router state for My listings. */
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

/**
 * The T6070 draft with `count` photos, every one showing the mockup photo.
 *
 * @param count - How many of the eight shots are in
 * @param overrides - Fields to replace
 * @returns The draft
 */
function draftWith(count: number, overrides: Partial<SellDraft> = {}) {
  return makeSellDraft(
    overrides,
    Array.from({ length: count }, () => t6070)
  );
}

/** What every Sell frame's queries answer. */
const BASE: Answers = {
  [nameOf(api.sell.getSellSettings)]: SELL_SETTINGS,
  [nameOf(api.sell.getMySellerReadiness)]: READY_SELLER,
  [nameOf(api.sell.getMyCollectionAddresses)]: KNOWN_ADDRESSES,
  [nameOf(api.auctions.getCategories)]: CATEGORIES,
};
const DRAFT = nameOf(api.sell.getMyDraft);
const EDIT = "/sell?edit=lot_t6070&step=";

/**
 * The My listings rows of the "sent" frame.
 *
 * @returns The T6070, waiting for approval, and a Case draft
 */
function listingRows() {
  const row = {
    categoryId: "cat_tractors",
    make: "",
    model: "",
    year: 2016,
    operatingHours: 4850,
    location: "Malmesbury",
    description: "",
    currentPrice: 0,
    images: { front: t6070, additional: [] },
    updatedAt: Date.UTC(2026, 10, 24, 14, 20),
    photoCount: 8,
  };
  return [
    {
      ...row,
      _id: "lot_t6070",
      title: "New Holland T6070",
      status: "pending_review",
      startingPrice: 400_000,
      reservePrice: 450_000,
    },
    {
      ...row,
      _id: "lot_case",
      title: "Case JX45T",
      status: "draft",
      startingPrice: 0,
      reservePrice: 0,
      photoCount: 2,
    },
  ];
}

/** The frames of `sell-r1.html` (plus the not-approved state). */
const FRAMES: Frame[] = [
  {
    id: "resume",
    label: "A draft exists",
    page: "sell",
    url: "/sell",
    answers: {
      ...BASE,
      [DRAFT]: draftWith(5, { startingPrice: 0, reservePrice: 0 }),
    },
  },
  {
    id: "photos",
    label: "Photos, 3 of 8 (tap Next: it stays off)",
    page: "sell",
    url: `${EDIT}1`,
    answers: { ...BASE, [DRAFT]: draftWith(3) },
  },
  {
    id: "photos-ok",
    label: "Photos, all 8",
    page: "sell",
    url: `${EDIT}1`,
    answers: { ...BASE, [DRAFT]: draftWith(8) },
  },
  {
    id: "machine",
    label: "The machine",
    page: "sell",
    url: `${EDIT}2`,
    answers: { ...BASE, [DRAFT]: draftWith(8) },
  },
  {
    id: "machine-error",
    label: "The machine, errors (tap Next)",
    page: "sell",
    url: `${EDIT}2`,
    answers: { ...BASE, [DRAFT]: draftWith(8, { make: "", year: 2036 }) },
  },
  {
    id: "price",
    label: "Condition and price",
    page: "sell",
    url: `${EDIT}3`,
    answers: { ...BASE, [DRAFT]: draftWith(8) },
  },
  {
    id: "price-error",
    label: "Reserve below the opening bid (tap Next)",
    page: "sell",
    url: `${EDIT}3`,
    answers: { ...BASE, [DRAFT]: draftWith(8, { reservePrice: 350_000 }) },
  },
  {
    id: "review",
    label: "Check and send",
    page: "sell",
    url: `${EDIT}4`,
    answers: { ...BASE, [DRAFT]: draftWith(8) },
  },
  {
    id: "gate",
    label: "Check and send, first-time seller (the gate)",
    page: "sell",
    url: `${EDIT}4`,
    answers: {
      ...BASE,
      [nameOf(api.sell.getMySellerReadiness)]: NEW_SELLER,
      [DRAFT]: draftWith(8),
    },
  },
  {
    id: "not-approved",
    label: "Not approved, opened from My listings",
    page: "sell",
    url: `${EDIT}1`,
    answers: {
      ...BASE,
      [DRAFT]: draftWith(8, {
        status: "rejected",
        rejectionReason: "The hour meter photo is blurry. Add a clear one.",
      }),
    },
  },
  {
    id: "photos-legacy",
    label: "Photos, an older URL-only front photo (Upload again)",
    page: "sell",
    url: `${EDIT}1`,
    answers: {
      ...BASE,
      [DRAFT]: (() => {
        const draft = draftWith(8);
        return {
          ...draft,
          photos: draft.photos.map((p) =>
            p.angle === "front" ? { ...p, uploaded: false } : p
          ),
        };
      })(),
    },
  },
  {
    id: "reserve-unset",
    label: "Set a reserve, no amount yet (tap Next)",
    page: "sell",
    url: `${EDIT}3`,
    answers: {
      ...BASE,
      [DRAFT]: draftWith(8, { reservePrice: 0, reserveChoice: "set" }),
    },
  },
  {
    id: "listings-rejected",
    label: "My listings, not approved: one can be sent again, one can't",
    page: "listings",
    url: "/dashboard/listings",
    answers: {
      ...BASE,
      [nameOf(api.auctions.getMyListings)]: listingRows().map((row, i) => ({
        ...row,
        status: "rejected",
        rejectionReason:
          i === 0
            ? "The hour meter photo is blurry. Add a clear one."
            : "This machine was sold elsewhere.",
        canResubmit: i === 0,
      })),
      [nameOf(api.auctions.getMyListingsStats)]: {
        active: 0,
        pending_review: 0,
        draft: 0,
        under_consideration: 0,
        sold: 0,
        unsold: 0,
        rejected: 2,
      },
    },
  },
  {
    id: "sent",
    label: "My listings after Send for approval",
    page: "listings",
    url: "/dashboard/listings",
    state: { sentForApproval: true },
    answers: {
      ...BASE,
      [nameOf(api.auctions.getMyListings)]: listingRows(),
      [nameOf(api.auctions.getMyListingsStats)]: {
        active: 0,
        pending_review: 1,
        draft: 1,
        under_consideration: 0,
        sold: 0,
        unsold: 0,
        rejected: 0,
      },
    },
  },
];

/**
 * The router entry of a frame: its path, query and state.
 *
 * @param frame - The frame
 * @returns The entry
 */
function toEntry(frame: Frame) {
  const url = new URL(frame.url, "https://fixture.invalid");
  return { pathname: url.pathname, search: url.search, state: frame.state };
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
      <ConvexProviderWithAuth
        client={fixtureClient(frame.answers)}
        useAuth={useFixtureAuth}
      >
        <HelmetProvider>
          <BrandingProvider>
            <MemoryRouter initialEntries={[toEntry(frame)]}>
              {frame.page === "sell" ? <Sell /> : <MyListings />}
            </MemoryRouter>
          </BrandingProvider>
        </HelmetProvider>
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
 * Every state of the Sell wizard (`sell-r1`) rendered from fixtures, for the
 * dev-only design-system page. Switch the theme on that page for the dark
 * frames; resize the window for 375 and 1440.
 *
 * @returns The frames
 */
export function DesignSystemSell() {
  return (
    <div className="space-y-6">
      {FRAMES.map((frame) => (
        <FrameView key={frame.id} frame={frame} />
      ))}
    </div>
  );
}
