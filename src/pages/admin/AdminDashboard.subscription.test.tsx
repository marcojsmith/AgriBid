import { act, render, renderHook, screen } from "@testing-library/react";
import { ConvexProvider, type WatchQueryOptions } from "convex/react";
import { getFunctionName } from "convex/server";
import { api } from "convex/_generated/api";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";

import { fixtureClient } from "@/pages/fixtureClient";

import AdminDashboard from "./AdminDashboard";
import { useTodayDashboard, type TodayQueues } from "./useTodayDashboard";

it("mounts with the real Convex hook and keeps the same watches on an unrelated render", () => {
  const queries = api.admin.dashboard;
  const queue = getFunctionName(queries.getTodayQueues);
  const client = fixtureClient({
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
    ])
  );
  const watches = watchQuery.mock.calls.length;
  rerender(page("Second render"));
  expect(screen.getByText("Second render")).toBeInTheDocument();
  expect(screen.getByText("All clear")).toBeInTheDocument();
  expect(watchQuery).toHaveBeenCalledTimes(watches);
});

it("keeps a committed result during a pending retry after rendering a real watch update once", () => {
  const queue = getFunctionName(api.admin.dashboard.getTodayQueues);
  const client = fixtureClient({});
  const originalWatch = client.watchQuery.bind(client);
  const listeners = new Set<() => void>();
  let latest: TodayQueues | undefined;
  vi.spyOn(client, "watchQuery").mockImplementation(
    (query, args?: { tick?: number }, options?: WatchQueryOptions) => {
      const watch = originalWatch(query, args ?? {}, options);
      if (getFunctionName(query) !== queue) return watch;
      return {
        ...watch,
        localQueryResult: () => latest,
        onUpdate: (onUpdate) => {
          listeners.add(onUpdate);
          return () => {
            listeners.delete(onUpdate);
          };
        },
      };
    }
  );
  const liveRef = { current: null };
  const renders = vi.fn();
  const { result } = renderHook(
    () => {
      renders();
      return useTodayDashboard(liveRef);
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ConvexProvider client={client}>{children}</ConvexProvider>
      ),
    }
  );
  expect(result.current.queueData).toBeUndefined();
  renders.mockClear();
  const ready = { allClear: true, queues: [], unavailable: [] };
  act(() => {
    latest = ready;
    for (const notify of listeners) notify();
  });
  expect(result.current.queueData).toBe(ready);
  expect(renders).toHaveBeenCalledTimes(1);

  act(() => {
    latest = undefined;
    result.current.retryQueues();
  });
  expect(result.current.queues).toBeUndefined();
  expect(result.current.queueData).toBe(ready);
});
