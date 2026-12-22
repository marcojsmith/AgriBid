import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { useQuery, useMutation } from "convex/react";
import { toast } from "sonner";
import { MemoryRouter, useNavigate } from "react-router-dom";

import { expectNoA11yViolations } from "@/test/axe";
import { useMediaQuery } from "@/hooks/useMediaQuery";

import { NotificationDropdown } from "./NotificationDropdown";

/**
 * Renders the bell inside a router, which its "See all" link needs.
 *
 * @returns The render result
 */
function renderBell() {
  return render(
    <MemoryRouter>
      <NotificationDropdown />
    </MemoryRouter>
  );
}

vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("convex/_generated/api", () => ({
  api: {
    notifications: {
      listInbox: "notifications:listInbox",
      getUnreadCount: "notifications:getUnreadCount",
      getMyNotifications: "notifications:getMyNotifications",
      getNotificationArchive: "notifications:getNotificationArchive",
      markAsRead: "notifications:markAsRead",
      markAllRead: "notifications:markAllRead",
    },
  },
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: vi.fn() };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: vi.fn(() => true),
}));

/**
 * A minimal inbox row for the bell; only the fields the bell reads.
 *
 * @param overrides - Fields to replace on the default row
 * @returns The row, shaped like one `listInbox` returns
 */
function row(overrides: Record<string, unknown> = {}) {
  return {
    _id: `n-${String(Math.random())}`,
    _creationTime: 1,
    recipientId: "user-1",
    type: "info",
    title: "You were outbid",
    message: "Your bid was R 100",
    link: "/auction/1",
    isRead: false,
    createdAt: Date.now(),
    resolution: "current",
    card: { title: "John Deere 8370RT" },
    action: { label: "Bid again", href: "/auction/1" },
    ...overrides,
  };
}

interface Setup {
  inbox?: unknown;
  unread?: { count: number; capped: boolean } | undefined;
}

/**
 * Wires the Convex hooks: the inbox and unread count as given, and mutation
 * spies returned by name.
 *
 * @param setup - The inbox and unread values
 * @returns The mutation spies
 */
function wire(setup: Setup) {
  const markAsRead = vi.fn().mockResolvedValue(null);
  const markAllRead = vi.fn().mockResolvedValue(null);
  (useQuery as unknown as Mock).mockImplementation((ref: unknown) => {
    if (ref === "notifications:listInbox") return setup.inbox;
    if (ref === "notifications:getUnreadCount") return setup.unread;
    return undefined;
  });
  (useMutation as unknown as Mock).mockImplementation((ref: unknown) =>
    ref === "notifications:markAllRead" ? markAllRead : markAsRead
  );
  return { markAsRead, markAllRead };
}

/**
 * Opens the bell.
 *
 * @returns The trigger button
 */
function openBell() {
  const trigger = screen.getByRole("button", { name: /^Notifications/ });
  fireEvent.click(trigger);
  return trigger;
}

