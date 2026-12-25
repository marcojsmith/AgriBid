import { useState } from "react";
import { useQueries } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { useWatchIdentity } from "@/contexts/watchIdentityContext";

// Browse appends twelve cards at a time; a full group stays subscribed.
const BATCH_SIZE = 12;

/**
 * Builds query groups from the stable serialized display order.
 * @param idsKey - JSON-encoded unique lot IDs
 * @param identity - The signed-in user, if resolved
 * @returns The query requests and their corresponding lot IDs
 */
function makeRequests(idsKey: string, identity: string | undefined) {
  const stableIds = JSON.parse(idsKey) as string[];
  const requests: Record<
    string,
    {
      query: typeof api.watchlist.getWatchedLotIdsForLots;
      args: { lotIds: Id<"lots">[]; viewerId: string };
    }
  > = {};
  const batches: string[][] = [];
  if (identity) {
    for (let i = 0; i < stableIds.length; i += BATCH_SIZE) {
      const batch = stableIds.slice(i, i + BATCH_SIZE).sort();
      batches.push(batch);
      requests[String(i / BATCH_SIZE)] = {
        query: api.watchlist.getWatchedLotIdsForLots,
        args: { lotIds: batch as Id<"lots">[], viewerId: identity },
      };
    }
  }
  return { requests, batches };
}

/**
 * Canonicalizes displayed IDs without changing their page order.
 * @param displayed - Displayed lot IDs
 * @returns JSON-encoded unique IDs
 */
function displayKey(displayed: readonly string[]) {
  return JSON.stringify([...new Set(displayed)]);
}

/**
 * Subscribe to watch state for displayed cards in bounded, stable pages.
 * Previous answers survive a page extension only for the same signed-in user.
 *
 * @param displayed - Lot IDs in display order
 * @param authenticated - Whether Convex has authenticated the viewer
 * @returns Watched IDs and IDs whose current batch is still loading
 */
export function useDisplayedWatches(
  displayed: readonly string[],
  authenticated: boolean
) {
  const watchIdentity = useWatchIdentity();
  const identity = authenticated ? watchIdentity : undefined;
  const [cache, setCache] = useState<{
    identity: string | undefined;
    values: Map<string, boolean>;
  }>({
    identity: undefined,
    values: new Map(),
  });
  const idsKey = displayKey(displayed);
  const ids = JSON.parse(idsKey) as string[];
  const [subscription, setSubscription] = useState(() => ({
    idsKey,
    identity,
    ...makeRequests(idsKey, identity),
  }));
  let current = subscription;
  if (subscription.idsKey !== idsKey || subscription.identity !== identity) {
    current = { idsKey, identity, ...makeRequests(idsKey, identity) };
    setSubscription(current);
  }
  const { requests, batches } = current;
  const answers: Record<string, unknown> = useQueries(requests);
  const values =
    cache.identity === identity
      ? new Map(cache.values)
      : new Map<string, boolean>();
  const watchedIds = new Set<string>();
  const loadingIds = new Set<string>();
  if (authenticated && !identity) {
    for (const id of ids) loadingIds.add(id);
  }
  for (const [index, batch] of batches.entries()) {
    const answer = answers[String(index)];
    if (answer instanceof Error) throw answer;
    if (Array.isArray(answer)) {
      const watched = new Set<unknown>(answer);
      for (const id of batch) values.set(id, watched.has(id));
    } else {
      for (const id of batch) loadingIds.add(id);
    }
    for (const id of batch) {
      if (values.get(id)) watchedIds.add(id);
    }
  }
  const visible = new Set(ids);
  for (const id of values.keys()) {
    if (!visible.has(id)) values.delete(id);
  }
  if (
    cache.identity !== identity ||
    values.size !== cache.values.size ||
    [...values].some(([id, value]) => cache.values.get(id) !== value)
  ) {
    setCache({ identity, values });
  }
  return { watchedIds, loadingIds };
}
