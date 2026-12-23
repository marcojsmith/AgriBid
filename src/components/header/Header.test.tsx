import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { useQuery } from "convex/react";
import { toast } from "sonner";
import { useClerk } from "@clerk/clerk-react";

import { expectNoA11yViolations } from "@/test/axe";
import { UserProfileProvider } from "@/contexts/UserProfileContext";

import { Header } from "./Header";

// Whether the mocked Convex auth boundary treats the visitor as signed in.
const auth = vi.hoisted(() => ({ signedIn: true }));
// The business details the mocked branding context returns.
const brand = vi.hoisted(() => ({
  businessInfo: undefined as { telephone: string | null } | undefined,
}));

// Mock convex/react
vi.mock("convex/react", () => ({
  Authenticated: ({ children }: React.PropsWithChildren) =>
    auth.signedIn ? <div data-testid="authenticated">{children}</div> : null,
  Unauthenticated: ({ children }: React.PropsWithChildren) =>
    auth.signedIn ? null : <div data-testid="unauthenticated">{children}</div>,
  useQuery: vi.fn(),
}));

// Mock Clerk
vi.mock("@clerk/clerk-react", () => ({
  useClerk: vi.fn(),
}));

// Mock sonner
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock child components
vi.mock("./SearchBar", () => ({
  SearchBar: ({ id, onSearch }: { id: string; onSearch?: () => void }) => (
    <div data-testid={`search-${id}`}>
      <button type="button" onClick={onSearch}>
        Run search
      </button>
    </div>
  ),
}));

vi.mock("./UserDropdown", () => ({
  UserDropdown: ({ onSignOut }: { onSignOut: () => void }) => (
    <div data-testid="user-dropdown">
      <button onClick={onSignOut}>Sign Out</button>
    </div>
  ),
}));

vi.mock("@/components/NotificationDropdown", () => ({
  NotificationDropdown: () => (
    <div data-testid="notifications">Notifications</div>
  ),
}));

vi.mock("@/hooks/useBranding", () => ({
  useBranding: () => ({
    appName: "AgriBid",
    businessInfo: brand.businessInfo,
  }),
}));

