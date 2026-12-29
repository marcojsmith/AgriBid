import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import type { PayoutView } from "@/lib/payouts";

import AdminFinance from "./AdminFinance";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({
    children,
    title,
  }: {
    children: ReactNode;
    title: string;
  }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));
vi.mock("@/components/admin/accounting/AccountingPanel", () => ({
  AccountingPanel: () => <p>Accounting content</p>,
}));
vi.mock("@/components/admin/invoices/InvoicesPanel", () => ({
  InvoicesPanel: () => <p>Invoices content</p>,
}));
vi.mock("@/components/admin/FinanceTab", () => ({
  FinanceTab: () => <p>Overview content</p>,
}));
vi.mock("@/components/admin/payouts/PayoutsPanel", () => ({
  PayoutsPanel: ({
    view,
    onViewChange,
  }: {
    view: PayoutView;
    onViewChange: (view: PayoutView) => void;
  }) => (
    <div>
      <p>Payouts content: {view}</p>
      <button
        type="button"
        onClick={() => {
          onViewChange(view === "paid" ? "pending" : "paid");
        }}
      >
        Toggle view
      </button>
    </div>
  ),
}));

/**
 * Shows the current URL so tests can see the tab and view in it.
 *
 * @returns The path and query
 */
function CurrentUrl() {
  const location = useLocation();
  return <p data-testid="url">{location.pathname + location.search}</p>;
}

/**
 * Renders the page at a URL.
 *
 * @param url - The starting URL
 */
function renderAt(url: string): void {
  render(
    <MemoryRouter initialEntries={[url]}>
      <AdminFinance />
      <CurrentUrl />
    </MemoryRouter>
  );
}

describe("AdminFinance", () => {
  it("opens on Overview", () => {
    renderAt("/admin/finance");
    expect(screen.getByRole("heading", { name: "Finance" })).toBeVisible();
    expect(screen.getByRole("radio", { name: "Overview" })).toBeChecked();
    expect(screen.getByText("Overview content")).toBeVisible();
    expect(screen.queryByText(/Payouts content/)).toBeNull();
  });

  it("opens the Payouts tab from a deep link, with the paid view", () => {
    renderAt("/admin/finance?tab=payouts&view=paid");
    expect(screen.getByRole("radio", { name: "Payouts" })).toBeChecked();
    expect(screen.getByText("Payouts content: paid")).toBeVisible();
  });

  it("opens the Accounting tab from a link and from the tabs", () => {
    renderAt("/admin/finance?tab=accounting");
    expect(screen.getByRole("radio", { name: "Accounting" })).toBeChecked();
    expect(screen.getByText("Accounting content")).toBeVisible();
    expect(screen.queryByText("Overview content")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Overview" }));
    expect(screen.queryByText("Accounting content")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Accounting" }));
    expect(screen.getByTestId("url")).toHaveTextContent(
      "/admin/finance?tab=accounting"
    );
  });

  it("opens the Invoices tab", () => {
    renderAt("/admin/finance?tab=invoices");
    expect(screen.getByRole("radio", { name: "Invoices" })).toBeChecked();
    expect(screen.getByText("Invoices content")).toBeVisible();
    expect(screen.queryByText("Overview content")).toBeNull();
  });

  it("keeps the tab and view in the URL", () => {
    renderAt("/admin/finance");
    fireEvent.click(screen.getByRole("radio", { name: "Payouts" }));
    expect(screen.getByTestId("url")).toHaveTextContent(
      "/admin/finance?tab=payouts"
    );
    expect(screen.getByText("Payouts content: pending")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Toggle view" }));
    expect(screen.getByTestId("url")).toHaveTextContent(
      "/admin/finance?tab=payouts&view=paid"
    );
    fireEvent.click(screen.getByRole("button", { name: "Toggle view" }));
    expect(screen.getByTestId("url")).toHaveTextContent(
      "/admin/finance?tab=payouts"
    );

    fireEvent.click(screen.getByRole("radio", { name: "Overview" }));
    expect(screen.getByTestId("url").textContent).toBe("/admin/finance");
    expect(screen.getByText("Overview content")).toBeVisible();
  });
});