describe("NotificationDropdown", () => {
  const navigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (useNavigate as unknown as Mock).mockReturnValue(navigate);
    (useMediaQuery as unknown as Mock).mockReturnValue(true);
  });

  it("has no accessibility violations open, popover and phone sheet", async () => {
    wire({
      inbox: { page: [row()], isDone: true, continueCursor: "" },
      unread: { count: 1, capped: false },
    });
    const view = renderBell();
    openBell();
    await expectNoA11yViolations({ page: true });
    view.unmount();

    (useMediaQuery as unknown as Mock).mockReturnValue(false);
    renderBell();
    openBell();
    await expectNoA11yViolations({ page: true });
  });

  it("asks for the five newest inbox rows across all filters", () => {
    wire({
      inbox: { page: [], isDone: true, continueCursor: "" },
      unread: { count: 0, capped: false },
    });
    renderBell();
    expect(useQuery).toHaveBeenCalledWith("notifications:listInbox", {
      filter: "all",
      paginationOpts: { numItems: 5, cursor: null },
    });
    expect(useQuery).toHaveBeenCalledWith("notifications:getUnreadCount", {});
  });

  it("never calls the legacy notification queries", () => {
    wire({
      inbox: { page: [], isDone: true, continueCursor: "" },
      unread: { count: 0, capped: false },
    });
    renderBell();
    const refs = (useQuery as unknown as Mock).mock.calls.map(
      (call: unknown[]) => call[0]
    );
    expect(refs).not.toContain("notifications:getMyNotifications");
    expect(refs).not.toContain("notifications:getNotificationArchive");
  });

  it("gives the bell a 44 px touch target", () => {
    wire({
      inbox: { page: [], isDone: true, continueCursor: "" },
      unread: { count: 0, capped: false },
    });
    renderBell();
    const bell = screen.getByRole("button", { name: "Notifications" });
    expect(bell).toHaveClass("h-11", "w-11");
    expect(bell).not.toHaveClass("h-10");
  });

  it.each([
    [0, false, null, "Notifications"],
    [1, false, "1", "Notifications, 1 unread"],
    [12, false, "12", "Notifications, 12 unread"],
    [99, true, "99+", "Notifications, 99+ unread"],
  ])(
    "shows the badge for count %i (capped %s) as %s",
    (count, capped, badge, name) => {
      wire({
        inbox: { page: [], isDone: true, continueCursor: "" },
        unread: { count, capped },
      });
      const { container } = renderBell();
      const trigger = screen.getByRole("button", { name });
      expect(trigger).toBeInTheDocument();
      const pill = container.querySelector('[data-slot="unread-badge"]');
      if (badge === null) {
        expect(pill).toBeNull();
      } else {
        expect(pill).toHaveTextContent(badge);
      }
    }
  );

  it("shows Mark all as read only with unread items and calls it once", async () => {
    const { markAllRead } = wire({
      inbox: { page: [row()], isDone: true, continueCursor: "" },
      unread: { count: 3, capped: false },
    });
    renderBell();
    openBell();
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => {
      expect(markAllRead).toHaveBeenCalledTimes(1);
    });
    expect(toast.success).toHaveBeenCalledWith(
      "All notifications marked as read"
    );
  });

  it("hides Mark all as read when nothing is unread", () => {
    wire({
      inbox: {
        page: [row({ isRead: true })],
        isDone: true,
        continueCursor: "",
      },
      unread: { count: 0, capped: false },
    });
    renderBell();
    openBell();
    expect(
      screen.queryByRole("button", { name: "Mark all as read" })
    ).toBeNull();
  });

  it("links See all to the inbox", () => {
    wire({
      inbox: { page: [row()], isDone: true, continueCursor: "" },
      unread: { count: 1, capped: false },
    });
    renderBell();
    openBell();
    expect(screen.getByRole("link", { name: "See all" })).toHaveAttribute(
      "href",
      "/notifications"
    );
  });

  it("draws exactly one filled action across the five rows", () => {
    wire({
      inbox: {
        page: [
          row({
            action: { label: "Pay now", href: "/dashboard/bids" },
            kind: "lotWon",
          }),
          row({ kind: "outbid" }),
          row({ action: { label: "View listing", href: "/x" } }),
        ],
        isDone: true,
        continueCursor: "",
      },
      unread: { count: 3, capped: false },
    });
    renderBell();
    openBell();
    const filled = document.querySelectorAll('[data-emphasis="filled"]');
    expect(filled).toHaveLength(1);
    expect(filled[0]).toHaveTextContent("Pay now");
  });

  it("opens a row at its action href after marking it read", async () => {
    const { markAsRead } = wire({
      inbox: {
        page: [
          row({
            _id: "n-open",
            action: { label: "Pay now", href: "/dashboard/bids" },
          }),
        ],
        isDone: true,
        continueCursor: "",
      },
      unread: { count: 1, capped: false },
    });
    renderBell();
    openBell();
    fireEvent.click(screen.getByRole("button", { name: /^You were outbid/ }));
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith("/dashboard/bids");
    });
    expect(markAsRead).toHaveBeenCalledWith({ notificationId: "n-open" });
  });

  it("shows a row without a target by its link", async () => {
    wire({
      inbox: {
        page: [
          row({
            action: undefined,
            link: "/legacy/1",
            resolution: "none",
            kind: undefined,
          }),
        ],
        isDone: true,
        continueCursor: "",
      },
      unread: { count: 1, capped: false },
    });
    renderBell();
    openBell();
    fireEvent.click(screen.getByRole("button", { name: /^You were outbid/ }));
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith("/legacy/1");
    });
  });

  it("does not navigate for a withdrawn row", async () => {
    const { markAsRead } = wire({
      inbox: {
        page: [
          row({
            resolution: "withdrawn",
            action: undefined,
            link: undefined,
            _id: "n-w",
          }),
        ],
        isDone: true,
        continueCursor: "",
      },
      unread: { count: 1, capped: false },
    });
    renderBell();
    openBell();
    fireEvent.click(
      screen.getByRole("button", { name: /^Notice unavailable/ })
    );
    await waitFor(() => {
      expect(markAsRead).toHaveBeenCalledWith({ notificationId: "n-w" });
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("uses a popover on desktop", () => {
    wire({
      inbox: { page: [row()], isDone: true, continueCursor: "" },
      unread: { count: 1, capped: false },
    });
    renderBell();
    openBell();
    expect(
      document.querySelector('[data-slot="popover-content"]')
    ).not.toBeNull();
    expect(
      document.querySelector('[data-slot="bottom-sheet-overlay"]')
    ).toBeNull();
  });

  it("uses the bottom sheet on a phone", () => {
    (useMediaQuery as unknown as Mock).mockReturnValue(false);
    wire({
      inbox: { page: [row()], isDone: true, continueCursor: "" },
      unread: { count: 1, capped: false },
    });
    renderBell();
    openBell();
    expect(
      document.querySelector('[data-slot="bottom-sheet-overlay"]')
    ).not.toBeNull();
    expect(document.querySelector('[data-slot="popover-content"]')).toBeNull();
  });

  it("shows a syncing line while loading and the caught-up line when empty", () => {
    wire({ inbox: undefined, unread: undefined });
    const { unmount } = renderBell();
    openBell();
    expect(screen.getByText("Syncing...")).toBeInTheDocument();
    unmount();

    wire({
      inbox: { page: [], isDone: true, continueCursor: "" },
      unread: { count: 0, capped: false },
    });
    renderBell();
    openBell();
    expect(screen.getByText("You're all caught up.")).toBeInTheDocument();
  });

  it("names the object in each action's accessible name", () => {
    wire({
      inbox: {
        page: [
          row({
            action: { label: "View listing", href: "/x" },
            card: { title: "JCB 3CX 4×4 TLB" },
          }),
        ],
        isDone: true,
        continueCursor: "",
      },
      unread: { count: 1, capped: false },
    });
    renderBell();
    openBell();
    expect(
      screen.getByRole("button", { name: "View listing: JCB 3CX 4×4 TLB" })
    ).toBeInTheDocument();
  });
});
