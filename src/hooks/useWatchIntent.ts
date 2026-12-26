import { useEffect, useRef, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { showToast } from "@/components/ds/showToast";
import { useWatchIdentity } from "@/contexts/watchIdentityContext";
import { getRateLimit } from "@/lib/rateLimitError";

const WAIT_LIMIT = 10_000;

interface Intent {
  lotId: string;
  identity: string | undefined;
  location: string;
  opener: Element | null;
  onSignIn: () => void;
}

/**
 * Accept one heart tap during authentication and apply it after identity and
 * watch state resolve. An intent is scoped to its route and initial identity.
 * @param signInHref - Sign-in destination for a resolved guest
 * @param loadingIds - Lots whose identity-scoped watch state is unresolved
 * @param afterWatch - Feedback after adding a watch
 * @param availableIds - Lots that still have a visible watch control
 * @returns The toggle handler and the queued lot, if any
 */
export function useWatchIntent(
  signInHref: string,
  loadingIds: ReadonlySet<string>,
  afterWatch: (returnTo?: Element | null) => Promise<string>,
  availableIds: readonly string[]
) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const identity = useWatchIdentity();
  const location = useLocation();
  const route = location.pathname;
  const navigate = useNavigate();
  const mutate = useMutation(api.watchlist.toggleWatchlist);
  const [intent, setIntent] = useState<Intent | null>(null);
  const queued = useRef<Intent | null>(null);
  const boundIdentity = useRef<string | undefined>(undefined);
  const inFlight = useRef(new Set<string>());
  const currentView = useRef<{
    route: string;
    identity: string | undefined;
    afterWatch: typeof afterWatch;
  } | null>(null);

  useEffect(() => {
    const current = currentView.current;
    if (current?.route === route && current.identity === identity) {
      current.afterWatch = afterWatch;
    } else {
      currentView.current = { route, identity, afterWatch };
    }
  });
  useEffect(
    () => () => {
      currentView.current = null;
    },
    []
  );

  const clear = (current: Intent) => {
    queued.current = null;
    queueMicrotask(() => {
      setIntent((value) => (value === current ? null : value));
    });
  };

  const apply = async (
    lotId: string,
    viewerId: string,
    queuedWatch = false,
    opener?: Element | null
  ) => {
    if (inFlight.current.has(lotId)) return;
    inFlight.current.add(lotId);
    const requestView = currentView.current;
    try {
      const watching = await mutate({
        lotId: lotId as Id<"lots">,
        viewerId,
        ...(queuedWatch ? { watching: true } : {}),
      });
      if (
        !requestView ||
        currentView.current !== requestView ||
        requestView.route !== route ||
        requestView.identity !== viewerId
      )
        return;
      if (watching) {
        const message = await requestView.afterWatch(opener);
        if (currentView.current === requestView) showToast(message);
      } else toast.success("Removed from watchlist");
    } catch (error) {
      if (
        !requestView ||
        currentView.current !== requestView ||
        requestView.route !== route ||
        requestView.identity !== viewerId
      )
        return;
      toast.error(getRateLimit(error)?.message ?? "Failed to update watchlist");
    } finally {
      inFlight.current.delete(lotId);
    }
  };

  useEffect(() => {
    if (!intent || queued.current !== intent) return;
    if (!boundIdentity.current && identity) boundIdentity.current = identity;
    if (
      route !== intent.location ||
      !availableIds.includes(intent.lotId) ||
      (boundIdentity.current && identity !== boundIdentity.current)
    ) {
      clear(intent);
      toast.info("The pending watch was cancelled. Please try again.");
      return;
    }
    if (isLoading) return;
    if (!isAuthenticated) {
      clear(intent);
      toast.info("Please sign in to watch a lot");
      void navigate(signInHref);
      return;
    }
    if (!identity || loadingIds.has(intent.lotId)) return;
    queued.current = null;
    void apply(intent.lotId, identity, true, intent.opener).finally(() => {
      setIntent((value) => (value === intent ? null : value));
    });
  });

  useEffect(() => {
    if (!intent) return;
    const timer = setTimeout(() => {
      if (queued.current !== intent) return;
      clear(intent);
      toast.error("Couldn't finish checking your watch. Please try again.", {
        action: {
          label: "Sign in",
          onClick: intent.onSignIn,
        },
      });
    }, WAIT_LIMIT);
    return () => {
      clearTimeout(timer);
    };
  }, [intent]);

  const toggle = async (lotId: string) => {
    if (inFlight.current.has(lotId)) return;
    if (
      isLoading ||
      (isAuthenticated && (!identity || loadingIds.has(lotId)))
    ) {
      if (queued.current) {
        if (queued.current.lotId !== lotId)
          toast.info("Please wait for the first watch to finish.");
        return;
      }
      const next = {
        lotId,
        identity,
        location: route,
        opener: document.activeElement,
        onSignIn: () => {
          void navigate(signInHref);
        },
      };
      boundIdentity.current = identity;
      queued.current = next;
      setIntent(next);
      toast.info(
        isLoading ? "Checking sign-in..." : "Checking watch status..."
      );
      return;
    }
    if (!isAuthenticated) {
      toast.info("Please sign in to watch a lot");
      void navigate(signInHref);
      return;
    }
    if (!identity) return;
    await apply(lotId, identity);
  };

  return { toggle, pendingId: intent?.lotId };
}
