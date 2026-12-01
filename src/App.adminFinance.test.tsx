import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

/*
 * The routed Finance page, not just the component: App's real routes, the
 * real AdminRoute and AdminFinance, with the admin layout swapped for a
 * marker so the test can count how many times it renders.
 */

vi.mock("./components/Layout", () => ({
  Layout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./components/RoleProtectedRoute", () => ({
  RoleProtectedRoute: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("./components/admin/AdminLayout", () => ({
  AdminLayout: ({
    children,
    title,
  }: {
    children: ReactNode;
    title?: string;
  }) => (
    <div data-testid="admin-layout" data-title={title ?? ""}>
      {children}
    </div>
  ),
}));
vi.mock("./components/admin/FinanceTab", () => ({
  FinanceTab: () => <p>Overview content</p>,
}));
vi.mock("./components/admin/payouts/PayoutsPanel", () => ({
  PayoutsPanel: () => <p>Payouts content</p>,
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
  usePaginatedQuery: vi.fn(() => ({ results: [], status: "Exhausted" })),
  useMutation: () => vi.fn(),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
vi.mock("./lib/error-reporter", () => ({ reportErrorAsync: vi.fn() }));

import App from "./App";

describe("/admin/finance routing", () => {
  it("renders the Finance page inside exactly one admin layout", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/finance?tab=payouts"]}>
        <App />
      </MemoryRouter>
    );
    expect(await screen.findByText("Payouts content")).toBeInTheDocument();
    const layouts = screen.getAllByTestId("admin-layout");
    expect(layouts).toHaveLength(1);
    expect(layouts[0]).toHaveAttribute("data-title", "Finance");
  });
});
