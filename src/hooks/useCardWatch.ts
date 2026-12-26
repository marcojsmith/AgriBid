import { useRef, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { showToast } from "@/components/ds/showToast";
import { useWatchAlerts } from "@/hooks/useWatchAlerts";
import { useDisplayedWatches } from "@/hooks/useDisplayedWatches";
import { getRateLimit } from "@/lib/rateLimitError";
import { useGuestHold } from "@/hooks/useGuestHold";
import { hasSignInHint } from "@/lib/signInHint";

/**
 * The watch heart of a lot grid (Home, the sale page and search results): the
 * watched ids, a toggle that sends a guest to sign in, the toasts and the
 * alerts prompt. Taps are ignored while sign-in loads or the same lot is still
 * being updated.
 *
 * @param signInHref - Where a signed-out viewer goes when they tap a heart
 * @param lotIds - The displayed lot ids in page order
 * @returns The watched ids, the toggle and the props for `PermissionPrompt`
 */
export function useCardWatch(signInHref: string, lotIds: readonly string[]) {
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const guestHeld = useGuestHold(isLoading);
  const [hinted] = useState(() => hasSignInHint(document.cookie));
  const watchAlerts = useWatchAlerts();
  const displayed = useDisplayedWatches(lotIds, isAuthenticated && !isLoading);
  const watchedIds = displayed.watchedIds;
  const loadingIds = guestHeld ? new Set(lotIds) : displayed.loadingIds;
  const toggleWatchlist = useMutation(api.watchlist.toggleWatchlist);

  // The toggle flips the watch, so a second tap while the first is in flight
  // would undo it.
  const pending = useRef(new Set<string>());

  const toggleWatch = async (lotId: string) => {
    // Until sign-in has loaded, a signed-in viewer looks like a guest.
    if (guestHeld) return;
    if (isLoading && (hinted || isAuthenticated)) {
      toast.info(
        "Sign-in is taking longer than expected. Please sign in again."
      );
      void navigate(signInHref);
      return;
    }
    if (!isAuthenticated) {
      toast.info("Please sign in to watch a lot");
      void navigate(signInHref);
      return;
    }
    if (pending.current.has(lotId) || loadingIds.has(lotId)) return;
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

  return {
    watchedIds,
    loadingIds,
    toggleWatch,
    promptProps: watchAlerts.promptProps,
  };
}
