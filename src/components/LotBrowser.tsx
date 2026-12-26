// app/src/components/LotBrowser.tsx
import { useEffect, useState } from "react";
import { useQuery, useMutation, usePaginatedQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { SlidersHorizontal, ChevronDown, X } from "lucide-react";

import { useSession } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { PermissionPrompt } from "@/components/ds/PermissionPrompt";
import { HomeLotGrid } from "@/components/home/HomeLotGrid";
import { SellerLine } from "@/components/home/SellerLine";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranding } from "@/hooks/useBranding";
import { useCardWatch } from "@/hooks/useCardWatch";
import { isWatchVisible } from "@/lib/watchVisibility";
import { useNow } from "@/hooks/useNow";
import { formatCurrency } from "@/lib/currency";
import { whatsappLink } from "@/lib/homeSales";
import { FilterSidebar } from "@/components/FilterSidebar";
import { searchGridLot } from "@/lib/searchLots";
import { cn, signInHref } from "@/lib/utils";
import { LoadingPage, LoadingIndicator } from "@/components/LoadingIndicator";
import {
  PAGINATION_INITIAL_ITEMS,
  PAGINATION_LOAD_MORE_ITEMS,
} from "@/lib/constants";

/** Status filter values accepted by the lot browser. */
type StatusFilterValue = "active" | "closed" | "all";

/**
 * Props for the LotBrowser component.
 */
export interface LotBrowserProps {
  /** Overrides the default `<h1>` heading. */
  heading?: string;
}

const isValidStatus = (value: string | null): value is StatusFilterValue => {
  return value === "active" || value === "closed" || value === "all";
};

/**
 * Reusable lot browser (search results and, with `?lots=all`, every open lot): paginated lot grid with URL-driven filters, desktop
 * sidebar and mobile filter overlay, removable filter chips, watch hearts and
 * load-more pagination. Results use the home page's lot card; bidding happens
 * on the lot page. A small selling line follows the results.
 *
 * @param props - Component props.
 * @param props.heading - Optional heading override for the `<h1>`.
 * @returns The JSX element for the lot browser.
 */
