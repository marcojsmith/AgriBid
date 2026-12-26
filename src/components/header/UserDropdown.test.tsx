import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from "vitest";
import { BrowserRouter } from "react-router-dom";
import { useQuery } from "convex/react";
import { toast } from "sonner";

import { expectNoA11yViolations } from "@/test/axe";

import { UserDropdown } from "./UserDropdown";

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
  },
}));

vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
}));

vi.mock("convex/_generated/api", () => ({
  api: {
    messages: {
      getUnreadConversationCount: "messages:getUnreadConversationCount",
    },
    lotPayments: { getMyPaymentSummary: "lotPayments:getMyPaymentSummary" },
    registration: { getMyBidEligibility: "registration:getMyBidEligibility" },
  },
}));

interface DropdownMenuProps {
  children?: React.ReactNode;
  onClick?: () => void;
  className?: string;
}

// Mock Radix UI DropdownMenu to avoid Portal issues in tests
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: DropdownMenuProps) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: DropdownMenuProps) => (
    <div>{children}</div>
  ),
  DropdownMenuContent: ({ children }: DropdownMenuProps) => (
    <div data-testid="dropdown-content">{children}</div>
  ),
  DropdownMenuItem: ({ children, onClick, className }: DropdownMenuProps) => (
    <div onClick={onClick} className={className}>
      {children}
    </div>
  ),
  DropdownMenuLabel: ({ children }: DropdownMenuProps) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuRadioGroup: ({ children }: DropdownMenuProps) => (
    <div>{children}</div>
  ),
  DropdownMenuRadioItem: ({ children }: DropdownMenuProps) => (
    <div role="menuitemradio">{children}</div>
  ),
}));

describe("UserDropdown", () => {
  const defaultProps = {
    userData: { name: "John Doe", email: "john@example.com", id: "1" },
    isLoadingProfile: false,
    isVerified: true,
    kycStatus: "approved",
    role: "user",
    onSignOut: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (useQuery as Mock).mockReturnValue(0);
  });

  const renderWithRouter = (props = defaultProps) => {
    return render(
      <BrowserRouter>
        <UserDropdown {...props} />
      </BrowserRouter>
    );
  };

  it("has no accessibility violations with the phone menu sheet open", async () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn((query: string) =>
      Object.assign(original(query), { matches: true })
    );
    try {
      renderWithRouter();
      fireEvent.click(screen.getByRole("button"));
      await screen.findByRole("dialog");
      await expectNoA11yViolations({ page: true });
    } finally {
      window.matchMedia = original;
    }
  });

  it("renders user name and verified badge", () => {
    renderWithRouter();
    expect(screen.getByText("John Doe")).toBeInTheDocument();
    expect(screen.getByText("Verified")).toBeInTheDocument();
  });

  it("renders loading state", () => {
    renderWithRouter({ ...defaultProps, isLoadingProfile: true });
    expect(screen.getAllByText("Loading...").length).toBeGreaterThan(0);
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("renders unverified badge when not verified", () => {
    renderWithRouter({
      ...defaultProps,
      isVerified: false,
      kycStatus: "unverified",
    });
    expect(screen.getByText("Unverified")).toBeInTheDocument();
  });

  it("renders pending review badge when kyc is pending", () => {
    renderWithRouter({
      ...defaultProps,
      isVerified: false,
      kycStatus: "pending",
    });
    expect(screen.getByText("Pending Review")).toBeInTheDocument();
  });

  it("shows menu content (mocked directly)", () => {
    renderWithRouter();
    expect(screen.getByText("My bids")).toBeInTheDocument();
    expect(screen.getByText("Sign out")).toBeInTheDocument();
  });

  it("links to Help and My tickets", () => {
    renderWithRouter();
    expect(screen.getByRole("link", { name: "My tickets" })).toHaveAttribute(
      "href",
      "/support/tickets"
    );
    expect(screen.getByRole("link", { name: "Help" })).toHaveAttribute(
      "href",
      "/faq"
    );
    expect(
      screen.queryByRole("link", { name: "Messages" })
    ).not.toBeInTheDocument();
  });

  it("shows Admin link for admin role", () => {
    renderWithRouter({ ...defaultProps, role: "admin" });
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute(
      "href",
      "/admin"
    );
  });

  it("shows KYC prompt when unverified", () => {
    renderWithRouter({
      ...defaultProps,
      isVerified: false,
      kycStatus: "unverified",
    });
    expect(screen.getByText("Finish registration")).toBeInTheDocument();
  });

  it("keeps Finish registration while review is pending, linking to /register", () => {
    renderWithRouter({
      ...defaultProps,
      isVerified: false,
      kycStatus: "pending",
    });
    expect(
      screen.getByRole("link", { name: /Finish registration/ })
    ).toHaveAttribute("href", "/register");
    expect(screen.queryByText(/Complete KYC/i)).toBeNull();
  });

  it("hides Finish registration once verified", () => {
    renderWithRouter();
    expect(screen.queryByText("Finish registration")).toBeNull();
  });

  it("shows the user's initials on the avatar", () => {
    renderWithRouter({
      ...defaultProps,
      userData: { ...defaultProps.userData, name: "Thandi Naidoo" },
    });
    const avatar = document.querySelector('[data-slot="avatar"]');
    expect(avatar).toHaveTextContent("TN");
    expect(avatar).toHaveClass("bg-primary", "text-primary-foreground");
  });

  it("falls back to the email's first letter, then to the icon", () => {
    const { unmount } = renderWithRouter({
      ...defaultProps,
      userData: { ...defaultProps.userData, name: "" },
    });
    expect(document.querySelector('[data-slot="avatar"]')).toHaveTextContent(
      "J"
    );
    unmount();
    renderWithRouter({
      ...defaultProps,
      userData: { id: "1", name: "", email: "" },
    });
    const avatar = document.querySelector('[data-slot="avatar"]');
    expect(avatar).toHaveTextContent("");
    expect(avatar?.querySelector("svg")).not.toBeNull();
  });

  it("calls onSignOut when Sign Out is clicked", () => {
    const onSignOut = vi.fn().mockResolvedValue(undefined);
    renderWithRouter({ ...defaultProps, onSignOut });

    const signOutButton = screen.getByText("Sign out");
    fireEvent.click(signOutButton);

    expect(onSignOut).toHaveBeenCalled();
  });

  it("renders default name when user name is missing", () => {
    renderWithRouter({
      ...defaultProps,
      userData: { ...defaultProps.userData, name: "" },
    });
    expect(screen.getByText("User")).toBeInTheDocument();
  });

  it("shows error toast if sign out fails", async () => {
    const onSignOut = vi.fn().mockRejectedValue(new Error("Failed"));
    renderWithRouter({ ...defaultProps, onSignOut });

    const signOutButton = screen.getByText("Sign out");
    fireEvent.click(signOutButton);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("Sign out failed")
      );
    });
  });
});

