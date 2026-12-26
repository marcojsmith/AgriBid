import { LotCard, type LotCardState } from "@/components/ds/LotCard";
import type { ReserveState } from "@/components/ds/ReservePill";
import { lotTitle } from "@/lib/lotTitle";
import { formatRemaining } from "@/lib/countdown";
import { formatSastDate } from "@/lib/dates";
import type { CardPhoto } from "@/lib/cardPhoto";
import { cn } from "@/lib/utils";
import { isWatchVisible } from "@/lib/watchVisibility";

/** One lot of the grid: a `getHomeLots` row, or a search result mapped to one. */
export interface HomeGridLot {
  _id: string;
  title: string;
  make: string;
  model: string;
  year: number;
  operatingHours: number;
  location: string;
  lotNumber?: number;
  startingPrice: number;
  currentPrice: number;
  /** Computed by the server: `applies` until the first bid. */
  reserveState: "none" | "applies" | "met" | "not_met";
  watchers: number;
  bids: number;
  effectiveEndTime: number;
  /** When bidding opens, if known. Before it the card says when it opens. */
  opensAt?: number;
  leadImageUrl?: string;
  leadImageCard?: CardPhoto;
  /**
   * `assigned` (or missing) is open for bidding. `sold`, `unsold` and
   * `under_consideration` are final outcomes, shown with the closed card.
   */
  status?: "assigned" | "sold" | "unsold" | "under_consideration";
}

interface HomeLotGridProps {
  lots: readonly HomeGridLot[];
  watchedIds: ReadonlySet<string>;
  loadingIds?: ReadonlySet<string>;
  onToggleWatch: (lotId: string) => void;
  /** Show "Closes in …" on each card (search results). */
  showCloses: boolean;
  now: number;
  /**
   * `grid` (default): two columns on phones, three from md. `strip`: one
   * swipeable row on phones with the next card peeking, four columns from lg
   * ("More in this sale" on the lot page).
   */
  layout?: "grid" | "strip";
  className?: string;
}

/**
 * Maps the server's reserve state to the pill state.
 *
 * @param state - The reserve state from `getHomeLots`
 * @returns The pill state
 */
function reserveOf(state: HomeGridLot["reserveState"]): ReserveState {
  return state === "not_met" ? "not-met" : state;
}

/**
 * Whether a lot closed without a single bid: it shows its pill with no
 * figure, because its price is only the opening price.
 *
 * @param lot - The lot
 * @param state - Its card state
 * @returns True for an unsold or closed lot with no bids
 */
function noBidsClosed(lot: HomeGridLot, state: LotCardState): boolean {
  return (state === "not-sold" || state === "closed") && lot.bids === 0;
}

/**
 * The card state of a lot: its outcome when final, closed once its time has
 * passed, else open or current bid.
 *
 * @param lot - The lot
 * @param now - Current time (ms)
 * @returns The `LotCard` state
 */
function stateOf(lot: HomeGridLot, now: number): LotCardState {
  if (lot.status === "sold") return "sold";
  if (lot.status === "unsold") return "not-sold";
  if (lot.status === "under_consideration") return "under-consideration";
  if (lot.effectiveEndTime <= now) return "closed";
  return lot.bids > 0 ? "current-bid" : "open";
}

/**
 * The Home lot grid: two columns on phones, three from md, built from the
 * shared `LotCard` (lot chip, reserve pill, watching heart). A lot with bids
 * shows "Current bid" and its bid count, otherwise "Opening bid" and its
 * watchers. Prices align across a row.
 *
 * @param props - Component props
 * @param props.lots - The lots to show
 * @param props.watchedIds - Ids of the lots the viewer watches
 * @param props.loadingIds - Ids whose watch state is loading
 * @param props.onToggleWatch - Toggles a lot's heart
 * @param props.showCloses - Show "Closes in …" on each card
 * @param props.now - Current time (ms)
 * @param props.layout - grid or strip
 * @param props.className - Extra classes merged onto the list
 * @returns The grid
 */
export function HomeLotGrid({
  lots,
  watchedIds,
  loadingIds,
  onToggleWatch,
  showCloses,
  now,
  layout = "grid",
  className,
}: HomeLotGridProps) {
  return (
    <ul
      data-slot="home-lot-grid"
      className={cn(
        layout === "strip"
          ? "-mx-4 flex snap-x gap-3 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:grid lg:grid-cols-4 lg:gap-x-5 lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden"
          : "grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-5 md:gap-y-8",
        className
      )}
    >
      {lots.map((lot) => {
        const state = stateOf(lot, now);
        const isOpen = isWatchVisible(lot, now);
        const remaining = lot.effectiveEndTime - now;
        const hasOpened = lot.opensAt === undefined || lot.opensAt <= now;
        const noFigure = noBidsClosed(lot, state);
        return (
          <li
            key={lot._id}
            className={cn(
              "flex",
              layout === "strip" && "w-[46%] shrink-0 snap-start lg:w-auto"
            )}
          >
            <LotCard
              className="w-full"
              imageSizes={
                layout === "strip"
                  ? "(min-width: 1200px) 280px, (min-width: 1024px) 25vw, 46vw"
                  : undefined
              }
              lot={{
                number: lot.lotNumber ?? "–",
                title: lotTitle(lot),
                href: `/auction/${lot._id}`,
                photoSrc: lot.leadImageUrl,
                photoCard: lot.leadImageCard,
                year: lot.year,
                hours: lot.operatingHours,
                town: lot.location,
              }}
              state={state}
              price={
                noFigure
                  ? undefined
                  : state === "open"
                    ? lot.startingPrice
                    : lot.currentPrice
              }
              count={
                noFigure
                  ? undefined
                  : state === "open"
                    ? lot.watchers
                    : lot.bids
              }
              reserve={isOpen ? reserveOf(lot.reserveState) : undefined}
              opensOn={
                isOpen && !hasOpened && lot.opensAt !== undefined
                  ? formatSastDate(lot.opensAt)
                  : undefined
              }
              closesIn={
                showCloses && isOpen && hasOpened
                  ? formatRemaining(remaining)
                  : undefined
              }
              watching={watchedIds.has(lot._id)}
              watchBusy={loadingIds?.has(lot._id)}
              onToggleWatch={() => {
                onToggleWatch(lot._id);
              }}
            />
          </li>
        );
      })}
    </ul>
  );
}
