import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { BrowserRouter } from "react-router-dom";

import { expectNoA11yViolations } from "@/test/axe";

import { AdminLayout } from "./AdminLayout";

const { mockLocationRef } = vi.hoisted(() => {
  return {
    mockLocationRef: {
      current: { pathname: "/admin", search: "", hash: "", state: null },
    },
  };
});

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useLocation: () => mockLocationRef.current,
  };
});

const renderWithRouter = (ui: React.ReactElement) => {
  return render(<BrowserRouter>{ui}</BrowserRouter>);
};

describe("AdminLayout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLocationRef.current = {
      pathname: "/admin",
      search: "",
      hash: "",
      state: null,
    };
    window.localStorage.clear();
  });

  it("has no accessibility violations with the phone menu open", async () => {
    renderWithRouter(
      <AdminLayout title="Today">
        <div>Test Content</div>
      </AdminLayout>
    );
    await expectNoA11yViolations({ page: true });
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    // The drawer only shows below `lg`, where CSS hides the sidebar. jsdom
    // applies no CSS, so hide it here or axe sees the menu twice.
    const sidebar = document.querySelector("aside");
    if (sidebar) sidebar.hidden = true;
    await expectNoA11yViolations({ page: true });
  });

  it("renders default title and subtitle", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.getByText("Admin Dashboard")).toBeInTheDocument();
    expect(
      screen.getByText("Global Marketplace Oversight")
    ).toBeInTheDocument();
  });

  it("renders custom title and subtitle", () => {
    renderWithRouter(
      <AdminLayout title="Custom Title" subtitle="Custom Subtitle">
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.getByText("Custom Title")).toBeInTheDocument();
    expect(screen.getByText("Custom Subtitle")).toBeInTheDocument();
  });

  it("renders children content", () => {
    renderWithRouter(
      <AdminLayout>
        <div data-testid="children">Test Content</div>
      </AdminLayout>
    );
    expect(screen.getByTestId("children")).toBeInTheDocument();
  });

  it("renders sidebar navigation links", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    const nav = screen.getByRole("navigation", { name: "Admin" });
    expect(nav).toBeInTheDocument();
    expect(screen.getAllByRole("link").length).toBeGreaterThan(0);
  });

  it("renders no KPI strip", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.queryByText("Online Users")).not.toBeInTheDocument();
    expect(screen.queryByText("Growth")).not.toBeInTheDocument();
  });

  it("shows Today and the five groups as buttons with aria-expanded", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.getByRole("link", { name: "Today" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    for (const label of [
      "Lots and sales",
      "Money",
      "People",
      "Content",
      "System",
    ]) {
      expect(screen.getByRole("button", { name: label })).toHaveAttribute(
        "aria-expanded",
        "false"
      );
    }
  });

  it("expands a group in place and collapses the previous one", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    const money = screen.getByRole("button", { name: "Money" });
    fireEvent.click(money);
    expect(money).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Payouts" })).toBeVisible();
    const people = screen.getByRole("button", { name: "People" });
    fireEvent.click(people);
    expect(money).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Payouts" })).toBeNull();
    expect(screen.getByRole("link", { name: "Seller bios" })).toBeVisible();
  });

  it("restores the last expanded group on Today", () => {
    window.localStorage.setItem("agribid.admin.navGroup", "content");
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.getByRole("button", { name: "Content" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  it("opens the page's group and highlights its link", () => {
    mockLocationRef.current = {
      pathname: "/admin/audit",
      search: "",
      hash: "",
      state: null,
    };
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(screen.getByRole("link", { name: "Audit log" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("link", { name: "Today" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("links back to the marketplace", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(
      screen.getByRole("link", { name: "View marketplace" })
    ).toHaveAttribute("href", "/");
  });

  it("renders Announce button when onAnnounce callback is provided", () => {
    const onAnnounce = vi.fn();
    renderWithRouter(
      <AdminLayout onAnnounce={onAnnounce}>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.getByText("Announce")).toBeInTheDocument();
  });

  it("does not render Announce button when onAnnounce is not provided", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.queryByText("Announce")).not.toBeInTheDocument();
  });

  it("highlights active navigation item based on current path", () => {
    mockLocationRef.current = {
      pathname: "/admin/users",
      search: "",
      hash: "",
      state: null,
    };
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    const usersLink = screen.getByRole("link", {
      name: "Users and verification",
    });
    expect(usersLink).toHaveAttribute("aria-current", "page");
    expect(usersLink).toHaveClass("bg-primary", "text-primary-foreground");
  });

  it("links Payouts to the Finance payouts tab and highlights only it there", () => {
    mockLocationRef.current = {
      pathname: "/admin/finance",
      search: "?tab=payouts&view=paid",
      hash: "",
      state: null,
    };
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    const links = screen.getAllByRole("link");
    const payouts = links.find(
      (link) => link.getAttribute("href") === "/admin/finance?tab=payouts"
    );
    const finance = links.find(
      (link) => link.getAttribute("href") === "/admin/finance"
    );
    expect(payouts).toHaveTextContent("Payouts");
    expect(payouts).toHaveAttribute("aria-current", "page");
    expect(finance).not.toHaveAttribute("aria-current");
  });

  it("highlights Finance, not Payouts, on the overview", () => {
    mockLocationRef.current = {
      pathname: "/admin/finance",
      search: "",
      hash: "",
      state: null,
    };
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    const links = screen.getAllByRole("link");
    expect(
      links.find((link) => link.getAttribute("href") === "/admin/finance")
    ).toHaveAttribute("aria-current", "page");
    expect(
      links.find(
        (link) => link.getAttribute("href") === "/admin/finance?tab=payouts"
      )
    ).not.toHaveAttribute("aria-current");
  });

  it("highlights Today when at /admin/dashboard", () => {
    mockLocationRef.current = {
      pathname: "/admin/dashboard",
      search: "",
      hash: "",
      state: null,
    };
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(screen.getByRole("link", { name: "Today" })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });

  it("does not show the mobile nav drawer by default", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    expect(
      screen.queryByTestId("admin-mobile-nav-overlay")
    ).not.toBeInTheDocument();
  });

  it("opens the mobile nav drawer when the menu button is clicked", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(screen.getByTestId("admin-mobile-nav-overlay")).toBeInTheDocument();
  });

  it("closes the mobile nav drawer when the close button is clicked", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    const overlay = screen.getByTestId("admin-mobile-nav-overlay");
    fireEvent.click(
      within(overlay).getByRole("button", { name: "Close navigation" })
    );
    expect(
      screen.queryByTestId("admin-mobile-nav-overlay")
    ).not.toBeInTheDocument();
  });

  it("closes the mobile nav drawer when a nav link is clicked", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    const overlay = screen.getByTestId("admin-mobile-nav-overlay");
    const { getByRole } = within(overlay);
    fireEvent.click(getByRole("button", { name: "Lots and sales" }));
    fireEvent.click(getByRole("link", { name: "Moderation" }));
    expect(
      screen.queryByTestId("admin-mobile-nav-overlay")
    ).not.toBeInTheDocument();
  });

  it("closes the mobile nav drawer when the overlay backdrop is clicked", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Close navigation overlay" })
    );
    expect(
      screen.queryByTestId("admin-mobile-nav-overlay")
    ).not.toBeInTheDocument();
  });

  it("closes the mobile nav drawer on Escape", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(screen.getByTestId("admin-mobile-nav-overlay")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(
      screen.queryByTestId("admin-mobile-nav-overlay")
    ).not.toBeInTheDocument();
  });

  it("returns focus to the menu button when Escape closes the drawer", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    const menuButton = screen.getByRole("button", { name: "Open navigation" });
    menuButton.focus();
    fireEvent.click(menuButton);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(menuButton).toHaveFocus();
  });

  it("claims Escape before other listeners, so only the drawer closes", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    const claimed: boolean[] = [];
    const under = (event: KeyboardEvent) => {
      claimed.push(event.defaultPrevented);
    };
    // Added before the drawer opens, like the header menu's listener.
    document.addEventListener("keydown", under);
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    document.removeEventListener("keydown", under);
    expect(claimed).toEqual([true]);
  });

  it("ignores other keys while the drawer is open", () => {
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

    fireEvent.keyDown(document, { key: "Enter" });

    expect(screen.getByTestId("admin-mobile-nav-overlay")).toBeInTheDocument();
  });

  it("stops listening for Escape once the drawer is closed", () => {
    const removeSpy = vi.spyOn(document, "removeEventListener");
    renderWithRouter(
      <AdminLayout>
        <div>Test Content</div>
      </AdminLayout>
    );
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    fireEvent.click(screen.getByRole("button", { name: "Close navigation" }));

    expect(removeSpy).toHaveBeenCalledWith("keydown", expect.any(Function));
  });
});