describe("UserDropdown links", () => {
  const props = {
    userData: { name: "John Doe", email: "john@example.com", id: "1" },
    isLoadingProfile: false,
    isVerified: true,
    kycStatus: "approved",
    role: "buyer",
    onSignOut: vi.fn().mockResolvedValue(undefined),
  };
  const renderIt = (over: Partial<typeof props> = {}) =>
    render(
      <BrowserRouter>
        <UserDropdown {...props} {...over} />
      </BrowserRouter>
    );

  beforeEach(() => {
    vi.clearAllMocks();
    (useQuery as Mock).mockReturnValue(0);
  });

  it("follows the menu frame and drops Public Profile and Settings", () => {
    renderIt();
    const hrefs = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual([
      "/auctions",
      "/dashboard/bids",
      "/dashboard/bids?tab=watching",
      "/account",
      "/faq",
      "/support/tickets",
    ]);
    expect(screen.queryByText(/Public Profile/)).toBeNull();
    expect(screen.queryByText(/Settings/)).toBeNull();
  });

  it.each([
    ["/dashboard/bids?tab=watching", "Watching", "My bids"],
    ["/dashboard/bids?tab=won", "My bids", "Watching"],
    ["/dashboard/bids", "My bids", "Watching"],
  ])("highlights only the link for %s", (url, active, other) => {
    window.history.pushState({}, "", url);
    renderIt();
    expect(screen.getByRole("link", { name: active })).toHaveClass(
      "text-primary"
    );
    expect(screen.getByRole("link", { name: other })).not.toHaveClass(
      "text-primary"
    );
    window.history.pushState({}, "", "/");
  });

  it("offers the theme choice in the desktop menu", () => {
    renderIt();
    expect(
      screen.getAllByRole("menuitemradio").map((item) => item.textContent)
    ).toEqual(["Device", "Light", "Dark"]);
  });

  it("shows My listings for sellers", () => {
    renderIt({ role: "seller" });
    expect(screen.getByRole("link", { name: "My listings" })).toHaveAttribute(
      "href",
      "/dashboard/listings"
    );
  });

  it("badges My bids with the number of lots to pay", () => {
    (useQuery as Mock).mockImplementation((ref: string) =>
      ref === "lotPayments:getMyPaymentSummary" ? { awaitingCount: 2 } : 0
    );
    renderIt();
    expect(
      screen.getByRole("link", { name: "My bids, 2 to pay" })
    ).toBeInTheDocument();
  });
});

describe("UserDropdown on a phone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useQuery as Mock).mockImplementation((ref: string) =>
      ref === "registration:getMyBidEligibility" ? { kind: "ok" } : 0
    );
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens a sheet from the avatar with the links and Sign out", async () => {
    const onSignOut = vi.fn().mockResolvedValue(undefined);
    render(
      <BrowserRouter>
        <UserDropdown
          userData={{ name: "Thandi Naidoo", email: "t@x.za", _id: "1" }}
          isLoadingProfile={false}
          isVerified={false}
          kycStatus="unverified"
          role="buyer"
          onSignOut={onSignOut}
        />
      </BrowserRouter>
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("You can bid")).toBeInTheDocument();
    expect(
      screen.getByRole("radiogroup", { name: "Theme" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Finish registration/ })
    ).toHaveAttribute("href", "/register");
    expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute(
      "href",
      "/account"
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(onSignOut).toHaveBeenCalled();
  });

  it("closes the sheet when the link for the current page is tapped", async () => {
    window.history.pushState({}, "", "/account");
    render(
      <BrowserRouter>
        <UserDropdown
          userData={{ name: "Thandi Naidoo", email: "t@x.za", _id: "1" }}
          isLoadingProfile={false}
          isVerified={false}
          kycStatus="unverified"
          role="buyer"
          onSignOut={vi.fn()}
        />
      </BrowserRouter>
    );
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(await screen.findByRole("link", { name: "Account" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(
      await screen.findByRole("link", { name: /Finish registration/ })
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    window.history.pushState({}, "", "/");
  });
});
