import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import AdminAuctions from "./AdminAuctions";

const { readPage } = vi.hoisted(() => ({ readPage: vi.fn() }));
vi.mock("convex/react", () => ({ usePaginatedQuery: readPage }));
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

describe("admin sales list", () => {
  it("opens Draft sales from the Today link", () => {
    readPage.mockReturnValue({ status: "Exhausted", results: [] });
    render(
      <MemoryRouter initialEntries={["/admin/auctions?status=draft"]}>
        <AdminAuctions />
      </MemoryRouter>
    );
    expect(screen.getByRole("radio", { name: "Draft" })).toBeChecked();
    expect(screen.getByText("No draft sales.")).toBeVisible();
  });

  it("shows capped counts, next dates and links that open the builder", () => {
    readPage.mockReturnValue({
      status: "Exhausted",
      results: [
        {
          _id: "sale",
          title: "Equipment sale",
          status: "published",
          location: "Online",
          startTime: Date.UTC(2030, 11, 10, 7),
          endTime: Date.UTC(2030, 11, 12, 9),
          count: 100,
          capped: true,
        },
      ],
    });
    render(
      <MemoryRouter>
        <AdminAuctions />
      </MemoryRouter>
    );
    expect(
      screen.getByRole("link", { name: /Equipment sale/ })
    ).toHaveAttribute("href", "/admin/auctions/sale");
    expect(screen.getByText("100+ lots")).toBeVisible();
    expect(screen.getByText(/10 Dec, 09:00/)).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Closed" }));
    expect(readPage).toHaveBeenLastCalledWith(
      expect.anything(),
      { status: "closed" },
      { initialNumItems: 12 }
    );
  });

  it("shows an empty state and an inline creation entry point", () => {
    readPage.mockReturnValue({ status: "Exhausted", results: [] });
    render(
      <MemoryRouter>
        <AdminAuctions />
      </MemoryRouter>
    );
    expect(screen.getByText("No published sales.")).toBeVisible();
    expect(screen.getByRole("link", { name: "New sale" })).toHaveAttribute(
      "href",
      "/admin/auctions/new"
    );
  });

  it("uses an ellipsis while loading more sales", () => {
    readPage.mockReturnValue({ status: "LoadingMore", results: [] });
    render(
      <MemoryRouter>
        <AdminAuctions />
      </MemoryRouter>
    );
    expect(
      screen.getByRole("button", { name: "Loading\u2026" })
    ).toBeDisabled();
  });
});
