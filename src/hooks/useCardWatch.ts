import { useMemo } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { showToast } from "@/components/ds/showToast";
import { useWatchAlerts } from "@/hooks/useWatchAlerts";

/**
 * The watch heart of a lot grid (Home, the sale page and search results): the
 * watched ids, a toggle that sends a guest to sign in, the toasts and the
 * alerts prompt.
 *
 * @param signInHref - Where a signed-out viewer goes when they tap a heart
 * @returns The watched ids, the toggle and the props for `PermissionPrompt`
 */
export function useCardWatch(signInHref: string) {
  const navigate = useNavigate();
  const { isAuthenticated } = useConvexAuth();
  const watchAlerts = useWatchAlerts();
  const ids = useQuery(
    api.watchlist.getWatchedLotIds,
    isAuthenticated ? {} : "skip"
  );
  // Set lookup keeps the per-card watch check O(1).
  const watchedIds = useMemo(() => new Set<string>(ids ?? []), [ids]);
  const toggleWatchlist = useMutation(api.watchlist.toggleWatchlist);

  const toggleWatch = async (lotId: string) => {
    if (!isAuthenticated) {
      toast.info("Please sign in to watch a lot");
      void navigate(signInHref);
      return;
    }
    try {
      const watching = await toggleWatchlist({ lotId: lotId as Id<"lots"> });
      if (watching) showToast(await watchAlerts.afterWatch());
      else toast.success("Removed from watchlist");
    } catch {
      toast.error("Failed to update watchlist");
    }
  };

  return { watchedIds, toggleWatch, promptProps: watchAlerts.promptProps };
}
