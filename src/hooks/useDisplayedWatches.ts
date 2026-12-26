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
 * @param previous - Existing groups to retain when possible
 * @param nextId - Next unused group identifier
 * @returns The query requests and their corresponding lot IDs
 */
function makeRequests(
  idsKey: string,
  identity: string | undefined,
  previous: { key: string; ids: string[] }[] = [],
  nextId = 0
) {
  const stableIds = JSON.parse(idsKey) as string[];
  const requests: Record<
    string,
    {
      query: typeof api.watchlist.getWatchedLotIdsForLots;
      args: { lotIds: Id<"lots">[]; viewerId: string };
    }
  > = {};
  const visible = new Set(stableIds);
  const batches = identity
    ? previous
        .map((batch) => ({
          ...batch,
          ids: batch.ids.filter((id) => visible.has(id)),
        }))
        .filter((batch) => batch.ids.length > 0)
    : [];
  const assigned = new Set(batches.flatMap((batch) => batch.ids));
  const additions = stableIds.filter((id) => !assigned.has(id));
  if (identity) {
    for (let i = 0; i < additions.length; i += BATCH_SIZE) {
      const ids = additions.slice(i, i + BATCH_SIZE).sort();
      batches.push({ key: `group-${String(nextId++)}`, ids });
    }
    // Compact only when fragmentation exceeds twice the ideal group count.
    // Merge the smallest groups so most subscriptions stay untouched.
    while (batches.length > 2 * Math.ceil(stableIds.length / BATCH_SIZE)) {
      const ordered = [...batches].sort((a, b) => a.ids.length - b.ids.length);
      const first = ordered[0];
      const second = ordered[1];
      if (
        !first ||
        !second ||
        first.ids.length + second.ids.length > BATCH_SIZE
      )
        break;
      first.ids = [...first.ids, ...second.ids].sort();
      batches.splice(batches.indexOf(second), 1);
    }
    for (const batch of batches) {
      requests[batch.key] = {
        query: api.watchlist.getWatchedLotIdsForLots,
        args: { lotIds: batch.ids as Id<"lots">[], viewerId: identity },
      };
    }
  }
  return { requests, batches, nextId };
}

/**
 * Canonicalizes displayed IDs without changing their page order.
 * @param displayed - Displayed lot IDs
 * @returns JSON-encoded unique IDs
 */
function displayKey(displayed: readonly string[]) {
  return JSON.stringify([...new Set(displayed)].sort());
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
    current = {
      idsKey,
      identity,
      ...makeRequests(
        idsKey,
        identity,
        subscription.identity === identity ? subscription.batches : [],
        subscription.nextId
      ),
    };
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
  for (const batch of batches) {
    const answer = answers[batch.key];
    if (answer instanceof Error) throw answer;
    if (Array.isArray(answer)) {
      const watched = new Set<unknown>(answer);
      for (const id of batch.ids) values.set(id, watched.has(id));
    } else if (answer === null) {
      for (const id of batch.ids) {
        values.delete(id);
        loadingIds.add(id);
      }
    } else {
      for (const id of batch.ids) if (!values.has(id)) loadingIds.add(id);
    }
    for (const id of batch.ids) {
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
