import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "convex/_generated/api";

import { useLastResult, type QueryResult } from "@/hooks/useLastResult";
import { jobWarnings } from "@/lib/jobHealth";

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
  health: FunctionReturnType<typeof api.cronJobs.getJobHealth>;
  failures: FunctionReturnType<typeof api.admin.settlementFailures.list>;
}

/** The response from the bounded work queue read. */
export type TodayQueues = TodayReads["queues"];

/** The response from the bounded live sales read. */
export type TodaySales = TodayReads["sales"];

/** The response from the bounded daily bids read. */
export type TodayBids = TodayReads["bids"];

/** The response from the bounded month-to-date comparison. */
export type TodayBusiness = TodayReads["business"];

const MINUTE_MS = 60_000;
const WORK_REFRESH_MS = 5 * MINUTE_MS;

function nextMidnight(now: number) {
  return (parseSastDateKey(sastDateKey(now)) ?? now) + DAY_MS;
}

function newTick(previous: number) {
  return Math.max(Date.now(), previous + 1);
}

/**
 * Keeps the Today reads independent and refreshes time-sensitive results
 * at SAST midnight, sale openings and known closes. Work and Business also
 * refresh every five minutes, and capped Live sales refresh every minute near
 * the viewport. The dashboard pauses its timers while the tab is hidden.
 * @param liveRef - The live section to observe.
 * @returns The query results, date and per-section retry controls.
 */
export function useTodayDashboard(liveRef: RefObject<HTMLElement | null>) {
  const [liveActive, setLiveActive] = useState(
    () => typeof IntersectionObserver === "undefined"
  );
  const [visible, setVisible] = useState(
    () => document.visibilityState === "visible"
  );
  const wasVisible = useRef(visible);
  const [now, setNow] = useState(Date.now);
  const [boundaryTick, setBoundaryTick] = useState(now);
  const [workTick, setWorkTick] = useState(0);
  const [queuesTick, setQueuesTick] = useState(0);
  const [businessTick, setBusinessTick] = useState(0);
  const [liveTick, setLiveTick] = useState(0);
  const [salesPollTick, setSalesPollTick] = useState(0);
  // The failed lots only label the job warning's link, so they wait for one.
  const [jobWarned, setJobWarned] = useState(false);
  const workRequestTick = Math.max(boundaryTick, workTick);
  const queuesRequestTick = Math.max(workRequestTick, queuesTick);
  const businessRequestTick = Math.max(workRequestTick, businessTick);
  const bidsRequestTick = Math.max(boundaryTick, liveTick);
  const salesRequestTick = Math.max(bidsRequestTick, salesPollTick);

  // useQueries compares the request map by identity before subscribing.
  const requests = useMemo(
    () => ({
      queues: {
        query: dashboard.getTodayQueues,
        args: { tick: queuesRequestTick },
      },
      business: {
        query: dashboard.getBusinessComparison,
        args: { tick: businessRequestTick },
      },
      health: {
        query: api.cronJobs.getJobHealth,
        args: { tick: workRequestTick },
      },
      ...(jobWarned && {
        failures: { query: api.admin.settlementFailures.list, args: {} },
      }),
      ...(liveActive && {
        sales: {
          query: dashboard.getLiveNow,
          args: { tick: salesRequestTick },
        },
        bids: {
          query: dashboard.getBidsToday,
          args: { tick: bidsRequestTick },
        },
      }),
    }),
    [
      workRequestTick,
      queuesRequestTick,
      businessRequestTick,
      liveActive,
      salesRequestTick,
      bidsRequestTick,
      jobWarned,
    ]
  );
  // The keys and validators correspond to TodayReads. Convex reports read
  // errors per key, but its hook does not infer the result types.
  const reads = useQueries(requests) as {
    [Key in keyof TodayReads]: QueryResult<TodayReads[Key]>;
  };
  const queueData = useLastResult(reads.queues);
  const businessData = useLastResult(reads.business);
  const liveData = useLastResult(reads.sales);
  const bidData = useLastResult(reads.bids);
  const healthData = useLastResult(reads.health);
  const warned =
    jobWarnings(reads.health instanceof Error ? reads.health : healthData)
      .length > 0;
  if (warned !== jobWarned) setJobWarned(warned);
  const salesCapped = liveData?.salesCapped === true;
  const nextBoundary = Math.min(
    ...[
      liveData?.nextOpeningAt,
      ...(liveData?.closingSoon.map((sale) => sale.closesAt) ?? []),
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
        if (entry.isIntersecting && document.visibilityState === "visible") {
          setLiveTick(newTick);
        }
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [liveRef]);

  useEffect(() => {
    const onVisibilityChange = () => {
      const isVisible = document.visibilityState === "visible";
      if (isVisible === wasVisible.current) return;
      wasVisible.current = isVisible;
      setVisible(isVisible);
      if (isVisible) {
        setNow(Date.now());
        setBoundaryTick(newTick);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    onVisibilityChange();
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    const displayTimer = setInterval(() => {
      if (document.visibilityState === "visible") setNow(Date.now());
    }, MINUTE_MS);
    return () => {
      clearInterval(displayTimer);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const allAt = Math.min(nextMidnight(boundaryTick), nextBoundary);
    const workAt = workRequestTick + WORK_REFRESH_MS;
    const salesAt =
      liveActive && salesCapped ? salesRequestTick + MINUTE_MS : Infinity;
    const refreshAt = Math.min(allAt, workAt, salesAt);

    const timer = setTimeout(
      () => {
        if (document.visibilityState !== "visible") return;
        const current = Date.now();
        setNow(current);
        // One refresh suffices when a boundary coincides with a periodic read.
        if (current >= allAt) {
          setBoundaryTick(newTick);
        } else {
          if (current >= workAt) setWorkTick(newTick);
          if (current >= salesAt) setSalesPollTick(newTick);
        }
      },
      Math.max(0, refreshAt - Date.now())
    );
    return () => {
      clearTimeout(timer);
    };
  }, [
    visible,
    boundaryTick,
    nextBoundary,
    workRequestTick,
    liveActive,
    salesCapped,
    salesRequestTick,
  ]);

  return {
    ...reads,
    queueData,
    businessData,
    liveData,
    bidData,
    healthData,
    now,
    visible,
    liveActive: visible && liveActive,
    requestTicks: {
      queues: queuesRequestTick,
      business: businessRequestTick,
      live: salesRequestTick,
    },
    retryQueues: () => {
      setQueuesTick((previous) => newTick(Math.max(previous, workRequestTick)));
    },
    retryBusiness: () => {
      setBusinessTick((previous) =>
        newTick(Math.max(previous, workRequestTick))
      );
    },
    retryLive: () => {
      setLiveTick((previous) => newTick(Math.max(previous, salesRequestTick)));
    },
  };
}
