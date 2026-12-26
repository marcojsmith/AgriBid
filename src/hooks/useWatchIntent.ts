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
  afterWatch: () => Promise<string>,
  availableIds: readonly string[]
) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const identity = useWatchIdentity();
  const location = useLocation();
  const route = `${location.key}:${location.pathname}:${location.search}`;
  const navigate = useNavigate();
  const mutate = useMutation(api.watchlist.toggleWatchlist);
  const [intent, setIntent] = useState<Intent | null>(null);
  const queued = useRef<Intent | null>(null);
  const boundIdentity = useRef<string | undefined>(undefined);
  const inFlight = useRef(new Set<string>());
  const currentView = useRef<{
    route: string;
    identity: string | undefined;
  } | null>(null);

  useEffect(() => {
    currentView.current = { route, identity };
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

  const apply = async (lotId: string, viewerId: string) => {
    if (inFlight.current.has(lotId)) return;
    inFlight.current.add(lotId);
    try {
      const watching = await mutate({ lotId: lotId as Id<"lots">, viewerId });
      if (
        currentView.current?.route !== route ||
        currentView.current.identity !== viewerId
      )
        return;
      if (watching) showToast(await afterWatch());
      else toast.success("Removed from watchlist");
    } catch (error) {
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
    void apply(intent.lotId, identity).finally(() => {
      setIntent((value) => (value === intent ? null : value));
    });
  });

  useEffect(() => {
    if (!intent) return;
    const timer = setTimeout(() => {
      if (queued.current !== intent) return;
      clear(intent);
      toast.error("Couldn't finish checking your watch. Please try again.");
    }, WAIT_LIMIT);
    return () => {
      clearTimeout(timer);
    };
  }, [intent]);

  const toggle = async (lotId: string) => {
    if (inFlight.current.has(lotId)) return;
    if (isLoading) {
      if (queued.current) {
        if (queued.current.lotId !== lotId)
          toast.info("Please wait for the first watch to finish.");
        return;
      }
      const next = { lotId, identity, location: route };
      boundIdentity.current = identity;
      queued.current = next;
      setIntent(next);
      toast.info("Checking sign-in...");
      return;
    }
    if (!isAuthenticated) {
      toast.info("Please sign in to watch a lot");
      void navigate(signInHref);
      return;
    }
    if (!identity || loadingIds.has(lotId)) {
      toast.info("Watch status is loading. Please try again.");
      return;
    }
    await apply(lotId, identity);
  };

  return { toggle, pendingId: intent?.lotId };
}
