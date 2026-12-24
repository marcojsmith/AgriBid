/**
 * The bid increment: the lot's own `minIncrement`, or the sale's optional
 * increment table when it has one (ADR 0042).
 *
 * @module increment
 */

import { ConvexError, v, type Infer } from "convex/values";

import {
  LARGE_INCREMENT_AMOUNT,
  MAX_BID_AMOUNT,
  PRICE_THRESHOLD_FOR_INCREMENT,
  SMALL_INCREMENT_AMOUNT,
} from "../constants";
import type { Doc } from "../_generated/dataModel";

/** Most bands one sale's increment table may have. */
export const MAX_INCREMENT_BANDS = 20;

/** A sale's increment table: price bands, lowest first. */
export const incrementTableValidator = v.array(
  v.object({
    /** The lowest current price (rand) this band applies to. */
    from: v.number(),
    /** The smallest step (rand) above a current price in this band. */
    increment: v.number(),
  })
);

/** A sale's increment table. */
export type IncrementTable = Infer<typeof incrementTableValidator>;

/** One price band of an increment table. */
export type IncrementBand = IncrementTable[number];

/**
 * The lot's own minimum increment, used when its sale has no table.
 *
 * @param lot - The lot (only increment and starting price are read)
 * @returns The minimum increment in rand
 */
export function getMinIncrement(
  lot: Pick<Doc<"lots">, "minIncrement" | "startingPrice">
): number {
  return (
    lot.minIncrement ||
    (lot.startingPrice < PRICE_THRESHOLD_FOR_INCREMENT
      ? SMALL_INCREMENT_AMOUNT
      : LARGE_INCREMENT_AMOUNT)
  );
}

/**
 * The smallest step above a current price. With a table the band holding the
 * price decides and the lot's own increment is ignored.
 *
 * @param price - The current price the next bid has to beat
 * @param lot - The lot
 * @param table - The increment table of the lot's sale, if it has one
 * @returns The increment in rand
 */
export function incrementAt(
  price: number,
  lot: Pick<Doc<"lots">, "minIncrement" | "startingPrice">,
  table?: IncrementTable
): number {
  if (!table) return getMinIncrement(lot);
  // A stored table starts at 0 and rises, so the last band reached applies.
  let step = table[0].increment;
  for (const band of table) {
    if (band.from <= price) step = band.increment;
  }
  return step;
}

/**
 * The `minIncrement` queries send to the client, so it can work out the next
 * bid. Without a table this is the stored value, unchanged.
 *
 * @param lot - The lot
 * @param table - The increment table of the lot's sale, if it has one
 * @returns The increment in rand
 */
export function shownMinIncrement(
  lot: Pick<Doc<"lots">, "minIncrement" | "startingPrice" | "currentPrice">,
  table?: IncrementTable
): number {
  return table ? incrementAt(lot.currentPrice, lot, table) : lot.minIncrement;
}

/**
 * Refuses a table that could not be applied to every price.
 *
 * @param table - The table an admin sent
 * @throws ConvexError saying what is wrong
 */
export function validateIncrementTable(table: IncrementTable): void {
  if (table.length === 0) {
    throw new ConvexError("An increment table needs at least one band.");
  }
  if (table.length > MAX_INCREMENT_BANDS) {
    throw new ConvexError(
      `An increment table can have at most ${String(MAX_INCREMENT_BANDS)} bands.`
    );
  }
  const isRand = (value: number, lowest: number) =>
    Number.isInteger(value) && value >= lowest && value <= MAX_BID_AMOUNT;
  table.forEach(({ from, increment }, index) => {
    if (!isRand(from, 0) || !isRand(increment, 1)) {
      throw new ConvexError(
        "Band prices and increments must be whole rand amounts, with increments above R0."
      );
    }
    if (index === 0 && from !== 0) {
      throw new ConvexError("The first band must start at R0.");
    }
    if (index > 0 && from <= table[index - 1].from) {
      throw new ConvexError(
        "Each band must start higher than the one before it."
      );
    }
    // A falling step leaves prices where a higher proxy maximum cannot reply
    // to a bid that a lower one can still beat (ADR 0042).
    if (index > 0 && increment < table[index - 1].increment) {
      throw new ConvexError(
        "A band's increment cannot be smaller than the one before it."
      );
    }
  });
}

/**
 * Whether two optional tables hold the same bands.
 *
 * @param a - One table
 * @param b - The other
 * @returns True when nothing would change
 */
export function sameIncrementTable(
  a: IncrementTable | undefined,
  b: IncrementTable | undefined
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.length === b.length &&
    a.every(
      (band, i) => band.from === b[i].from && band.increment === b[i].increment
    )
  );
}
