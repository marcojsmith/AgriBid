import { useMemo, useRef } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { showToast } from "@/components/ds/showToast";
import { useWatchAlerts } from "@/hooks/useWatchAlerts";
import { getRateLimit } from "@/lib/rateLimitError";

/**
 * The watch heart of a lot grid (Home, the sale page and search results): the
 * watched ids, a toggle that sends a guest to sign in, the toasts and the
 * alerts prompt. Taps are ignored while sign-in loads or the same lot is still
 * being updated.
 *
 * @param signInHref - Where a signed-out viewer goes when they tap a heart
 * @returns The watched ids, the toggle and the props for `PermissionPrompt`
 */
export function useCardWatch(signInHref: string) {
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const watchAlerts = useWatchAlerts();
  const ids = useQuery(
    api.watchlist.getWatchedLotIds,
    isAuthenticated ? {} : "skip"
  );
  // Set lookup keeps the per-card watch check O(1).
  const watchedIds = useMemo(() => new Set<string>(ids ?? []), [ids]);
  const toggleWatchlist = useMutation(api.watchlist.toggleWatchlist);

  // The toggle flips the watch, so a second tap while the first is in flight
  // would undo it.
  const pending = useRef(new Set<string>());

  const toggleWatch = async (lotId: string) => {
    // Until sign-in has loaded, a signed-in viewer looks like a guest.
    if (isLoading) return;
    if (!isAuthenticated) {
      toast.info("Please sign in to watch a lot");
      void navigate(signInHref);
      return;
    }
    if (pending.current.has(lotId)) return;
    pending.current.add(lotId);
    try {
      const watching = await toggleWatchlist({ lotId: lotId as Id<"lots"> });
      if (watching) showToast(await watchAlerts.afterWatch());
      else toast.success("Removed from watchlist");
    } catch (error) {
      toast.error(getRateLimit(error)?.message ?? "Failed to update watchlist");
    } finally {
      pending.current.delete(lotId);
    }
  };

  return { watchedIds, toggleWatch, promptProps: watchAlerts.promptProps };
}
