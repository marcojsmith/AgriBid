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
  Layout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
/** Records every role the route table asks for, so a test can prove the guard is there. */
const guard = vi.hoisted(() => ({ roles: [] as (string | undefined)[] }));
vi.mock("./components/RoleProtectedRoute", () => ({
  RoleProtectedRoute: ({
    children,
    allowedRole,
  }: {
    children: ReactNode;
    allowedRole?: string;
  }) => {
    guard.roles.push(allowedRole);
    return <>{children}</>;
  },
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
  useQueries: vi.fn(() => ({})),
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

/** Each page is a lazy import; the first render can be slow when the whole suite runs at once. */
const LAZY_PAGE_TIMEOUT = 15_000;

/** Every admin route that renders a page (`:id` filled in); `/admin/dashboard` is a redirect, tested below. */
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
    "%s has one main, one nav landmark, one menu button and one h1",
    async (route) => {
      render(
        <MemoryRouter initialEntries={[route]}>
          <App />
        </MemoryRouter>
      );
      await screen.findByRole(
        "navigation",
        { name: "Admin" },
        { timeout: LAZY_PAGE_TIMEOUT }
      );
      expect(screen.getAllByRole("navigation")).toHaveLength(1);
      expect(screen.getAllByRole("main")).toHaveLength(1);
      expect(
        screen.getAllByRole("button", { name: "Open navigation" })
      ).toHaveLength(1);
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    },
    LAZY_PAGE_TIMEOUT + 5_000
  );

  it("keeps the menu button at 44 px wherever the drawer is shown", async () => {
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <App />
      </MemoryRouter>
    );
    const menu = await screen.findByRole("button", { name: "Open navigation" });
    expect(menu).toHaveClass("size-11");
    expect(menu).not.toHaveClass("md:w-9", "md:h-9");
  });

  it.each(ADMIN_ROUTES)(
    "%s is behind the admin role guard",
    async (route) => {
      guard.roles.length = 0;
      render(
        <MemoryRouter initialEntries={[route]}>
          <App />
        </MemoryRouter>
      );
      await screen.findByRole(
        "navigation",
        { name: "Admin" },
        { timeout: LAZY_PAGE_TIMEOUT }
      );
      // A page added outside the guarded route would render without asking for a role.
      expect(guard.roles).toContain("admin");
    },
    LAZY_PAGE_TIMEOUT + 5_000
  );

  it(
    "sends /admin/dashboard to /admin",
    async () => {
      render(
        <MemoryRouter initialEntries={["/admin/dashboard"]}>
          <App />
        </MemoryRouter>
      );
      const nav = await screen.findByRole(
        "navigation",
        { name: "Admin" },
        { timeout: LAZY_PAGE_TIMEOUT }
      );
      expect(nav.querySelector('a[aria-current="page"]')).toHaveAttribute(
        "href",
        "/admin"
      );
    },
    LAZY_PAGE_TIMEOUT + 5_000
  );
});
