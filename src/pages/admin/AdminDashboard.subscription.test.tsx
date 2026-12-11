import { render, screen } from "@testing-library/react";
import { ConvexProvider } from "convex/react";
import { getFunctionName } from "convex/server";
import { api } from "convex/_generated/api";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";

import { fixtureClient } from "@/pages/fixtureClient";

import AdminDashboard from "./AdminDashboard";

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
