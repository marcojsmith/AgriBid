/**
 * Pure rules of the demo tool (`convex/demo.ts`): where each demo sale sits on
 * the timeline, and which live lots get what demo activity. Nothing here
 * touches the database, the network or the clock.
 */
import { MS_PER_DAY } from "../constants";
import type { Doc } from "../_generated/dataModel";
import { DEMO_BIDDER_IDS } from "./demoData";
import { incrementAt, type IncrementTable } from "./increment";

/** The roles a sale can play in the demo timeline. */
export type SaleRole = "live" | "upcoming" | "closed";

/** A sale's target window, relative to "now". */
export interface SaleWindow {
  startTime: number;
  endTime: number;
  status: "published" | "closed";
}

/** How far apart the re-timed closed sales are (days). */
const CLOSED_SPACING_DAYS = 28;

/** Days until the live sale closes: after the 7-day weekly reset. */
const LIVE_CLOSES_IN_DAYS = 8;

/** Days until the upcoming sale closes: after the 7-day weekly reset. */
const UPCOMING_CLOSES_IN_DAYS = 9;

/**
 * Where each sale sits on the demo timeline, relative to `now`:
 * live opened 2 days ago and closes in 8; upcoming opens in 1 day and closes
 * in 9; closed sale N (1 = newest) ended 3 + 28 x (N - 1) days ago after a
 * 4-day run. Open sales end AFTER the next weekly reset (7 days), so the
 * settle cron never settles (and detaches) their lots before the reset
 * re-times them.
 *
 * @param role - The sale's timeline role
 * @param closedOrder - 1 = newest closed sale (ignored for other roles)
 * @param now - Current time (ms)
 * @returns The target window
 */
export function saleWindow(
  role: SaleRole,
  closedOrder: number,
  now: number
): SaleWindow {
  if (role === "live") {
    return {
      startTime: now - 2 * MS_PER_DAY,
      endTime: now + LIVE_CLOSES_IN_DAYS * MS_PER_DAY,
      status: "published",
    };
  }
  if (role === "upcoming") {
    return {
      startTime: now + MS_PER_DAY,
      endTime: now + UPCOMING_CLOSES_IN_DAYS * MS_PER_DAY,
      status: "published",
    };
  }
  const end =
    now -
    3 * MS_PER_DAY -
    CLOSED_SPACING_DAYS * (Math.max(1, closedOrder) - 1) * MS_PER_DAY;
  return {
    startTime: end - 4 * MS_PER_DAY,
    endTime: end,
    status: "closed",
  };
}

/**
 * Shifts a timestamp by the amount a sale moved, so lot settle times keep
 * their position relative to the sale's close.
 *
 * @param value - The stored timestamp, if any
 * @param delta - Target end minus current end (ms)
 * @returns The shifted timestamp, or undefined when none was stored
 */
export function shiftTimestamp(
  value: number | undefined,
  delta: number
): number | undefined {
  return value === undefined ? undefined : value + delta;
}

/** A planned demo bid on a live lot. */
export interface DemoBid {
  bidderId: string;
  amount: number;
  /** Milliseconds before "now" the bid was placed. */
  agoMs: number;
}

/**
 * How many demo bids the featured (most engaged) live lot gets. Every other
 * decorated lot keeps the default plan of 2 to 4 bids.
 */
export const FEATURED_DEMO_BID_COUNT = 8;

/**
 * Plans an ascending bid history for a live demo lot: from rotating demo
 * bidders, each one increment above the last, spread over the last two days.
 * By default it is 2 to 4 bids (`2 + seed % 3`); pass `count` for a longer
 * history such as {@link FEATURED_DEMO_BID_COUNT}.
 *
 * Consecutive bids always come from different demo bidders. Bidders repeat
 * only once a plan is longer than the six demo bidders.
 *
 * @param startingPrice - The lot's opening price
 * @param minIncrement - The lot's increment
 * @param seed - Any stable number (e.g. the lot's position) to vary the plan
 * @param count - Optional number of bids (a positive whole number)
 * @param table - The increment table of the lot's sale, if it has one
 * @returns The bids, oldest first
 * @throws RangeError if `count` is given and is not a positive whole number
 */
export function planDemoBids(
  startingPrice: number,
  minIncrement: number,
  seed: number,
  count?: number,
  table?: IncrementTable
): DemoBid[] {
  const bidCount = count ?? 2 + (seed % 3);
  if (!Number.isInteger(bidCount) || bidCount < 1) {
    throw new RangeError(
      `Demo bid count must be a positive whole number, got ${String(bidCount)}`
    );
  }
  const bids: DemoBid[] = [];
  let amount = startingPrice;
  for (let i = 0; i < bidCount; i++) {
    amount += table
      ? incrementAt(amount, { minIncrement, startingPrice }, table)
      : minIncrement;
    bids.push({
      bidderId: DEMO_BIDDER_IDS[(seed + i) % DEMO_BIDDER_IDS.length],
      amount,
      agoMs: Math.round(((bidCount - i) * 2 * MS_PER_DAY) / (bidCount + 1)),
    });
  }
  return bids;
}

/**
 * Counts the photos on a lot.
 *
 * @param images - The lot's stored images
 * @returns The number of non-empty image ids
 */
export function countLotImages(images: Doc<"lots">["images"]): number {
  if (Array.isArray(images)) return images.length;
  return (
    [images.front, images.engine, images.cabin, images.rear].filter(Boolean)
      .length + (images.additional?.length ?? 0)
  );
}

/** The fewest photos a showcase lot needs. */
const SHOWCASE_MIN_PHOTOS = 4;

/** Words that make a lot a poor showcase (broken, parts or scrap). */
const POOR_SHOWCASE_WORDS =
  /non[\s-]*runner|not\s+running|spares?\b|for\s+parts|scrap|breaking|wreck|stripped/i;

/** The fields {@link pickShowcaseLots} looks at. */
export interface ShowcaseCandidate {
  title: string;
  description?: string;
  startingPrice: number;
  photoCount: number;
  /** A tractor (the best showcase): ranked ahead of other machines. */
  preferred?: boolean;
}

/**
 * Picks the lots that get demo bids and watchers (and so can become the
 * "most engaged" featured lot): tractors first, then the dearest machines, with at least four
 * photos whose title and description do not mention a non-runner, spares or
 * scrap. When fewer than `count` qualify, it returns only those.
 *
 * @param lots - Candidate lots, in sale order
 * @param count - How many to pick
 * @returns Indexes into `lots`, dearest first
 */
export function pickShowcaseLots(
  lots: readonly ShowcaseCandidate[],
  count: number
): number[] {
  return lots
    .map((lot, index) => ({ lot, index }))
    .filter(
      ({ lot }) =>
        lot.photoCount >= SHOWCASE_MIN_PHOTOS &&
        !POOR_SHOWCASE_WORDS.test(`${lot.title} ${lot.description ?? ""}`)
    )
    .sort(
      (a, b) =>
        Number(b.lot.preferred === true) - Number(a.lot.preferred === true) ||
        b.lot.startingPrice - a.lot.startingPrice
    )
    .slice(0, count)
    .map(({ index }) => index);
}
