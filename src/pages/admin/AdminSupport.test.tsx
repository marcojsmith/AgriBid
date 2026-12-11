import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";

import AdminSupport from "./AdminSupport";

vi.mock("@/components/admin/SupportTab", () => ({
  SupportTab: () => <p>Ticket queue</p>,
}));
vi.mock("@/components/admin/TransportQuotesTab", () => ({
  TransportQuotesTab: () => <p>Transport quote queue</p>,
}));

it("opens transport quotes from the Today link", () => {
  render(
    <MemoryRouter initialEntries={["/admin/support?view=transport"]}>
      <AdminSupport />
    </MemoryRouter>
  );
  expect(screen.getByRole("radio", { name: "Transport quotes" })).toBeChecked();
  expect(screen.getByText("Transport quote queue")).toBeVisible();
});

it("defaults to the Support inbox and preserves the transport view", () => {
  render(
    <MemoryRouter initialEntries={["/admin/support"]}>
      <AdminSupport />
    </MemoryRouter>
  );
  expect(screen.getByRole("heading", { name: "Support inbox" })).toBeVisible();
  expect(screen.getByText("Ticket queue")).toBeVisible();
  fireEvent.click(screen.getByRole("radio", { name: "Transport quotes" }));
  expect(screen.getByText("Transport quote queue")).toBeVisible();
  expect(screen.queryByText("Ticket queue")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Tickets" }));
  expect(screen.getByText("Ticket queue")).toBeVisible();
});