describe("Header", () => {
  const mockSignOut = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    auth.signedIn = true;
    brand.businessInfo = undefined;
    (useClerk as Mock).mockReturnValue({ signOut: mockSignOut });
    (useQuery as Mock).mockReturnValue({
      profile: {
        userId: "u1",
        role: "buyer",
        isVerified: true,
        kycStatus: "approved",
      },
    });
  });

  // Header reads the profile from UserProfileContext, which the layout
  // provides at runtime; the provider keeps the mocked query in charge.
  const renderHeader = (path = "/") => {
    window.history.pushState({}, "Test page", path);
    return render(
      <BrowserRouter>
        <UserProfileProvider>
          <Header />
        </UserProfileProvider>
      </BrowserRouter>
    );
  };

  it("renders brand name and navigation links", () => {
    renderHeader();
    expect(screen.getByText("AgriBid")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Sales" })).toHaveAttribute(
      "href",
      "/auctions"
    );
    expect(
      within(nav).getByRole("link", { name: "Sell equipment" })
    ).toHaveAttribute("href", "/sell");
    expect(within(nav).getByRole("link", { name: "Help" })).toHaveAttribute(
      "href",
      "/faq"
    );
    expect(within(nav).queryByText("About")).toBeNull();
  });

  it("shows the compact admin header on the Lots route", () => {
    renderHeader("/admin/lots?review=lot");
    expect(screen.getByText("Admin")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /View marketplace/ })
    ).toHaveAttribute("href", "/");
    expect(
      screen.queryByRole("navigation", { name: "Main navigation" })
    ).toBeNull();
  });

  it("gives the compact admin Lots header the notification bell", () => {
    renderHeader("/admin/lots?review=lot");
    expect(screen.getByTestId("notifications")).toBeInTheDocument();
  });

  it.each(["?view=all", "?lotId=lot"])(
    "keeps the marketplace header for inventory %s",
    (search) => {
      renderHeader(`/admin/lots${search}`);
      expect(
        screen.getByRole("navigation", { name: "Main navigation" })
      ).toBeInTheDocument();
    }
  );

  it("handles successful sign out", async () => {
    mockSignOut.mockResolvedValue(undefined);
    renderHeader();

    // Trigger sign out from mock UserDropdown
    await act(() => {
      fireEvent.click(screen.getByText("Sign Out"));
      return Promise.resolve();
    });

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledWith({ redirectUrl: "/" });
      expect(toast.success).toHaveBeenCalledWith("Signed out successfully");
    });
  });

  it("handles sign out failure", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
      // intentional no-op: suppress expected sign-out failure logging
    });
    mockSignOut.mockRejectedValue(new Error("Fail"));
    renderHeader();

    await act(() => {
      fireEvent.click(screen.getByText("Sign Out"));
      return Promise.resolve();
    });

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to sign out. Please try again."
      );
      expect(consoleSpy).toHaveBeenCalled();
    });
    consoleSpy.mockRestore();
  });

  it("marks the current page in the navigation", () => {
    renderHeader("/auctions");
    const link = screen.getByRole("link", { name: "Sales" });
    expect(link).toHaveAttribute("aria-current", "page");
    expect(link).toHaveClass("text-foreground");
    expect(screen.getByRole("link", { name: "Help" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("renders loading profile state", () => {
    (useQuery as Mock).mockReturnValue(undefined);
    renderHeader();
    // Header should still render the brand name
    expect(screen.getByText("AgriBid")).toBeInTheDocument();
  });

  it("signed in: shows the account menu and My bids, but no Sign in or Register", () => {
    renderHeader();
    expect(screen.getByTestId("user-dropdown")).toBeInTheDocument();
    expect(screen.getByTestId("notifications")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My bids" })).toHaveAttribute(
      "href",
      "/dashboard/bids"
    );
    expect(screen.queryByText(/Sign in/i)).toBeNull();
    expect(screen.queryByText(/Register/i)).toBeNull();
    expect(screen.queryByText(/Login/i)).toBeNull();
  });

  it("fits a 360 px phone: the header's My bids link waits for 400 px, the account menu keeps it", () => {
    renderHeader();
    const link = screen.getByRole("link", { name: "My bids" });
    expect(link).toHaveClass("hidden", "min-[400px]:inline-flex");
    expect(link).not.toHaveClass("inline-flex");
  });

  it("signed out: shows Sign in and Register to bid", () => {
    auth.signedIn = false;
    renderHeader();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?callbackUrl=%2F"
    );
    expect(
      screen.getByRole("link", { name: "Register to bid" })
    ).toHaveAttribute("href", "/sign-up");
    expect(screen.queryByRole("link", { name: "My bids" })).toBeNull();
    expect(screen.queryByTestId("user-dropdown")).toBeNull();
  });

  it.each([
    ["/faq?token=x#private-fragment", "/login?callbackUrl=%2Ffaq"],
    [
      "/auction/lot-1?token=x&bid=next&other=y#private",
      "/login?callbackUrl=%2Fauction%2Flot-1%3Fbid%3Dnext",
    ],
    [
      "/auction/lot-1?bid=other&token=x",
      "/login?callbackUrl=%2Fauction%2Flot-1",
    ],
    ["/faq?bid=next", "/login?callbackUrl=%2Ffaq"],
    ["/login?callbackUrl=%2Ffaq", "/login?callbackUrl=%2Ffaq"],
    ["/sign-up?callbackUrl=%2Ffaq", "/login?callbackUrl=%2Ffaq"],
    [
      "/auction/abc/?bid=next",
      "/login?callbackUrl=%2Fauction%2Fabc%2F%3Fbid%3Dnext",
    ],
    [
      "/Auction/abc?bid=next",
      "/login?callbackUrl=%2FAuction%2Fabc%3Fbid%3Dnext",
    ],
    [
      "/%61uction/abc?bid=next",
      "/login?callbackUrl=%2F%2561uction%2Fabc%3Fbid%3Dnext",
    ],
    ["/login/?callbackUrl=%2Ffaq", "/login?callbackUrl=%2Ffaq"],
    ["/LOGIN?callbackUrl=%2Ffaq", "/login?callbackUrl=%2Ffaq"],
    ["/%6Cogin?callbackUrl=%2Ffaq", "/login?callbackUrl=%2Ffaq"],
    ["/sign-up/?callbackUrl=%2Ffaq", "/login?callbackUrl=%2Ffaq"],
    ["/login", "/login"],
    ["/sign-up?callbackUrl=https%3A%2F%2Fevil.com", "/login"],
    ["/login?callbackUrl=%2F%2Fevil.com", "/login"],
  ])("sanitises the header return path from %s", (path, href) => {
    auth.signedIn = false;
    renderHeader(path);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      href
    );
    expect(
      screen.getByRole("link", { name: "Register to bid" })
    ).toHaveAttribute("href", href.replace("/login", "/sign-up"));
  });

  it("leaves selling to the menu, so buyers are not met by it", () => {
    renderHeader();
    expect(screen.queryByRole("link", { name: "Sell" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(
      within(screen.getByRole("navigation", { name: "Menu" })).getByRole(
        "link",
        { name: "Sell equipment" }
      )
    ).toHaveAttribute("href", "/sell");
  });

  it("shows the call icon only when a phone number is set", () => {
    renderHeader();
    expect(screen.queryByRole("link", { name: /^Call / })).toBeNull();
  });

  it("links the call icon to the configured phone number", () => {
    brand.businessInfo = { telephone: "083 7 000 000" };
    renderHeader();
    expect(
      screen.getByRole("link", { name: "Call 083 7 000 000" })
    ).toHaveAttribute("href", "tel:0837000000");
  });

  it("has no accessibility violations with the phone menu open", async () => {
    renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    await expectNoA11yViolations();
  });

  it("keeps the desktop search field and hides the menu until the button is pressed", () => {
    renderHeader();
    expect(screen.getByTestId("search-search-desktop")).toBeInTheDocument();
    expect(screen.queryByTestId("search-search-mobile")).toBeNull();

    const toggle = screen.getByRole("button", { name: "Open menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);

    expect(screen.getByTestId("search-search-mobile")).toBeInTheDocument();
    const menu = screen.getByRole("navigation", { name: "Menu" });
    expect(within(menu).getByRole("link", { name: "Help" })).toHaveAttribute(
      "href",
      "/faq"
    );
    expect(screen.getByRole("button", { name: "Close menu" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );

    fireEvent.click(screen.getByRole("button", { name: "Close menu" }));
    expect(screen.queryByTestId("search-search-mobile")).toBeNull();
  });

  it("closes the menu on Escape and returns focus to the menu button", () => {
    renderHeader();
    const toggle = screen.getByRole("button", { name: "Open menu" });
    fireEvent.click(toggle);
    const link = within(
      screen.getByRole("navigation", { name: "Menu" })
    ).getByRole("link", { name: "Help" });
    link.focus();
    fireEvent.keyDown(link, { key: "Escape" });
    expect(screen.queryByRole("navigation", { name: "Menu" })).toBeNull();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
  });

  it("keeps the menu open for other keys and for an Escape already handled", () => {
    renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.keyDown(document.body, { key: "Enter" });
    // A popover or sheet above the menu claims its own Escape.
    const handled = new KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    });
    handled.preventDefault();
    act(() => {
      document.dispatchEvent(handled);
    });
    expect(screen.getByRole("navigation", { name: "Menu" })).toBeVisible();
  });

  it("leaves Escape to a field with text, and to fields outside the menu", () => {
    renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const inside = document.createElement("input");
    inside.value = "John Deere";
    document.getElementById("mobile-menu")?.append(inside);
    fireEvent.keyDown(inside, { key: "Escape" });
    const outside = document.createElement("input");
    document.body.append(outside);
    fireEvent.keyDown(outside, { key: "Escape" });
    expect(screen.getByRole("navigation", { name: "Menu" })).toBeVisible();

    inside.value = "";
    fireEvent.keyDown(inside, { key: "Escape" });
    expect(screen.queryByRole("navigation", { name: "Menu" })).toBeNull();
    outside.remove();
  });

  it("closes the menu when the route changes", () => {
    renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByRole("navigation", { name: "Menu" })).toBeVisible();
    act(() => {
      window.history.pushState({}, "", "/auctions");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.queryByRole("navigation", { name: "Menu" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open menu" })).toBeVisible();
  });

  it("closes the menu after a search is submitted or a link is followed", () => {
    renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(
      within(screen.getByTestId("search-search-mobile")).getByText("Run search")
    );
    expect(screen.queryByTestId("search-search-mobile")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Menu" })).getByRole(
        "link",
        { name: "Help" }
      )
    );
    expect(screen.queryByRole("navigation", { name: "Menu" })).toBeNull();
  });
});
