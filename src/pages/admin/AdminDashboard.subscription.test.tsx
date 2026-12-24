import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { ConvexProvider, type WatchQueryOptions } from "convex/react";
import { getFunctionName } from "convex/server";
import { api } from "convex/_generated/api";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

import { fixtureClient } from "@/pages/fixtureClient";

import AdminDashboard from "./AdminDashboard";
import { useTodayDashboard, type TodayQueues } from "./useTodayDashboard";

// "All clear" is only said once job health is in.
const healthy = {
  [getFunctionName(api.cronJobs.getJobHealth)]: {
    jobs: [],
    overdue: { count: 0, capped: false, settleEnabled: true },
  },
};

it("mounts with the real Convex hook and keeps the same watches on an unrelated render", () => {
  const queries = api.admin.dashboard;
  const queue = getFunctionName(queries.getTodayQueues);
  const client = fixtureClient({
    ...healthy,
    [queue]: { allClear: true, queues: [], unavailable: [] },
  });
  const watchQuery = vi.spyOn(client, "watchQuery");
  const page = (label: string) => (
    <ConvexProvider client={client}>
      <MemoryRouter initialEntries={["/admin"]}>
        <span>{label}</span>
        <AdminDashboard />
      </MemoryRouter>
    </ConvexProvider>
  );

  const { rerender } = render(page("First render"));
  expect(screen.getByText("All clear")).toBeInTheDocument();
  expect(
    new Set(watchQuery.mock.calls.map(([query]) => getFunctionName(query)))
  ).toEqual(
    new Set([
      queue,
      getFunctionName(queries.getLiveNow),
      getFunctionName(queries.getBidsToday),
      getFunctionName(queries.getBusinessComparison),
      getFunctionName(api.cronJobs.getJobHealth),
      getFunctionName(api.admin.settlementFailures.list),
    ])
  );
  const watches = watchQuery.mock.calls.length;
  rerender(page("Second render"));
  expect(screen.getByText("Second render")).toBeInTheDocument();
  expect(screen.getByText("All clear")).toBeInTheDocument();
  expect(watchQuery).toHaveBeenCalledTimes(watches);
});

function mockQueueWatch(initial?: TodayQueues) {
  const queue = getFunctionName(api.admin.dashboard.getTodayQueues);
  const client = fixtureClient(healthy);
  const originalWatch = client.watchQuery.bind(client);
  const listeners = new Set<() => void>();
  let latest: TodayQueues | Error | undefined = initial;
  vi.spyOn(client, "watchQuery").mockImplementation(
    (query, args?: { tick?: number }, options?: WatchQueryOptions) => {
      const watch = originalWatch(query, args ?? {}, options);
      if (getFunctionName(query) !== queue) return watch;
      return {
        ...watch,
        localQueryResult: () => {
          if (latest instanceof Error) throw latest;
          return latest;
        },
        onUpdate: (onUpdate) => {
          listeners.add(onUpdate);
          return () => {
            listeners.delete(onUpdate);
          };
        },
      };
    }
  );

  function setResult(result: TodayQueues | Error | undefined) {
    latest = result;
  }

  return {
    client,
    setResult,
    publish(result: TodayQueues | Error) {
      setResult(result);
      for (const notify of listeners) notify();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

it("keeps a committed result during a pending retry after rendering a real watch update once", () => {
  const watch = mockQueueWatch();
  const liveRef = { current: null };
  const renders = vi.fn();
  const { result } = renderHook(
    () => {
      renders();
      return useTodayDashboard(liveRef);
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ConvexProvider client={watch.client}>{children}</ConvexProvider>
      ),
    }
  );
  expect(result.current.queueData).toBeUndefined();
  renders.mockClear();
  const ready = { allClear: true, queues: [], unavailable: [] };
  act(() => {
    watch.publish(ready);
  });
  expect(result.current.queueData).toBe(ready);
  expect(renders).toHaveBeenCalledTimes(1);

  act(() => {
    watch.setResult(undefined);
    result.current.retryQueues();
  });
  expect(result.current.queues).toBeUndefined();
  expect(result.current.queueData).toBe(ready);
});

it("clears cached queue data on a real watch error and shows fresh data after retry", () => {
  vi.useFakeTimers();
  const now = Date.UTC(2026, 11, 2, 10);
  vi.setSystemTime(now);
  const watch = mockQueueWatch({ allClear: true, queues: [], unavailable: [] });
  render(
    <ConvexProvider client={watch.client}>
      <MemoryRouter initialEntries={["/admin"]}>
        <AdminDashboard />
      </MemoryRouter>
    </ConvexProvider>
  );
  const needsYou = within(screen.getByRole("region", { name: "Needs you" }));
  expect(screen.getByText("All clear")).toBeInTheDocument();
  expect(
    needsYou.getByText("Nothing needs your attention.")
  ).toBeInTheDocument();

  act(() => {
    watch.setResult(undefined);
    vi.advanceTimersByTime(5 * 60_000);
  });
  expect(screen.getByText("All clear")).toBeInTheDocument();
  expect(needsYou.queryByRole("status")).not.toBeInTheDocument();

  act(() => {
    watch.publish(new Error("Admin authorization required"));
  });
  const alert = within(needsYou.getByRole("alert"));
  expect(alert.getByText("Needs you could not load")).toBeInTheDocument();
  expect(screen.queryByText("All clear")).not.toBeInTheDocument();
  expect(
    needsYou.queryByText("Nothing needs your attention.")
  ).not.toBeInTheDocument();

  watch.setResult(undefined);
  fireEvent.click(alert.getByRole("button", { name: "Retry Connection" }));
  expect(
    needsYou.getByRole("status", { name: "Loading Needs you" })
  ).toBeInTheDocument();
  expect(screen.queryByText("All clear")).not.toBeInTheDocument();

  act(() => {
    watch.publish({
      allClear: false,
      queues: [
        {
          key: "lotReports",
          count: 1,
          capped: false,
          oldestAt: now,
          oldestDueAt: null,
          overdueCount: 0,
          dueTodayCount: 0,
        },
      ],
      unavailable: [],
    });
  });
  expect(
    needsYou.getByRole("link", { name: /Review lot reports/ })
  ).toBeInTheDocument();
  expect(needsYou.queryByRole("alert")).not.toBeInTheDocument();
});
