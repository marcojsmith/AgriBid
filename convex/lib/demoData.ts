/**
 * How demo data is told apart from real data: the synthetic demo bidders and
 * the `seedId` prefix stored on the demo catalogue. Nothing here touches the
 * database, the network or the clock.
 */

/**
 * The prefix on the `seedId` of the demo catalogue. The literal is historical
 * and must stay: rows on live deployments carry it.
 */
export const DEMO_CATALOGUE_SEED_PREFIX = "wbt:";

/**
 * Whether a lot belongs to the retired demo seed: it has a `seedId` that is not
 * part of the demo catalogue.
 *
 * @param lot - The lot
 * @param lot.seedId - Its seed key
 * @returns True for a retired demo lot
 */
export function isRetiredDemoLot(lot: { seedId?: string }): boolean {
  return (
    lot.seedId !== undefined &&
    !lot.seedId.startsWith(DEMO_CATALOGUE_SEED_PREFIX)
  );
}

/** Prefix of the synthetic demo bidders; bids and watches by them are seed data. */
export const DEMO_BIDDER_PREFIX = "mock-";

/** The synthetic demo bidders that win closed lots and bid on live ones. */
export const DEMO_BIDDER_IDS: readonly string[] = [
  "mock-buyer-1",
  "mock-buyer-2",
  "mock-buyer-3",
  "mock-buyer-4",
  "mock-buyer-5",
  "mock-buyer-6",
];

/**
 * Whether a bidder or watcher id belongs to the synthetic demo users (so a
 * reset may delete its rows without touching a real person's).
 *
 * @param userId - A bidder or watcher id
 * @returns True for demo ids
 */
export function isDemoBidder(userId: string): boolean {
  return userId.startsWith(DEMO_BIDDER_PREFIX);
}