export const LotBrowser = ({ heading }: LotBrowserProps) => {
  const { data: session, isPending } = useSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const { pathname, search } = useLocation();
  const branding = useBranding();
  // Ticks every 5 s so the seconds in the last 10 minutes stay current.
  const now = useNow(5000);

  const preferences = useQuery(
    api.userPreferences.getMyPreferences,
    session ? {} : "skip"
  );
  const updateMyPreferences = useMutation(
    api.userPreferences.updateMyPreferences
  );

  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [sidebar, setSidebar] = useState({
    open: false,
    preferencesApplied: false,
  });
  const isDesktopSidebarOpen = sidebar.open;

  // Apply saved preferences once, when they arrive (adjusted during render)
  if (preferences && !sidebar.preferencesApplied) {
    setSidebar({
      open: preferences.sidebarOpen ?? sidebar.open,
      preferencesApplied: true,
    });
  }

  // Extract filter params
  let searchQuery = searchParams.get("q") ?? undefined;
  let make = searchParams.get("make") ?? undefined;

  // Convert empty strings to undefined to avoid active filters
  searchQuery = searchQuery === "" ? undefined : searchQuery;
  make = make === "" ? undefined : make;
  const categoryParam = searchParams.get("category") ?? "";
  // An empty value is no filter.
  const categoryId = categoryParam === "" ? undefined : categoryParam;
  // The all-lots view (from Home) rather than a search.
  const allLots = searchParams.get("lots") === "all";
  const resultsHome = allLots ? "/?lots=all" : "/";
  // Only needed to name the category chip.
  const categories = useQuery(
    api.auctions.getCategories,
    categoryId ? {} : "skip"
  );

  const rawStatus = searchParams.get("status");
  // The URL wins. The all-lots and category views promise open lots, so saved
  // preferences apply only elsewhere.
  const savedStatus =
    allLots || categoryId ? undefined : preferences?.defaultStatusFilter;
  const statusFilter = isValidStatus(rawStatus)
    ? rawStatus
    : (savedStatus ?? "active");

  const parseFiniteInt = (key: string) => {
    const val = searchParams.get(key);
    if (val === null) return undefined;
    const parsed = parseInt(val, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const minYear = parseFiniteInt("minYear");
  const maxYear = parseFiniteInt("maxYear");
  const minPrice = parseFiniteInt("minPrice");
  const maxPrice = parseFiniteInt("maxPrice");
  const maxHours = parseFiniteInt("maxHours");

  const {
    results: auctions,
    status: auctionsStatus,
    loadMore,
  } = usePaginatedQuery(
    api.auctions.getActiveLots,
    {
      search: searchQuery,
      make,
      categoryId,
      minYear,
      maxYear,
      minPrice,
      maxPrice,
      maxHours,
      statusFilter,
      view: "card",
    },
    { initialNumItems: PAGINATION_INITIAL_ITEMS }
  );

  // A cached result cannot track time, so lots that have closed since the
  // query ran are dropped from the Active view.
  // A sale that opens between two page loads can put a lot on both pages.
  const lots = [...new Map(auctions.map((row) => [row._id, row])).values()]
    .map(searchGridLot)
    .filter((lot) => statusFilter !== "active" || lot.effectiveEndTime > now);
  const watch = useCardWatch(
    signInHref(`${pathname}${search}`),
    lots.filter((lot) => isWatchVisible(lot, now)).map((lot) => lot._id)
  );

  // A page reads a bounded number of rows and can come back short or empty
  // with more to follow, so keep loading until the first screen is full.
  const needsMore =
    auctionsStatus === "CanLoadMore" && lots.length < PAGINATION_INITIAL_ITEMS;
  useEffect(() => {
    if (needsMore) loadMore(PAGINATION_LOAD_MORE_ITEMS);
  }, [needsMore, loadMore]);

  if (isPending) {
    return <LoadingPage message="Loading..." />;
  }

  /**
   * A single removable filter chip shown below the page heading.
   */
  interface FilterChip {
    /** Stable identifier used for the chip's data-testid */
    key: string;
    /** Human-readable label, e.g. "Make: John Deere" */
    label: string;
    /** Search param keys deleted when the chip is dismissed */
    paramKeys: string[];
  }

  /**
   * Format a human-readable "X–Y" range label, falling back to
   * "from"/"up to" phrasing when only one bound is set.
   *
   * @param label - The chip category label, e.g. "Year" or "Price"
   * @param format - Formatter applied to each bound value
   * @param min - Optional lower bound of the range
   * @param max - Optional upper bound of the range
   * @returns The formatted range label
   */
  const formatRangeLabel = (
    label: string,
    format: (value: number) => string,
    min?: number,
    max?: number
  ): string => {
    if (min !== undefined && max !== undefined) {
      return `${label}: ${format(min)}\u2013${format(max)}`;
    }
    if (min !== undefined) {
      return `${label}: from ${format(min)}`;
    }
    if (max !== undefined) {
      return `${label}: up to ${format(max)}`;
    }
    return label;
  };

  const activeFilterChips: FilterChip[] = [];
  if (categoryId !== undefined) {
    const name = categories?.find((c) => c._id === categoryId)?.name;
    activeFilterChips.push({
      key: "category",
      label: name ? `Category: ${name}` : "Category",
      paramKeys: ["category"],
    });
  }
  if (make !== undefined) {
    activeFilterChips.push({
      key: "make",
      label: `Make: ${make}`,
      paramKeys: ["make"],
    });
  }
  if (minYear !== undefined || maxYear !== undefined) {
    activeFilterChips.push({
      key: "year",
      label: formatRangeLabel(
        "Year",
        (value) => String(value),
        minYear,
        maxYear
      ),
      paramKeys: ["minYear", "maxYear"],
    });
  }
  if (minPrice !== undefined || maxPrice !== undefined) {
    activeFilterChips.push({
      key: "price",
      label: formatRangeLabel("Price", formatCurrency, minPrice, maxPrice),
      paramKeys: ["minPrice", "maxPrice"],
    });
  }
  if (maxHours !== undefined) {
    activeFilterChips.push({
      key: "hours",
      label: `Max Hours: ${maxHours.toLocaleString("en-ZA")}`,
      paramKeys: ["maxHours"],
    });
  }
  if (isValidStatus(rawStatus) && rawStatus !== "active") {
    activeFilterChips.push({
      key: "status",
      label: `Status: ${rawStatus === "closed" ? "Closed" : "All"}`,
      paramKeys: ["status"],
    });
  }

  const removeFilter = (paramKeys: string[]) => {
    const newParams = new URLSearchParams(searchParams.toString());
    paramKeys.forEach((key) => {
      newParams.delete(key);
    });
    setSearchParams(newParams);
  };

  // More pages may still hold open lots, so an empty page is not yet "none".
  const isEmpty =
    lots.length === 0 &&
    auctionsStatus !== "CanLoadMore" &&
    auctionsStatus !== "LoadingMore";

  // Fewer columns while the desktop sidebar takes width.
  const gridClassName = isDesktopSidebarOpen
    ? "lg:grid-cols-2 xl:grid-cols-3"
    : undefined;

  const filterChips =
    activeFilterChips.length > 0 ? (
      <div className="flex flex-wrap gap-2" data-testid="active-filter-chips">
        {activeFilterChips.map((chip) => (
          <Button
            key={chip.key}
            variant="outline"
            size="sm"
            onClick={() => {
              removeFilter(chip.paramKeys);
            }}
            className="h-7 rounded-md px-2 text-xs font-medium text-muted-foreground hover:text-foreground gap-1"
            aria-label={`Remove filter: ${chip.label}`}
            data-testid={`filter-chip-${chip.key}`}
          >
            {chip.label}
            <X className="h-3 w-3" aria-hidden="true" />
          </Button>
        ))}
      </div>
    ) : null;

  const defaultHeading = searchQuery
    ? `Results for "${searchQuery}"`
    : statusFilter === "active"
      ? allLots
        ? "All open lots"
        : "Active lots"
      : statusFilter === "closed"
        ? "Closed lots"
        : "All lots";

  return (
    <div className="flex flex-col lg:flex-row gap-4 lg:gap-8 pb-12">
      {/* Desktop Sidebar — animated slide in/out */}
      <aside
        data-testid="desktop-sidebar"
        className={cn(
          "hidden lg:block shrink-0 sticky top-24 h-[calc(100vh-8rem)] transition-[width,max-width,opacity] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] overflow-hidden",
          isDesktopSidebarOpen ? "w-80 opacity-100" : "w-0 opacity-0"
        )}
      >
        <div className="h-full w-80">
          <FilterSidebar />
        </div>
      </aside>

      {/* Mobile Filter Overlay */}
      {isMobileFilterOpen && (
        <div
          data-testid="mobile-filter-overlay"
          className="fixed inset-0 z-[100] lg:hidden animate-in fade-in duration-300"
        >
          {/* Clickable Backdrop */}
          <button
            className="absolute inset-0 bg-background/80 backdrop-blur-sm z-10 w-full h-full cursor-default"
            onClick={() => {
              setIsMobileFilterOpen(false);
            }}
            aria-label="Close filters"
          />
          {/* Sidebar Container */}
          <div className="absolute inset-y-0 left-0 w-[280px] sm:w-80 z-20">
            <FilterSidebar
              onClose={() => {
                setIsMobileFilterOpen(false);
              }}
            />
          </div>
        </div>
      )}

      <div className="flex-1 space-y-6 md:space-y-8">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h1
              tabIndex={-1}
              className="text-3xl font-bold tracking-tight text-primary outline-none"
            >
              {heading ?? defaultHeading}
            </h1>
            <div className="flex flex-wrap gap-2 mt-2">
              {searchQuery && (
                <Button
                  variant="link"
                  className="p-0 h-auto text-muted-foreground hover:text-primary font-medium text-xs"
                  asChild
                >
                  <Link to="/">Clear search results</Link>
                </Button>
              )}
              {filterChips}
            </div>
          </div>
          <div className="flex items-center gap-2 w-full md:w-auto">
            {/* Sidebar Toggle (Desktop Only) */}
            <Button
              variant={isDesktopSidebarOpen ? "default" : "outline"}
              onClick={() => {
                const next = !isDesktopSidebarOpen;
                setSidebar((current) => ({ ...current, open: next }));
                if (session) void updateMyPreferences({ sidebarOpen: next });
              }}
              className="hidden lg:flex h-10 px-4 rounded-md border gap-2 font-medium text-xs"
            >
              <SlidersHorizontal className="h-4 w-4" />
              {isDesktopSidebarOpen ? "Hide Filters" : "Show Filters"}
            </Button>

            <Button
              variant="outline"
              onClick={() => {
                setIsMobileFilterOpen(true);
              }}
              className="lg:hidden h-10 w-10 p-0 rounded-md border flex items-center justify-center font-medium"
              aria-label="Filters"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {auctionsStatus === "LoadingFirstPage" ? (
          <div
            data-testid="lot-skeletons"
            className={cn(
              "grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-5 md:gap-y-8",
              gridClassName
            )}
          >
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-64 w-full rounded-md" />
            ))}
          </div>
        ) : isEmpty ? (
          <div className="text-center py-24 bg-card rounded-lg border border-dashed">
            <div className="text-5xl mb-4" aria-hidden="true">
              🚜
            </div>
            <p className="text-muted-foreground font-medium mb-6 px-4">
              {searchQuery
                ? `No lots found matching "${searchQuery}".`
                : "No lots match your current filters."}
            </p>
            {statusFilter === "active" && !searchQuery && (
              <p className="text-sm text-muted-foreground mb-6 px-4">
                A sale that has just opened can take a minute to show.
              </p>
            )}
            <Button
              asChild
              variant="outline"
              className="rounded-md font-medium px-8 border"
            >
              <Link to={resultsHome}>Clear All Filters</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-8">
            <HomeLotGrid
              lots={lots}
              watchedIds={watch.watchedIds}
              loadingIds={watch.loadingIds}
              onToggleWatch={(lotId) => {
                void watch.toggleWatch(lotId);
              }}
              showCloses
              now={now}
              className={gridClassName}
            />
            {auctionsStatus === "CanLoadMore" && !needsMore && (
              <div className="flex justify-center pt-4">
                <Button
                  onClick={() => {
                    loadMore(PAGINATION_LOAD_MORE_ITEMS);
                  }}
                  variant="outline"
                  className="rounded-md font-medium px-12 border gap-2 h-12 text-xs"
                >
                  Load More Lots
                  <ChevronDown className="h-4 w-4" />
                </Button>
              </div>
            )}

            {(auctionsStatus === "LoadingMore" || needsMore) && (
              <div className="flex justify-center py-8">
                <LoadingIndicator />
              </div>
            )}
          </div>
        )}
        {auctionsStatus === "LoadingFirstPage" ? null : (
          <SellerLine
            whatsappHref={whatsappLink(branding?.businessInfo?.whatsapp)}
          />
        )}
      </div>
      <PermissionPrompt {...watch.promptProps} />
    </div>
  );
};
