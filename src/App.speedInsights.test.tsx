import { render, waitFor } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Speed Insights reports each address under its route pattern, and does so
 * while the page's file is still loading: it sits outside the Suspense boundary.
 * The mock records in effects, which run only for committed components, so a
 * mount that is suspended or duplicated shows up here.
 */

const reported = vi.hoisted(() => [] as (string | null | undefined)[]);
const mounts = vi.hoisted(() => ({ count: 0 }));
const rendered = vi.hoisted(() => [] as string[]);
const page = vi.hoisted(() => (name: string) => ({
  default: () => {
    rendered.push(name);
    return null;
  },
}));

vi.mock("@vercel/speed-insights/react", () => ({
  SpeedInsights: ({ route }: { route?: string | null }) => {
    useEffect(() => {
      mounts.count += 1;
    }, []);
    useEffect(() => {
      reported.push(route);
    }, [route]);
    return null;
  },
}));
vi.mock("./pages/AuctionDetail", () => page("auction-detail"));
vi.mock("./pages/admin/AdminAuctionDetail", () => page("admin-auction-detail"));
vi.mock("./pages/NotFound", () => page("not-found"));
vi.mock("./components/Layout", () => ({
  Layout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: null, isPending: true }),
}));
vi.mock("@/hooks/useUserProfile", () => ({
  useUserProfile: () => undefined,
}));
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    BrowserRouter: ({ children }: { children: ReactNode }) => <>{children}</>,
  };
});

import App from "./App";

/**
 * Renders the app at an address, through the in-memory router the tests use in place of the browser one.
 *
 * @param url - The address to show
 */
function renderAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>
  );
}

describe("Speed Insights route in App", () => {
  beforeEach(() => {
    reported.length = 0;
    rendered.length = 0;
    mounts.count = 0;
  });

  it("reports an auction's address as its pattern while the page's file is still loading", async () => {
    renderAt("/auction/abc123");
    expect(reported.at(-1)).toBe("/auction/:id");
    expect(mounts.count).toBe(1);
    expect(rendered).toEqual([]);
    await waitFor(() => {
      expect(rendered).toContain("auction-detail");
    });
    expect(reported.at(-1)).toBe("/auction/:id");
    expect(mounts.count).toBe(1);
  });

  it("reports an admin auction's address as its pattern", () => {
    renderAt("/admin/auctions/abc123");
    expect(reported.at(-1)).toBe("/admin/auctions/:id");
    expect(mounts.count).toBe(1);
  });

  it("reports an address the table does not declare as *", () => {
    renderAt("/no/such/page");
    expect(reported.at(-1)).toBe("*");
    expect(mounts.count).toBe(1);
  });
});
