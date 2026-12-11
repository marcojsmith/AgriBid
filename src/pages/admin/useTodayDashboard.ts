import { useEffect, useState, type RefObject } from "react";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "convex/_generated/api";

import {
  DAY_MS,
  parseSastDateKey,
  sastDateKey,
} from "../../../convex/lib/sastDay";

const dashboard = api.admin.dashboard;

interface TodayReads {
  queues: FunctionReturnType<typeof dashboard.getTodayQueues>;
  sales: FunctionReturnType<typeof dashboard.getLiveNow>;
  bids: FunctionReturnType<typeof dashboard.getBidsToday>;
  business: FunctionReturnType<typeof dashboard.getBusinessComparison>;
}

/** A dashboard query's result, with loading and failure reported separately. */
type TodayResult<T> = T | Error | undefined;

/** The response from the bounded work queue read. */
export type TodayQueues = TodayReads["queues"];

/** The response from the bounded live sales read. */
export type TodaySales = TodayReads["sales"];

/** The response from the bounded daily bids read. */
export type TodayBids = TodayReads["bids"];

/** The response from the bounded month-to-date comparison. */
export type TodayBusiness = TodayReads["business"];

const MINUTE_MS = 60_000;

function nextMidnight(now: number) {
  return (parseSastDateKey(sastDateKey(now)) ?? now) + DAY_MS;
}

function newTick(previous: number) {
  return Math.max(Date.now(), previous + 1);
}

/**
 * Keeps the four Today reads independent and refreshes time-sensitive results
 * at SAST midnight, sale openings and known closes. Capped sales also refresh
 * each minute while the Live now section is near the viewport.
 * @param liveRef - The live section to observe.
 * @returns The query results, date and per-section retry controls.
 */
export function useTodayDashboard(liveRef: RefObject<HTMLElement | null>) {
  const [liveActive, setLiveActive] = useState(
    () => typeof IntersectionObserver === "undefined"
  );
  const [dayTick, setDayTick] = useState(() => Date.now());
  const [queuesTick, setQueuesTick] = useState(0);
  const [businessTick, setBusinessTick] = useState(0);
  const [liveTick, setLiveTick] = useState(0);
  const [salesPollTick, setSalesPollTick] = useState(0);
  const boundaryTick = Math.max(dayTick, liveTick);

  // Convex reports errors per query here. The keys and validators below
  // correspond to TodayReads, but the hook itself returns untyped values.
  const reads = useQueries({
    queues: {
      query: dashboard.getTodayQueues,
      args: { tick: Math.max(dayTick, queuesTick) },
    },
    business: {
      query: dashboard.getBusinessComparison,
      args: { tick: Math.max(dayTick, businessTick) },
    },
    ...(liveActive && {
      sales: {
        query: dashboard.getLiveNow,
        args: { tick: Math.max(boundaryTick, salesPollTick) },
      },
      bids: { query: dashboard.getBidsToday, args: { tick: boundaryTick } },
    }),
  }) as { [Key in keyof TodayReads]: TodayResult<TodayReads[Key]> };
  const sales = reads.sales instanceof Error ? undefined : reads.sales;
  const salesCapped = sales?.salesCapped === true;
  const nextBoundary = Math.min(
    ...[
      sales?.nextOpeningAt,
      ...(sales?.closingSoon.map((sale) => sale.closesAt) ?? []),
    ].filter((at): at is number => typeof at === "number" && at > boundaryTick)
  );

  useEffect(() => {
    const node = liveRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(0);
        if (!entry) return;
        setLiveActive(entry.isIntersecting);
        if (entry.isIntersecting) setLiveTick(newTick);
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [liveRef]);

  useEffect(() => {
    const midnight = nextMidnight(dayTick);
    const refresh = () => {
      if (Date.now() >= midnight) setDayTick(Date.now());
    };
    const timer = setTimeout(refresh, Math.max(0, midnight - Date.now()));
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [dayTick]);

  useEffect(() => {
    if (!liveActive || nextBoundary >= nextMidnight(dayTick)) return;
    const timer = setTimeout(
      () => {
        setLiveTick(newTick);
      },
      Math.max(0, nextBoundary - Date.now())
    );
    return () => {
      clearTimeout(timer);
    };
  }, [dayTick, liveActive, nextBoundary]);

  useEffect(() => {
    if (!liveActive || !salesCapped) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setSalesPollTick(newTick);
    }, MINUTE_MS);
    return () => {
      clearInterval(timer);
    };
  }, [liveActive, salesCapped]);

  return {
    ...reads,
    dayTick,
    liveActive,
    requestTicks: {
      queues: Math.max(dayTick, queuesTick),
      business: Math.max(dayTick, businessTick),
      live: boundaryTick,
    },
    retryQueues: () => {
      setQueuesTick((previous) => newTick(Math.max(previous, dayTick)));
    },
    retryBusiness: () => {
      setBusinessTick((previous) => newTick(Math.max(previous, dayTick)));
    },
    retryLive: () => {
      setLiveTick((previous) =>
        newTick(Math.max(previous, dayTick, salesPollTick))
      );
    },
  };
}
