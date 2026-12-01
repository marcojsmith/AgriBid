import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { Search, Truck } from "lucide-react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { BottomSheet } from "@/components/ds/BottomSheet";
import { Banner } from "@/components/ds/Banner";
import { CountTabs } from "@/components/ds/CountTabs";
import { showToast } from "@/components/ds/showToast";
import { ListingRow } from "@/components/my-listings/ListingRow";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranding } from "@/hooks/useBranding";
import { countPanelId, countTabId } from "@/lib/countTabs";
import { useNow } from "@/hooks/useNow";
import {
  DEALER_TOOLS_FROM,
  LISTING_FILTERS,
  LISTING_SORTS,
  PAGE_SIZE,
  defaultFilter,
  filterCount,
  filterLabel,
  groupHeading,
  groupRows,
  parseFilter,
  parseSort,
  sortLabel,
  type ListingFilter,
  type ListingRow as Row,
  type ListingSort,
} from "@/lib/myListings";
import { getErrorMessage } from "@/lib/utils";

const ID_PREFIX = "my-listings";

/** Router state the Sell wizard sends after "Send for approval". */
interface SentState {
  sentForApproval?: boolean;
  /** The lot just sent, shown first. */
  lotId?: Id<"lots">;
}

/**
 * Loading placeholder: three row shapes.
 *
 * @returns The skeleton
 */
