// app/src/pages/AuctionContainerDetail.tsx
import { useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { Helmet } from "react-helmet-async";
import { ArrowRight, ChevronLeft } from "lucide-react";
import { toast } from "sonner";

import { AddToHomeScreenSheet } from "@/components/ds/AddToHomeScreenSheet";
import { BeforeYouBid } from "@/components/ds/BeforeYouBid";
import { FeesRulesSheet } from "@/components/ds/FeesRulesSheet";
import { TransportQuoteSheet } from "@/components/ds/TransportQuoteSheet";
import { PermissionPrompt } from "@/components/ds/PermissionPrompt";
import { SellerStrip } from "@/components/ds/SellerStrip";
import { StickyBar } from "@/components/ds/StickyBar";
import { EventHeader } from "@/components/event/EventHeader";
import { SortControl } from "@/components/event/SortControl";
import { HomeFilters, type PriceFilter } from "@/components/home/HomeFilters";
import { HomeLotGrid } from "@/components/home/HomeLotGrid";
import { LoadingPage } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { useBranding } from "@/hooks/useBranding";
import { useNow } from "@/hooks/useNow";
import { usePushReminders } from "@/hooks/usePushReminders";
import { useScrolledPast } from "@/hooks/useScrolledPast";
import { useTransportQuote } from "@/hooks/useTransportQuote";
import { useVatRate } from "@/hooks/useVatRate";
import { useCardWatch } from "@/hooks/useCardWatch";
import { useGuestHold } from "@/hooks/useGuestHold";
import { useDebouncedText } from "@/hooks/useDebouncedText";
import { URGENT_MS } from "@/lib/auction-badges";
import { getEventBucket } from "@/lib/auction-utils";
import { formatClosesIn, formatRemaining } from "@/lib/countdown";
import { formatSastDate } from "@/lib/dates";
import type { EventSort } from "@/lib/eventPage";
import { formatLotCount, whatsappLink } from "@/lib/homeSales";
import {
  buildCanonical,
  buildTitle,
  DEFAULT_DESCRIPTION,
  DEFAULT_OG_IMAGE,
} from "@/lib/seo";
import { lotTitle, lotTitleWithYear } from "@/lib/lotTitle";
import type { ShareResult } from "@/lib/share";
import { signInHref, signUpHref } from "@/lib/utils";

/** Lots added by each "Show more" tap. */
const PAGE_SIZE = 24;

/** Quiet time after typing before the sale search is sent. */
const SEARCH_DELAY_MS = 300;

/** Closed-sale filter keys (they replace the category chips). */
type OutcomeKey = "sold" | "not_sold" | "under_consideration";

/** Everything the lot list depends on; a change resets the page count. */
interface Filters {
  category: string | null;
  make: string | null;
  price: PriceFilter;
  outcome: OutcomeKey | null;
  sort: EventSort;
}

const NO_FILTERS: Filters = {
  category: null,
  make: null,
  price: {},
  outcome: null,
  sort: "lot_number",
};

/**
 * Public page for one auction (`event-r4`): the sale header, a lot browser
 * scoped to the sale (search, category chips, price, makes, sort, "Show 24
 * more"), the seller strip, "Before you bid" and, on phones once the header
 * scrolls away, a sticky bar. It covers live, upcoming and closed sales and
 * the signed-in state. Every date, count and price comes from data, the shared
 * formatters and `auctionRules`. Drafts resolve to a not-found state.
 *
 * @returns The AuctionContainerDetail page component.
 */
export default function AuctionContainerDetail() {
  const { id } = useParams<{ id: string }>();
  // Filters and the page count belong to one sale: remount when it changes.
  return <EventPage key={id} id={id} />;
}

/**
 * The page body for one sale. See {@link AuctionContainerDetail}.
 *
 * @param props - Component props
 * @param props.id - The auction id from the URL
 * @returns The page
 */
function EventPage({ id }: { id: string | undefined }) {
  const auctionId = id as Id<"auctions"> | undefined;
  const navigate = useNavigate();
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const guestHeld = useGuestHold(authLoading);
  const branding = useBranding();
  // Ticks every 5 s so the seconds in the last 10 minutes stay current.
  const now = useNow(5000);
  const [searchParams, setSearchParams] = useSearchParams();
  const urlSearch = searchParams.get("q") ?? "";
  // The box is typed into without waiting for the URL (a slow router update
  // would drop characters); a search sent from the header arrives as `?q=`.
  // Only typing waits for a pause before the lots are searched.
  const {
    text: search,
    settled: settledSearch,
    type: typeSearch,
    replace: replaceSearch,
  } = useDebouncedText(urlSearch, SEARCH_DELAY_MS);
  const [seenUrlSearch, setSeenUrlSearch] = useState(urlSearch);
  if (urlSearch !== seenUrlSearch) {
    setSeenUrlSearch(urlSearch);
    replaceSearch(urlSearch);
  }

  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [pages, setPages] = useState({ key: "", count: 1 });
  const [feesOpen, setFeesOpen] = useState(false);
  const transport = useTransportQuote();
  const [sheet, setSheet] = useState<"home-screen" | "permission" | null>(null);
  const [ctaRef, ctaGone] = useScrolledPast();
  const reminders = usePushReminders(auctionId);

  const auction = useQuery(
    api.auctions.getPublishedAuction,
    auctionId ? { auctionId } : "skip"
  );
  const settings = useQuery(
    api.admin.platformSettings.getPlatformSettings,
    auctionId ? {} : "skip"
  );
  const vatRatePct = useVatRate();
  const facets = useQuery(
    api.auctions.getEventFacets,
    auctionId && auction ? { auctionId } : "skip"
  );
  const featuredRows = useQuery(
    api.engagement.getMostEngagedLots,
    auctionId && auction ? { auctionId, limit: 1 } : "skip"
  );

  const searchText = settledSearch.trim().slice(0, 60);
  // A sale that closes while the page is open swaps its category, make and
  // price chips for outcome chips; the hidden filters must stop applying.
  const closedNow =
    auction !== undefined &&
    auction !== null &&
    getEventBucket(auction, now) === "closed";
  const applied: Filters = closedNow
    ? { ...NO_FILTERS, outcome: filters.outcome, sort: filters.sort }
    : { ...filters, outcome: null };
  const filterKey = JSON.stringify([applied, searchText]);
  const pageCount = pages.key === filterKey ? pages.count : 1;
  const limit = pageCount * PAGE_SIZE;
  const latestLots = useQuery(
    api.auctions.getEventLots,
    auctionId && auction
      ? {
          auctionId,
          search: searchText === "" ? undefined : searchText,
          categoryId: (applied.category ?? undefined) as
            Id<"equipmentCategories"> | undefined,
          make: applied.make ?? undefined,
          minPrice: applied.price.min,
          maxPrice: applied.price.max,
          outcome: applied.outcome ?? undefined,
          sort: applied.sort,
          limit,
        }
      : "skip"
  );

  // Keep the previous list on screen while the next one loads, so a sort,
  // filter or "Show more" does not flash a loading state or lose the scroll.
  const [keptLots, setKeptLots] = useState(latestLots);
  const [pinnedExample, setPinnedExample] = useState<{
    title: string;
    bid: number;
  } | null>(null);
  if (latestLots !== undefined && latestLots !== keptLots) {
    setKeptLots(latestLots);
  }
  const lotsResult = latestLots ?? keptLots;
  const watch = useCardWatch(
    signInHref(`/auctions/${auctionId ?? ""}`),
    (lotsResult?.lots ?? [])
      .filter(
        (lot) =>
          (lot.status === undefined || lot.status === "assigned") &&
          lot.effectiveEndTime > now
      )
      .map((lot) => lot._id)
  );

  if (auction === undefined) {
    return <LoadingPage message="Loading sale..." className="min-h-dvh" />;
  }

  if (auction === null || !auctionId) {
    return (
      <div className="mx-auto max-w-lg space-y-4 px-4 py-24 text-center">
        <h1 className="font-display text-2xl font-semibold">Sale not found</h1>
        <p className="text-muted-foreground">
          This sale may not exist or is not yet published.
        </p>
        <Button asChild variant="outline">
          <Link to="/auctions">See all sales</Link>
        </Button>
      </div>
    );
  }

  const bucket = getEventBucket(auction, now);
  const closed = bucket === "closed";
  const upcoming = bucket === "upcoming";
  const emptyLive =
    bucket === "live" &&
    (auction.empty ?? (facets?.total === 0 && !facets.capped));
  // Fees, the deposit and bidding wait for both of these: nothing about them is
  // shown from a default or a guess. The sale's own premium is stored as a
  // fraction, the setting as a percent.
  const terms =
    settings && vatRatePct !== undefined
      ? {
          premiumPct:
            auction.defaultBuyerPremiumPct !== undefined
              ? Number((auction.defaultBuyerPremiumPct * 100).toFixed(4))
              : settings.buyerPremiumPct,
          vatRatePct,
          deposit: settings.deposit,
        }
      : undefined;
  const waHref = whatsappLink(branding?.businessInfo?.whatsapp);
  const canonical = buildCanonical(`/auctions/${auction._id}`);
  const pageTitle = buildTitle(auction.title);
  const description = auction.description ?? DEFAULT_DESCRIPTION;
  // A guest who registers or signs in comes back to this sale.
  const registerHref = signUpHref(`/auctions/${auction._id}`);
  const loginHref = signInHref(`/auctions/${auction._id}`);

  const featuredRow = featuredRows?.[0];
  const firstLot = lotsResult?.lots[0];
  const candidate = featuredRow
    ? {
        title: lotTitleWithYear(featuredRow.lot),
        bid:
          featuredRow.bids > 0
            ? featuredRow.lot.currentPrice
            : featuredRow.lot.startingPrice,
      }
    : firstLot
      ? {
          title: lotTitle(firstLot),
          bid:
            firstLot.bids > 0 ? firstLot.currentPrice : firstLot.startingPrice,
        }
      : null;
  // Pin the cost box example: a sort or filter must not change it.
  if (pinnedExample === null && candidate !== null) {
    setPinnedExample(candidate);
  }
  const example = featuredRow ? candidate : pinnedExample;
  // Until the ranking and the lots are in, the sale may yet have an example.
  const exampleKnown = featuredRows !== undefined && lotsResult !== undefined;

  const outcomes = facets?.outcomes;
  const outcomeOptions = outcomes
    ? [
        { key: "sold", label: "Sold", count: outcomes.sold },
        { key: "not_sold", label: "Not sold", count: outcomes.notSold },
        {
          key: "under_consideration",
          label: "Under consideration",
          count: outcomes.underConsideration,
        },
      ].filter((option) => option.count > 0)
    : [];
  const categoryOptions = (facets?.categories ?? []).map((c) => ({
    key: c.categoryId,
    label: c.name,
    count: c.count,
  }));
  const makeOptions = (facets?.makes ?? []).map((m) => ({
    key: m.make,
    label: m.make,
    count: m.count,
  }));

  const update = (next: Partial<Filters>) => {
    setFilters({ ...filters, ...next });
  };
  const clearFilters = () => {
    setFilters(NO_FILTERS);
    replaceSearch("");
    if (urlSearch !== "") {
      setSearchParams(
        (params) => {
          const next = new URLSearchParams(params);
          next.delete("q");
          return next;
        },
        { replace: true }
      );
    }
  };

  const handleShare = (result: ShareResult) => {
    if (result === "copied") toast.success("Link copied");
    else if (result === "failed") toast.error("Couldn't share this link");
  };

  const enableReminder = async () => {
    const result = await reminders.enable();
    if (result === "granted") {
      toast.success("Reminder set. We'll notify you when this sale opens.");
    } else if (result === "denied") {
      toast.error("Notifications are blocked in your browser settings.");
    } else if (result === "unsupported") {
      toast.error("This browser can't show notifications.");
    } else {
      toast.error("Couldn't set the reminder. Try again.");
    }
  };
  const handleRemind = async () => {
    const step = reminders.nextStep();
    if (step === "remove") {
      try {
        await reminders.disable();
        toast.success("Reminder removed.");
      } catch {
        toast.error("Couldn't remove the reminder. Try again.");
      }
    } else if (step === "home-screen") {
      setSheet("home-screen");
    } else if (step === "sign-in" && authLoading) {
      // Past the hold, a signed-in viewer can still look like a guest.
      toast.info("Still checking your sign-in. Try again in a moment.");
    } else if (step === "sign-in") {
      toast.info("Please sign in to get reminders");
      void navigate(loginHref);
    } else if (step === "unsupported") {
      toast.error("This browser can't show notifications.");
    } else if (step === "subscribe") {
      await enableReminder();
    } else {
      setSheet("permission");
    }
  };
  const handleAllow = () => {
    setSheet(null);
    void enableReminder();
  };

  const matched = lotsResult?.matched ?? 0;
  const shown = lotsResult?.lots.length ?? 0;
  const remaining = matched - shown;
  const lots = lotsResult?.lots ?? [];
  const filtersOn =
    applied.category !== null ||
    applied.make !== null ||
    applied.outcome !== null ||
    applied.price.min !== undefined ||
    applied.price.max !== undefined ||
    searchText !== "";

  const showSticky = ctaGone && !closed && !emptyLive && terms !== undefined;
  const stickyTitle = upcoming
    ? `Opens in ${formatRemaining(Math.max(auction.startTime - now, 1000))}`
    : formatClosesIn(auction.effectiveEndTime - now);
  const stickySub = formatSastDate(
    upcoming ? auction.startTime : auction.effectiveEndTime
  );

  return (
    <>
      <Helmet>
        <title>{pageTitle}</title>
        <meta name="description" content={description} />
        <link rel="canonical" href={canonical} />
        <meta property="og:title" content={pageTitle} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content="website" />
        <meta property="og:url" content={canonical} />
        <meta
          property="og:image"
          content={auction.bannerImageUrl ?? DEFAULT_OG_IMAGE}
        />
        <meta name="twitter:card" content="summary_large_image" />
      </Helmet>

      <nav
        aria-label="Back"
        className="container mx-auto max-w-page px-4 py-2.5"
      >
        <Link
          to="/auctions"
          className="inline-flex min-h-11 items-center gap-1 text-body font-medium"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          Sales
        </Link>
      </nav>

      <EventHeader
        sale={{
          title: auction.title,
          startTime: auction.startTime,
          endTime: auction.endTime,
          effectiveEndTime: auction.effectiveEndTime,
          bucket: emptyLive ? "empty" : bucket,
        }}
        now={now}
        example={example ?? (exampleKnown ? null : undefined)}
        terms={terms}
        signedIn={isAuthenticated}
        guestHeld={guestHeld}
        registerHref={registerHref}
        closed={
          closed && facets
            ? {
                sold: facets.outcomes.sold,
                total: facets.total,
                soldTotal: facets.outcomes.soldTotal,
                underConsideration: facets.outcomes.underConsideration,
              }
            : null
        }
        onRemind={
          upcoming &&
          settings?.pushRemindersEnabled &&
          reminders.availability !== "unavailable"
            ? () => {
                void handleRemind();
              }
            : undefined
        }
        reminded={reminders.reminded}
        // A tap before sign-in loads would send this viewer to sign in.
        remindDisabled={reminders.availability === "loading" || guestHeld}
        onFeesClick={() => {
          setFeesOpen(true);
        }}
        onTransportClick={() => {
          transport.setOpen(true);
        }}
        shareUrl={canonical}
        onShareResult={handleShare}
        ctaRef={ctaRef}
      />

      <section
        aria-label="Lots"
        hidden={emptyLive}
        className="container mx-auto max-w-page px-4 py-5 md:py-8"
      >
        {/* With the lots, not before: filters arriving first push them down. */}
        {facets && lotsResult ? (
          <HomeFilters
            total={facets.total}
            totalCapped={facets.capped}
            categories={closed ? outcomeOptions : categoryOptions}
            makes={closed ? [] : makeOptions}
            priceRange={closed ? null : facets.priceRange}
            category={closed ? applied.outcome : applied.category}
            make={applied.make}
            price={applied.price}
            onCategory={(key) => {
              if (closed) update({ outcome: key as OutcomeKey | null });
              else update({ category: key });
            }}
            onMake={(key) => {
              update({ make: key });
            }}
            onPrice={(price) => {
              update({ price });
            }}
            searchValue={search}
            onSearchChange={typeSearch}
            className="mb-4"
          />
        ) : null}

        {emptyLive ? null : lotsResult && facets ? (
          <>
            {/* Names the grid for screen readers: the cards are h3. */}
            <h2 className="sr-only">Lots</h2>
            <SortControl
              countText={formatLotCount(
                filtersOn ? matched : facets.total,
                !filtersOn && facets.capped
              )}
              value={applied.sort}
              onChange={(sort) => {
                update({ sort });
              }}
              className="mb-4"
            />
            {lots.length > 0 ? (
              <HomeLotGrid
                lots={lots}
                watchedIds={watch.watchedIds}
                loadingIds={watch.loadingIds}
                onToggleWatch={(lotId) => {
                  void watch.toggleWatch(lotId);
                }}
                showCloses={false}
                now={now}
              />
            ) : (
              <div className="py-8">
                <p className="text-muted-foreground">
                  {facets.total === 0
                    ? "No lots in this sale yet."
                    : "No lots match these filters."}
                </p>
                {facets.total > 0 && filtersOn ? (
                  <Button
                    variant="outline"
                    className="mt-3"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </Button>
                ) : null}
              </div>
            )}
            {remaining > 0 ? (
              <Button
                variant="outline"
                className="mt-6 w-full md:w-auto"
                onClick={() => {
                  setPages({ key: filterKey, count: pageCount + 1 });
                }}
              >
                Show {Math.min(PAGE_SIZE, remaining)} more · {shown} of{" "}
                {matched}
              </Button>
            ) : null}
            {closed ? (
              <Button asChild variant="outline" className="mt-6 w-full">
                <Link to="/">
                  See current sales
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            ) : null}
          </>
        ) : (
          <p role="status" className="min-h-dvh py-8 text-muted-foreground">
            Loading lots
          </p>
        )}
      </section>

      {!closed && !emptyLive && waHref && settings ? (
        <SellerStrip
          href={waHref}
          commissionPct={settings.sellerCosts.commissionPct}
          className="container mx-auto max-w-page border"
        />
      ) : null}

      {closed || emptyLive || !settings ? null : (
        <BeforeYouBid
          className="mt-8"
          onTransportClick={() => {
            transport.setOpen(true);
          }}
          finance={settings.financeContact}
          depositEnabled={settings.deposit.enabled}
        />
      )}

      {showSticky ? <div className="h-[68px] md:hidden" /> : null}
      {terms && !emptyLive ? (
        <FeesRulesSheet
          open={feesOpen}
          onOpenChange={setFeesOpen}
          premiumPct={terms.premiumPct}
          vatRatePct={terms.vatRatePct}
          deposit={terms.deposit}
          exampleBid={example?.bid}
        />
      ) : null}
      <TransportQuoteSheet {...transport.sheetProps} />
      <AddToHomeScreenSheet
        open={sheet === "home-screen"}
        onOpenChange={(open) => {
          if (!open) setSheet(null);
        }}
      />
      <PermissionPrompt {...watch.promptProps} />
      <PermissionPrompt
        open={sheet === "permission"}
        onOpenChange={(open) => {
          if (!open) setSheet(null);
        }}
        onAllow={handleAllow}
        description="So we can tell you when this sale opens."
      />
      {closed || !terms ? null : (
        <StickyBar
          hidden={!showSticky || guestHeld}
          title={stickyTitle}
          sub={stickySub}
          urgent={!upcoming && auction.effectiveEndTime - now < URGENT_MS}
          whatsappHref={waHref}
          cta={isAuthenticated ? "My bids" : "Register to bid"}
          onCta={() => {
            void navigate(isAuthenticated ? "/dashboard/bids" : registerHref);
          }}
          label={isAuthenticated ? "My bids" : "Register to bid"}
        />
      )}
    </>
  );
}
