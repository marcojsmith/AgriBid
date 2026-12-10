import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

/*
 * Every route under AdminRoute, routed for real: App's route table, the real
 * AdminRoute, the real page and the real AdminLayout. Convex returns nothing,
 * so each page shows whatever it shows while loading; the shell around it must
 * still appear exactly once (#462: pages used to render a second layout inside
 * the one the route already provided).
 */

vi.mock("./components/Layout", () => ({
  Layout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./components/RoleProtectedRoute", () => ({
  RoleProtectedRoute: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    BrowserRouter: ({ children }: { children: ReactNode }) => <>{children}</>,
  };
});
vi.mock("convex/react", () => ({
  useQuery: vi.fn(() => undefined),
  usePaginatedQuery: vi.fn(() => ({
    results: [],
    status: "LoadingFirstPage",
    loadMore: vi.fn(),
  })),
  useMutation: () => vi.fn(),
  useAction: () => vi.fn(),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
vi.mock("./lib/error-reporter", () => ({ reportErrorAsync: vi.fn() }));

import App from "./App";

/** The 23 admin routes listed in #462 (`:id` filled in), plus the two that already own their layout. */
const ADMIN_ROUTES = [
  "/admin",
  "/admin/moderation",
  "/admin/marketplace",
  "/admin/auctions",
  "/admin/auctions/abc123",
  "/admin/users",
  "/admin/announcements",
  "/admin/support",
  "/admin/audit",
  "/admin/equipment-catalog",
  "/admin/settings",
  "/admin/error-reports",
  "/admin/error-reporting",
  "/admin/seo",
  "/admin/business-info",
  "/admin/faq",
  "/admin/legal",
  "/admin/fees",
  "/admin/performance",
  "/admin/deposits",
  "/admin/payments",
  "/admin/seller-bios",
  "/admin/lots",
  "/admin/finance",
] as const;

describe("admin routes render one layout", () => {
  it.each(ADMIN_ROUTES)(
    "%s has one nav landmark, one menu button and one h1",
    async (route) => {
      render(
        <MemoryRouter initialEntries={[route]}>
          <App />
        </MemoryRouter>
      );
      await screen.findByRole("navigation", { name: "Admin" });
      expect(screen.getAllByRole("navigation")).toHaveLength(1);
      expect(
        screen.getAllByRole("button", { name: "Open navigation" })
      ).toHaveLength(1);
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    }
  );

  it("sends /admin/dashboard to /admin", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/dashboard"]}>
        <App />
      </MemoryRouter>
    );
    const nav = await screen.findByRole("navigation", { name: "Admin" });
    expect(nav.querySelector('a[aria-current="page"]')).toHaveAttribute(
      "href",
      "/admin"
    );
  });
});
