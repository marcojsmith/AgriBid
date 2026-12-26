// app/src/pages/Home.tsx
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { useConvexAuth, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import {
  Link,
  useNavigate,
  NavigationType,
  useNavigationType,
  useSearchParams,
} from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { Search } from "lucide-react";

import { BeforeYouBid } from "@/components/ds/BeforeYouBid";
import { PermissionPrompt } from "@/components/ds/PermissionPrompt";
import { TransportQuoteSheet } from "@/components/ds/TransportQuoteSheet";
import { HomeHero, type HeroPhoto } from "@/components/home/HomeHero";
import { HomeLotGrid } from "@/components/home/HomeLotGrid";
import { HowItWorksSheet } from "@/components/home/HowItWorksSheet";
import { SaleList } from "@/components/home/SaleList";
import { SellerLine } from "@/components/home/SellerLine";
import { LotBrowser } from "@/components/LotBrowser";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranding } from "@/hooks/useBranding";
import { useCardWatch } from "@/hooks/useCardWatch";
import { isWatchVisible } from "@/lib/watchVisibility";
import { useGuestHold } from "@/hooks/useGuestHold";
import { useNow } from "@/hooks/useNow";
import { useTransportQuote } from "@/hooks/useTransportQuote";
import { PAGINATION_INITIAL_ITEMS } from "@/lib/constants";
import { formatRand } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import { formatLotCount, pickHomeSales, whatsappLink } from "@/lib/homeSales";
import { lotTitleWithYear } from "@/lib/lotTitle";
import {
  buildTitle,
  buildCanonical,
  DEFAULT_DESCRIPTION,
  DEFAULT_OG_IMAGE,
} from "@/lib/seo";

/** Lots in the Home grid: two show on phones, all four from `md`. */
const GRID_SIZE = 4;

/** The most sales the lot queries read (matches the backend cap). */
const MAX_LOT_SALES = 4;

/** The most sales Home lists; `/auctions` has the rest. */
const LISTED_SALES = 3;

/** The most category chips. */
const MAX_CATEGORIES = 6;

/** How many more sales to read while looking for a live one. */
const SALE_PAGE = 12;

/** The most sales read while looking for a live one. */
const MAX_SALES_READ = 60;

const CONTAINER = "mx-auto max-w-page px-4";
const HEADING = "font-display text-xl font-semibold md:text-2xl";

/**
 * Says a lot's price as the cards do.
 *
 * @param bids - Number of bids
 * @param current - The current bid
 * @param opening - The opening price
 * @returns "Current bid R 230 000" or "Opening bid R 15 500"
 */
function priceText(bids: number, current: number, opening: number): string {
  return bids > 0
    ? `Current bid ${formatRand(current)}`
    : `Opening bid ${formatRand(opening)}`;
}

/**
 * Whether two lists hold the same sales, in any order. Neither repeats one.
 *
 * @param a - Sale ids
 * @param b - Sale ids
 * @returns True when they match
 */
function sameSales(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/**
 * The home search box: goes to the results page.
 *
 * @returns The form
 */
function HomeSearch() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (text) void navigate(`/?q=${encodeURIComponent(text)}`);
  };

  return (
    <form onSubmit={submit} role="search" className="flex gap-2 md:hidden">
      <label htmlFor="home-search" className="sr-only">
        Search make or model
      </label>
      <Input
        id="home-search"
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        placeholder="Search make or model"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
        className="h-12 min-w-0 flex-1 bg-card text-base"
      />
      <Button type="submit" className="h-12">
        <Search aria-hidden="true" />
        Search
      </Button>
    </form>
  );
}

/**
 * The AgriBid home page, "machine first": the most engaged lot's photo with
 * what AgriBid is, how many lots are open and how to start; search and
 * category chips; a few lots open for bids; up to three sales; one line for
 * sellers; and "Before you bid". With `?q=` or `?lots=all` it shows the lot
 * results instead. Every count, price and date comes from data.
 *
 * @returns The JSX element for the Home page
 */
