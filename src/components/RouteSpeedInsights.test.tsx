import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, type RouteObject } from "react-router-dom";

import { RouteSpeedInsights } from "./RouteSpeedInsights";

/* Every render of the Speed Insights component records the route it was given. */
const reported = vi.hoisted(() => [] as (string | null | undefined)[]);

vi.mock("@vercel/speed-insights/react", () => ({
  SpeedInsights: ({ route }: { route?: string | null }) => {
    reported.push(route);
    return null;
  },
}));

const routes: RouteObject[] = [
  { path: "/" },
  { path: "/auction/:id" },
  { path: "/faq" },
  { path: "*" },
];

/**
 * Renders the component at an address, with links to move to another lot and to another page.
 *
 * @param url - The address to start at
 */
function renderAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Link to="/auction/def">Next lot</Link>
      <Link to="/faq">FAQ</Link>
      <RouteSpeedInsights routes={routes} />
    </MemoryRouter>
  );
}

describe("RouteSpeedInsights", () => {
  beforeEach(() => {
    reported.length = 0;
  });

  it("passes the pattern of the first page, not its address", () => {
    renderAt("/auction/abc");
    expect(reported[0]).toBe("/auction/:id");
  });

  it("keeps the same pattern when moving from one lot to another", () => {
    renderAt("/auction/abc");
    fireEvent.click(screen.getByText("Next lot"));
    expect(reported.at(-1)).toBe("/auction/:id");
  });

  it("changes the pattern when moving to another page", () => {
    renderAt("/auction/abc");
    fireEvent.click(screen.getByText("FAQ"));
    expect(reported.at(-1)).toBe("/faq");
  });
});
