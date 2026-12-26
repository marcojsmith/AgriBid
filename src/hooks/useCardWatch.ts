import { useConvexAuth } from "convex/react";

import { useWatchAlerts } from "@/hooks/useWatchAlerts";
import { useDisplayedWatches } from "@/hooks/useDisplayedWatches";
import { useWatchIntent } from "@/hooks/useWatchIntent";

/**
 * Watch state and heart actions for a displayed lot grid.
 * @param signInHref - Destination for a signed-out viewer
 * @param lotIds - Displayed lot ids
 * @returns Watched ids, pending ids, toggle and alert prompt props
 */
export function useCardWatch(signInHref: string, lotIds: readonly string[]) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const alerts = useWatchAlerts();
  const displayed = useDisplayedWatches(lotIds, isAuthenticated && !isLoading);
  const intent = useWatchIntent(
    signInHref,
    displayed.loadingIds,
    alerts.afterWatch,
    lotIds
  );
  return {
    watchedIds: displayed.watchedIds,
    loadingIds: new Set(intent.pendingId ? [intent.pendingId] : []),
    toggleWatch: intent.toggle,
    promptProps: alerts.promptProps,
  };
}