function RowsSkeleton() {
  return (
    <div role="status" aria-label="Loading your lots" className="mt-2">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex gap-3 border-b border-border py-4">
          <Skeleton className="aspect-[4/3] w-24 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-10 w-32" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The seller's lots (`/dashboard/listings`, mylistings-r1). Four filters (All,
 * To do, In progress, Closed) with counts; opens on To do when something needs
 * the seller. Lots group under what the seller must do or know. Past 12 lots
 * search and sort appear and the list goes flat. The filter, search and sort
 * live in the URL. Handles the Sell wizard's "Sent for approval" handoff and
 * the Withdraw sheet.
 *
 * @returns The page
 */
export default function MyListings() {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const branding = useBranding();
  const now = useNow(30_000);

  const sent = location.state as SentState | null;
  const sentForApproval = sent?.sentForApproval === true;

  const counts = useQuery(api.myListings.getMyListingCounts);
  const sellSettings = useQuery(
    api.sell.getSellSettings,
    sentForApproval ? {} : "skip"
  );
  const withdrawLot = useMutation(api.lots.mutations.lifecycle.withdrawLot);

  const explicitFilter = parseFilter(params.get("filter"));
  const sort = parseSort(params.get("sort"));
  const q = params.get("q") ?? "";
  const [searchText, setSearchText] = useState(q);
  // "Show more" grows the limit; a new filter, sort or search starts over.
  const [paging, setPaging] = useState({ key: "", limit: PAGE_SIZE });
  const [withdrawing, setWithdrawing] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [withdrawnId, setWithdrawnId] = useState<string | null>(null);

  const dealer = counts !== undefined && counts.all > DEALER_TOOLS_FROM;
  // Just sent: All, so the new lot shows with the rest (mockup "sent").
  const filter: ListingFilter | null =
    explicitFilter ??
    (sentForApproval
      ? "all"
      : counts === undefined
        ? null
        : defaultFilter(counts));
  const search = dealer ? q.trim() : "";

  const listKey = `${filter ?? ""}|${sort}|${search}`;
  const limit = paging.key === listKey ? paging.limit : PAGE_SIZE;

  const list = useQuery(
    api.myListings.listMyLots,
    filter === null
      ? "skip"
      : {
          filter,
          limit,
          ...(dealer ? { sort } : {}),
          ...(search !== "" ? { search } : {}),
        }
  );

  // Debounce typing into ?q=.
  useEffect(() => {
    if (searchText === q) return;
    const timer = setTimeout(() => {
      setParams(
        (current) => {
          const copy = new URLSearchParams(current);
          if (searchText.trim() === "") copy.delete("q");
          else copy.set("q", searchText);
          return copy;
        },
        { replace: true }
      );
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [searchText, q, setParams]);

  const setParam = (key: string, value: string | null) => {
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        if (value === null) copy.delete(key);
        else copy.set(key, value);
        return copy;
      },
      { replace: true, state: location.state as unknown }
    );
  };

  const listed = list?.rows ?? [];
  const sentLotId = sentForApproval ? sent.lotId : undefined;
  // The lot just sent is read on its own, so it shows even when it isn't
  // among the rows loaded (a dealer's new lot can sit past the first page).
  const sentLot = useQuery(
    api.myListings.getMyLot,
    sentLotId === undefined ? "skip" : { lotId: sentLotId }
  );
  const sentRow =
    sentLot ?? listed.find((row) => row.lotId === sentLotId) ?? null;
  const rows = sentRow
    ? [sentRow, ...listed.filter((row) => row.lotId !== sentRow.lotId)]
    : listed;

  const flat = dealer || search !== "" || sentForApproval;

  const confirmWithdraw = async () => {
    if (!withdrawing || busy) return;
    setBusy(true);
    try {
      await withdrawLot({ lotId: withdrawing.lotId });
      setWithdrawnId(withdrawing.lotId);
      setWithdrawing(null);
      // Back to Drafts, with the success banner (mockup "withdrawn"); any
      // "just sent" state is dropped.
      setParams(
        (current) => {
          const copy = new URLSearchParams(current);
          copy.set("filter", "todo");
          copy.delete("q");
          return copy;
        },
        { replace: true, state: null }
      );
    } catch (error) {
      showToast(getErrorMessage(error, "Couldn't withdraw the lot."), "error");
    } finally {
      setBusy(false);
    }
  };

  const title = (
    <h1 className="font-display text-title-lg leading-tight font-semibold">
      My listings
    </h1>
  );

  // First visit: nothing listed yet.
  if (counts?.all === 0 && !sentForApproval) {
    return (
      <div className="mx-auto max-w-page">
        {title}
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <Truck aria-hidden="true" className="size-7 text-primary" />
          <p className="font-display text-xl font-semibold">No lots yet</p>
          <Button asChild>
            <Link to="/sell?new=1">Sell equipment</Link>
          </Button>
        </div>
      </div>
    );
  }

  const shown = rows.length;
  const total =
    counts === undefined || filter === null
      ? null
      : filterCount(counts, filter);

  return (
    <div className="mx-auto max-w-page">
      <div className="flex items-center justify-between gap-3">
        {title}
        {sentForApproval ? null : (
          <Button asChild>
            <Link to="/sell?new=1">Sell equipment</Link>
          </Button>
        )}
      </div>

      {sentForApproval ? (
        <div className="mt-4 space-y-2">
          <Banner kind="ok">Sent for approval</Banner>
          <p className="text-body">
            {sellSettings
              ? `We check it within ${String(sellSettings.approvalBusinessDays)} business days and tell you here. Then we add it to the next sale.`
              : "We check it and tell you here. Then we add it to the next sale."}
          </p>
        </div>
      ) : withdrawnId !== null ? (
        <Banner kind="ok" className="mt-4">
          Withdrawn. Saved as a draft.
        </Banner>
      ) : null}

      {counts === undefined || filter === null ? (
        <RowsSkeleton />
      ) : (
        <>
          <CountTabs
            tabs={LISTING_FILTERS.map((f) => ({
              value: f,
              label: filterLabel(f),
              count: filterCount(counts, f),
            }))}
            value={filter}
            onChange={(next) => {
              setParam("filter", next);
            }}
            label="My listings"
            idPrefix={ID_PREFIX}
            countNoun="lots"
            filled
            inlineFromLg
            className="mt-4 auto-cols-auto"
          />

          {dealer ? (
            <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <label className="relative block lg:w-96">
                <span className="sr-only">Search your lots or lot number</span>
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  type="search"
                  value={searchText}
                  onChange={(event) => {
                    setSearchText(event.target.value);
                  }}
                  placeholder="Search your lots or lot number"
                  className="h-12 w-full rounded-md border border-border bg-card pr-3 pl-10 text-body outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              </label>
              <label className="flex items-center justify-end gap-3 text-body text-muted-foreground">
                Sort by
                <select
                  value={sort}
                  onChange={(event) => {
                    const next = event.target.value as ListingSort;
                    setParam("sort", next === "attention" ? null : next);
                  }}
                  className="h-12 rounded-md border border-border bg-card px-3 font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {LISTING_SORTS.map((s) => (
                    <option key={s} value={s}>
                      {sortLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          <section
            role="tabpanel"
            id={countPanelId(ID_PREFIX, filter)}
            aria-labelledby={countTabId(ID_PREFIX, filter)}
            className="mt-2"
          >
            {list === undefined ? (
              <RowsSkeleton />
            ) : rows.length === 0 ? (
              <p className="py-10 text-center text-body text-muted-foreground">
                {search !== ""
                  ? "No lots match your search."
                  : `Nothing in ${filterLabel(filter)}.`}
              </p>
            ) : flat ? (
              <>
                <div
                  aria-hidden="true"
                  className="hidden border-b border-border pt-2 pb-2 text-sm font-semibold lg:grid lg:grid-cols-[96px_minmax(0,5fr)_minmax(0,4fr)_minmax(0,2fr)] lg:gap-x-4"
                >
                  <span className="col-span-2">Lot</span>
                  <span>Sale activity</span>
                  <span>Action</span>
                </div>
                {rows.map((row) => (
                  <ListingRow
                    key={row.lotId}
                    row={row}
                    now={now}
                    flat
                    minPhotos={list.minPhotos}
                    whatsapp={branding?.businessInfo?.whatsapp}
                    emphasis={sentForApproval && row.status === "draft"}
                    onWithdraw={setWithdrawing}
                  />
                ))}
              </>
            ) : (
              groupRows(rows).map(({ group, rows: groupRowsList }) => (
                <section key={group} aria-labelledby={`group-${group}`}>
                  <h2
                    id={`group-${group}`}
                    className="mt-5 border-b border-border pb-2 font-display text-xl leading-tight font-semibold"
                  >
                    {groupHeading(group)}
                  </h2>
                  {groupRowsList.map((row) => (
                    <ListingRow
                      key={row.lotId}
                      row={row}
                      now={now}
                      flat={false}
                      minPhotos={list.minPhotos}
                      whatsapp={branding?.businessInfo?.whatsapp}
                      emphasis={row.lotId === withdrawnId}
                      onWithdraw={setWithdrawing}
                    />
                  ))}
                </section>
              ))
            )}
          </section>

          {list && (list.hasMore || (dealer && shown > 0)) ? (
            <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
              <p className="num text-body text-muted-foreground">
                {search !== "" || total === null
                  ? `Showing ${String(shown)} lots`
                  : `Showing ${String(shown)} of ${total} lots`}
              </p>
              {list.limitReached ? (
                <p className="text-body text-muted-foreground">
                  Search or pick a filter to find the rest.
                </p>
              ) : list.hasMore ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setPaging({ key: listKey, limit: limit + PAGE_SIZE });
                  }}
                >
                  Show more
                </Button>
              ) : null}
            </div>
          ) : null}

          {sentForApproval ? (
            <Button asChild variant="outline" className="mt-6 w-full">
              <Link to="/sell?new=1">Sell another machine</Link>
            </Button>
          ) : null}
        </>
      )}

      <BottomSheet
        open={withdrawing !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setWithdrawing(null);
        }}
        title="Withdraw from review?"
        actions={
          <>
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                setWithdrawing(null);
              }}
            >
              Keep in review
            </Button>
            <Button
              className="flex-1"
              disabled={busy}
              onClick={() => {
                void confirmWithdraw();
              }}
            >
              {busy ? "Withdrawing…" : "Withdraw lot"}
            </Button>
          </>
        }
      >
        <p className="text-body">
          {withdrawing?.title} moves back to Draft. Your photos and details are
          saved.
        </p>
      </BottomSheet>
    </div>
  );
}