export default function Home() {
  const [searchParams] = useSearchParams();
  // Ticks every 5 s so the seconds in the last 10 minutes stay current.
  const now = useNow(5000);
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const guestHeld = useGuestHold(authLoading);
  const branding = useBranding();

  const allLots = searchParams.get("lots") === "all";
  const query = searchParams.get("q");
  const results = allLots || Boolean(query);

  // Switching between home and results starts at the top, on the new heading.
  // Back and forward keep the browser's own place.
  const navigationType = useNavigationType();
  const viewRef = useRef<HTMLDivElement>(null);
  const previousResults = useRef(results);
  useEffect(() => {
    if (previousResults.current === results) return;
    previousResults.current = results;
    if (navigationType === NavigationType.Pop) return;
    window.scrollTo(0, 0);
    viewRef.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, [results, navigationType]);

  const [howOpen, setHowOpen] = useState(false);
  const [failedPhotos, setFailedPhotos] = useState<readonly string[]>([]);
  const transport = useTransportQuote();

  const active = usePaginatedQuery(
    api.auctions.getPublishedAuctions,
    results ? "skip" : { status: "active" },
    { initialNumItems: PAGINATION_INITIAL_ITEMS }
  );
  // A sale with no lots left to bid on is neither shown nor counted here.
  const found = useMemo(
    () =>
      pickHomeSales(active.results, now).flatMap((sale) => {
        const count = sale.openLotCount ?? sale.lotCount;
        if (count === 0) return [];
        // In overtime only extended lots are still open, and the sale does not
        // say how many: claim one. A staggered sale is in overtime only after
        // its last lot's scheduled close.
        const overtime =
          sale.bucket === "live" &&
          (sale.lastLotCloseTime ?? sale.endTime) <= now;
        return [
          {
            ...sale,
            lotCount: overtime ? 1 : count,
            lotCountCapped:
              overtime || (sale.openLotCountCapped ?? sale.lotCountCapped),
          },
        ];
      }),
    [active.results, now]
  );

  // Sales come newest first, so a live one may be on a later page. Read on
  // before saying anything about what is or is not open.
  const searching =
    !results &&
    !found.some((sale) => sale.bucket === "live") &&
    (active.status === "CanLoadMore" || active.status === "LoadingMore") &&
    active.results.length < MAX_SALES_READ;
  const { status: salesStatus, loadMore } = active;
  useEffect(() => {
    if (searching && salesStatus === "CanLoadMore") loadMore(SALE_PAGE);
  }, [searching, salesStatus, loadMore]);

  const loading = salesStatus === "LoadingFirstPage" || searching;
  const open = loading ? [] : found;
  const live = open.filter((sale) => sale.bucket === "live");
  const anyLive = live.length > 0;
  // Lots come from the live sales; before any opens, from the upcoming ones.
  const lotSaleIds = (anyLive ? live : open)
    .slice(0, MAX_LOT_SALES)
    .map((sale) => sale._id);

  const settings = useQuery(
    api.admin.platformSettings.getPlatformSettings,
    results ? "skip" : {}
  );
  // Asked together with the sales, not after them: the server picks the sales
  // itself. Its answer is used only while it picks the ones this page does. Once
  // it does not (more live sales than it takes, say), the page keeps to asking
  // with its own.
  const [missed, setMissed] = useState(false);
  const guess = useQuery(
    api.auctions.getHomeShowcase,
    results || missed ? "skip" : { limit: GRID_SIZE }
  );
  const guessFits = guess !== undefined && sameSales(guess.saleIds, lotSaleIds);
  if (guess !== undefined && lotSaleIds.length > 0 && !guessFits) {
    setMissed(true);
  }
  const own = useQuery(
    api.auctions.getHomeShowcase,
    missed && lotSaleIds.length > 0
      ? { auctionIds: lotSaleIds, limit: GRID_SIZE }
      : "skip"
  );
  let current: typeof own;
  if (lotSaleIds.length > 0) {
    if (missed) current = own;
    else if (guessFits) current = guess;
  }

  // A new question starts with no answer. What was last shown stays until it
  // has one, so the page never blanks under a reader.
  const [held, setHeld] = useState(current);
  if (held !== current && (current !== undefined || lotSaleIds.length === 0)) {
    setHeld(current);
  }
  const pending = lotSaleIds.length > 0 && current === undefined;
  const home = pending ? held : current;

  // A cached result cannot track time, so lots that have closed since the
  // query ran are dropped here.
  const lots = (home?.lots ?? []).filter((lot) => lot.effectiveEndTime > now);
  const waiting = pending && lots.length === 0;
  const watch = useCardWatch(
    `/login?callbackUrl=${encodeURIComponent("/")}`,
    results || waiting
      ? []
      : lots.filter((lot) => isWatchVisible(lot, now)).map((lot) => lot._id)
  );

  // Counts are lower bounds when a sale was capped or not all are loaded.
  const allLoaded = salesStatus === "Exhausted";
  const counted = anyLive ? live : open;
  const lotTotal = counted.reduce((sum, sale) => sum + sale.lotCount, 0);
  const lotTotalCapped =
    !allLoaded || counted.some((sale) => sale.lotCountCapped);
  const lotsText = formatLotCount(lotTotal, lotTotalCapped);
  let line = "";
  if (anyLive) {
    line = `${lotsText} open now, across South Africa.`;
  } else if (allLoaded) {
    line =
      open.length > 0
        ? `${lotsText}, bidding opens ${formatSastDate(open[0].startTime)}.`
        : "No sales are open right now.";
  }

  // The most engaged lot still open, else the first pictured lot of the grid.
  // The ranking arrives with the grid, so the photo is never swapped under a
  // tap for want of it.
  const ranked =
    home?.featured && home.featured.effectiveEndTime > now
      ? [home.featured]
      : [];
  const picked = [...ranked, ...lots]
    .map((lot): HeroPhoto => ({
      href: `/auction/${lot._id}`,
      title: lotTitleWithYear(lot),
      price: priceText(lot.bids, lot.currentPrice, lot.startingPrice),
      imageUrl: lot.leadImageUrl ?? "",
      card: lot.leadImageCard,
    }))
    .find(
      (photo) => photo.imageUrl !== "" && !failedPhotos.includes(photo.imageUrl)
    );
  const photoLoading = loading || pending;

  const waHref = whatsappLink(branding?.businessInfo?.whatsapp);
  // "Other" tells a visitor nothing.
  // The chips lead to open lots only.
  const categories = ((anyLive ? home?.categories : undefined) ?? [])
    .filter((category) => category.name.trim().toLowerCase() !== "other")
    .slice(0, MAX_CATEGORIES);
  const salesTotal = `${String(open.length)}${allLoaded ? "" : "+"}`;

  // The title follows the results heading: a search wins over the all-lots view.
  const pageTitle = buildTitle(
    query
      ? `Results for "${query}"`
      : allLots
        ? "All lots"
        : "Agricultural Equipment Auctions"
  );
  const canonical = buildCanonical(allLots && !query ? "/?lots=all" : "/");

  return (
    <div ref={viewRef}>
      <Helmet>
        <title>{pageTitle}</title>
        <meta name="description" content={DEFAULT_DESCRIPTION} />
        <link rel="canonical" href={canonical} />
        <meta property="og:title" content={pageTitle} />
        <meta property="og:description" content={DEFAULT_DESCRIPTION} />
        <meta property="og:type" content="website" />
        <meta property="og:url" content={canonical} />
        <meta property="og:image" content={DEFAULT_OG_IMAGE} />
        <meta name="robots" content="index, follow" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={pageTitle} />
        <meta name="twitter:description" content={DEFAULT_DESCRIPTION} />
        <meta name="twitter:image" content={DEFAULT_OG_IMAGE} />
        <meta name="twitter:url" content={canonical} />
      </Helmet>
      {results ? (
        <div className="container mx-auto px-4 py-4 md:px-8 md:py-8">
          <LotBrowser />
        </div>
      ) : (
        <>
          <HomeHero
            photo={picked ?? (photoLoading ? "loading" : null)}
            onPhotoError={(url) => {
              setFailedPhotos((failed) => [...failed, url]);
            }}
            line={line}
            // While sign-in loads, a guest is shown as one; only a likely
            // sign-in is waited for (ADR 0039).
            signedIn={guestHeld ? undefined : !authLoading && isAuthenticated}
            deposit={settings?.deposit}
            onHowItWorks={() => {
              setHowOpen(true);
            }}
          />

          {loading ? (
            <p
              role="status"
              className="min-h-dvh px-4 py-10 text-center text-muted-foreground"
            >
              Loading sales
            </p>
          ) : null}

          {anyLive ? (
            <div className={`${CONTAINER} space-y-3 pt-4`}>
              <HomeSearch />
              {categories.length > 0 ? (
                <ul aria-label="Categories" className="flex flex-wrap gap-2">
                  {categories.map((category) => (
                    <li key={category.categoryId}>
                      <Link
                        to={`/?lots=all&category=${category.categoryId}`}
                        className="inline-flex min-h-11 items-center rounded-md border border-border bg-card px-3 text-sm hover:bg-accent"
                      >
                        {category.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {lotSaleIds.length > 0 && (waiting || lots.length > 0) ? (
            <section
              aria-labelledby="home-lots"
              className={`${CONTAINER} pt-6 md:pt-8`}
            >
              <h2 id="home-lots" className={`${HEADING} mb-3`}>
                {anyLive ? "Open for bids" : "Opening soon"}
              </h2>
              {waiting ? (
                <Skeleton className="h-72 w-full rounded-md" />
              ) : (
                <HomeLotGrid
                  lots={lots}
                  watchedIds={watch.watchedIds}
                  loadingIds={watch.loadingIds}
                  onToggleWatch={(id) => {
                    void watch.toggleWatch(id);
                  }}
                  showCloses={false}
                  now={now}
                  className="max-md:[&>*:nth-child(n+3)]:hidden md:grid-cols-4"
                />
              )}
              {anyLive ? (
                <Button
                  asChild
                  variant="outline"
                  className="mt-4 h-12 w-full md:w-auto md:px-10"
                >
                  <Link to="/?lots=all">See all {lotsText}</Link>
                </Button>
              ) : null}
            </section>
          ) : null}

          {open.length > 0 ? (
            <section
              aria-labelledby="home-sales"
              className={`${CONTAINER} pt-6 md:pt-8`}
            >
              <h2 id="home-sales" className={`${HEADING} mb-3`}>
                Sales
              </h2>
              <SaleList sales={open.slice(0, LISTED_SALES)} now={now} />
              <Link
                to="/auctions"
                className="inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline underline-offset-2"
              >
                {open.length === 1 && allLoaded
                  ? "See all sales"
                  : `See all ${salesTotal} sales`}
              </Link>
            </section>
          ) : loading ? null : (
            <div className={`${CONTAINER} pt-6`}>
              <Button asChild variant="outline" className="h-12">
                <Link to="/auctions">
                  {allLoaded ? "See past sales" : "See all sales"}
                </Link>
              </Button>
            </div>
          )}

          <div className={`${CONTAINER} pt-4`}>
            <SellerLine
              whatsappHref={waHref}
              className="border-t border-border pt-2"
            />
          </div>

          {settings ? (
            <BeforeYouBid
              className="mt-6"
              onTransportClick={() => {
                transport.setOpen(true);
              }}
              finance={settings.financeContact}
              depositEnabled={settings.deposit.enabled}
            />
          ) : null}

          <HowItWorksSheet
            open={howOpen}
            onOpenChange={setHowOpen}
            deposit={settings?.deposit}
          />
          <TransportQuoteSheet {...transport.sheetProps} />
        </>
      )}
      <PermissionPrompt {...watch.promptProps} />
    </div>
  );
}
