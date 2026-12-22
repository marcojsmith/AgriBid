import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, useNavigate } from "react-router-dom";
import {
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { useQuery, useMutation } from "convex/react";
import { toast } from "sonner";

import { useUserProfile } from "@/hooks/useUserProfile";

import Notifications from "./Notifications";

vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("convex/_generated/api", () => ({
  api: {
    notifications: {
      listInbox: "notifications:listInbox",
      getUnreadCountsByCategory: "notifications:getUnreadCountsByCategory",
      markAsRead: "notifications:markAsRead",
      markAllRead: "notifications:markAllRead",
    },
    admin: {
      platformSettings: { getPlatformSettings: "platform:settings" },
    },
    userPreferences: { getMyPreferences: "preferences:mine" },
  },
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: vi.fn() };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/useUserProfile", () => ({
  useUserProfile: vi.fn(),
}));

/** The first read's size (the page's PAGE_SIZE). */
const PAGE_SIZE_FOR_TEST = 20;
/** Thu 26 Nov 2026, 10:20 SAST: the fixed clock for every test. */
const NOW = Date.UTC(2026, 10, 26, 8, 20);
/** Wed 25 Nov 2026, 23:59:59.999 SAST. */
const WED_LAST = Date.UTC(2026, 10, 25, 21, 59, 59, 999);
/** Thu 26 Nov 2026, 00:00:00 SAST. */
const THU_FIRST = Date.UTC(2026, 10, 25, 22, 0, 0, 0);
const TUE_VISIT = Date.UTC(2026, 10, 24, 9, 0, 0);

/**
 * A minimal inbox row for the page.
 *
 * @param overrides - Fields to replace on the default row
 * @returns The row, shaped like one `listInbox` returns
 */
function row(overrides: Record<string, unknown> = {}) {
  return {
    _id: "n-1",
    _creationTime: 1,
    recipientId: "user-1",
    type: "info",
    title: "You were outbid",
    message: "Your bid was R 100",
    link: "/auction/1",
    isRead: false,
    createdAt: NOW - 60_000,
    resolution: "current",
    card: { title: "John Deere 8370RT" },
    action: { label: "Bid again", href: "/auction/1" },
    ...overrides,
  };
}

/** The arguments the page sends to `listInbox`. */
interface InboxArgs {
  filter: string;
  unreadOnly?: boolean;
  paginationOpts: { numItems: number; cursor: string | null };
}

interface PagedSetup {
  results: unknown[];
  /** The admin has switched watched-lot alerts off. */
  alertsPaused?: boolean;
  /** The saved preferences; null is the default, "loading" is not loaded. */
  prefs?: Record<string, unknown> | "loading";
  /** "Exhausted" (the default) when the list has no more rows. */
  status?: string;
  /** Whether a read with these arguments is still loading (returns undefined). */
  pending?: (args: InboxArgs) => boolean;
}

/** One chip's unread count. */
interface Chip {
  count: number;
  capped: boolean;
}

/** No unread rows. */
const ZERO: Chip = { count: 0, capped: false };

/**
 * Wires the inbox list and the unread counts. Every chip shows `unread`
 * unless `chips` sets it, so a test can give the Bids chip its own count.
 *
 * @param paged - The rows and whether the list has more
 * @param unread - The unread count of every chip
 * @param chips - Per-chip overrides
 * @returns The spies
 */
function wire(
  paged: PagedSetup,
  unread: Chip = ZERO,
  chips: Partial<Record<"bids" | "selling" | "account" | "admin", Chip>> = {}
) {
  const markAsRead = vi.fn().mockResolvedValue(null);
  const markAllRead = vi.fn().mockResolvedValue(null);
  const counts = {
    all: unread,
    bids: unread,
    selling: unread,
    account: unread,
    admin: ZERO,
    ...chips,
  };
  const isDone = (paged.status ?? "Exhausted") === "Exhausted";
  // One object per wiring, as Convex's useQuery returns one for an unchanged result.
  const inboxResult = {
    page: paged.results,
    isDone,
    continueCursor: isDone ? "" : "more",
  };
  (useQuery as unknown as Mock).mockImplementation(
    (ref: unknown, args?: unknown) => {
      if (ref === "notifications:getUnreadCountsByCategory") return counts;
      if (ref === "preferences:mine") {
        return paged.prefs === "loading" ? undefined : (paged.prefs ?? null);
      }
      if (ref === "platform:settings") {
        return { watchAlertsEnabled: paged.alertsPaused !== true };
      }
      if (ref === "notifications:listInbox") {
        if (paged.status === "LoadingFirstPage") return undefined;
        if (paged.pending?.(args as InboxArgs)) return undefined;
        return inboxResult;
      }
      return undefined;
    }
  );
  (useMutation as unknown as Mock).mockImplementation((ref: unknown) =>
    ref === "notifications:markAllRead" ? markAllRead : markAsRead
  );
  return { markAsRead, markAllRead };
}

/**
 * Renders the page with its providers.
 *
 * @returns The render result
 */
function pageTree() {
  return (
    <HelmetProvider>
      <MemoryRouter>
        <Notifications />
      </MemoryRouter>
    </HelmetProvider>
  );
}

/**
 * Renders the page with its providers.
 *
 * @returns The render result
 */
function renderPage() {
  return render(pageTree());
}

/**
 * Sets the role the page reads for the admin chip and feed.
 *
 * @param role - The signed-in user's role
 */
function setRole(role: string) {
  (useUserProfile as unknown as Mock).mockReturnValue({
    profile: { role },
  });
}

describe("Notifications page", () => {
  const navigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    window.localStorage.clear();
    (useNavigate as unknown as Mock).mockReturnValue(navigate);
    setRole("buyer");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("groups rows into Today and Earlier at the SAST midnight boundary", () => {
    wire({
      results: [
        row({ _id: "today", createdAt: THU_FIRST, title: "Today row" }),
        row({ _id: "earlier", createdAt: WED_LAST, title: "Earlier row" }),
      ],
    });
    renderPage();
    const today = screen.getByRole("region", { name: "Today" });
    const earlier = screen.getByRole("region", { name: "Earlier" });
    expect(within(today).getByText("Today row")).toBeInTheDocument();
    expect(within(earlier).getByText("Earlier row")).toBeInTheDocument();
  });

  it("keeps newest first inside each group and puts pinned payments first in Today", () => {
    wire({
      results: [
        row({ _id: "a", title: "Newest", createdAt: NOW - 1000 }),
        row({
          _id: "pin",
          title: "Pinned payment",
          createdAt: NOW - 3 * 3600_000,
          pinnedUntilPaid: true,
        }),
        row({ _id: "b", title: "Older today", createdAt: NOW - 2 * 3600_000 }),
      ],
    });
    renderPage();
    const titles = within(screen.getByRole("region", { name: "Today" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(titles[0]).toContain("Pinned payment");
    expect(titles[1]).toContain("Newest");
    expect(titles[2]).toContain("Older today");
  });

  it("shows All, Bids, Selling and Account for a buyer, and Admin only to admins", () => {
    wire({ results: [] });
    const { unmount } = renderPage();
    for (const label of ["All", "Bids", "Selling", "Account"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Admin" })).toBeNull();
    unmount();

    setRole("admin");
    wire({ results: [] });
    renderPage();
    expect(screen.getByRole("button", { name: "Admin" })).toBeInTheDocument();
  });

  it("requests the chosen filter and grows the same filter with Show more", () => {
    wire({ results: [row()], status: "CanLoadMore" });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Bids" }));
    expect(useQuery).toHaveBeenCalledWith("notifications:listInbox", {
      filter: "bids",
      unreadOnly: false,
      paginationOpts: { numItems: 20, cursor: null },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(useQuery).toHaveBeenCalledWith("notifications:listInbox", {
      filter: "bids",
      unreadOnly: false,
      paginationOpts: { numItems: 40, cursor: null },
    });
  });

  it("keeps the rows on screen while Show more loads, with no Syncing spinner", () => {
    wire({
      results: [row({ _id: "kept", title: "Kept row" })],
      status: "CanLoadMore",
      pending: (args) => args.paginationOpts.numItems > PAGE_SIZE_FOR_TEST,
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(screen.getByText("Kept row")).toBeInTheDocument();
    expect(screen.queryByText("Syncing...")).toBeNull();
  });

  it("shows the grown list once Show more has loaded", () => {
    wire({
      results: [row({ _id: "kept", title: "Kept row" })],
      status: "CanLoadMore",
      pending: (args) => args.paginationOpts.numItems > PAGE_SIZE_FOR_TEST,
    });
    const { rerender } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    wire({
      results: [
        row({ _id: "kept", title: "Kept row" }),
        row({ _id: "more", title: "Second row" }),
      ],
      status: "CanLoadMore",
    });
    rerender(pageTree());
    expect(screen.getByText("Kept row")).toBeInTheDocument();
    expect(screen.getByText("Second row")).toBeInTheDocument();
  });

  it("shows the spinner, not the last filter's rows, while a new filter loads", () => {
    wire({
      results: [row({ _id: "all-row", title: "All row" })],
      pending: (args) => args.filter === "bids",
    });
    renderPage();
    expect(screen.getByText("All row")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bids" }));
    expect(screen.queryByText("All row")).toBeNull();
    expect(screen.getByText("Syncing...")).toBeInTheDocument();
  });

  it("asks the server for only the unread rows when the new view is on", () => {
    wire({ results: [row()] }, { count: 5, capped: false });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "5 new" }));
    expect(useQuery).toHaveBeenCalledWith("notifications:listInbox", {
      filter: "all",
      unreadOnly: true,
      paginationOpts: { numItems: 20, cursor: null },
    });
  });

  it("lists unread rows older than the newest 20 in the new view", () => {
    const older = Array.from({ length: 5 }, (_, i) =>
      row({
        _id: `old-${String(i)}`,
        title: `Old unread ${String(i)}`,
        isRead: false,
        createdAt: NOW - (i + 1) * 3600_000,
      })
    );
    wire({ results: older }, { count: 5, capped: false });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "5 new" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("Old unread 4")).toBeInTheDocument();
  });

  it("stops offering Show more at the 200-row limit", () => {
    wire({ results: [row()], status: "CanLoadMore" });
    renderPage();
    for (let i = 0; i < 9; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    }
    expect(useQuery).toHaveBeenCalledWith("notifications:listInbox", {
      filter: "all",
      unreadOnly: false,
      paginationOpts: { numItems: 200, cursor: null },
    });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("starts the list again at 20 rows when the filter changes", () => {
    wire({ results: [row()], status: "CanLoadMore" });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    fireEvent.click(screen.getByRole("button", { name: "Selling" }));
    expect(useQuery).toHaveBeenCalledWith("notifications:listInbox", {
      filter: "selling",
      unreadOnly: false,
      paginationOpts: { numItems: 20, cursor: null },
    });
  });

  it("shows each chip's unread count, hidden at zero and 99+ at the cap", () => {
    wire({ results: [row()] }, ZERO, {
      bids: { count: 2, capped: false },
      selling: ZERO,
      account: { count: 100, capped: true },
    });
    renderPage();
    expect(
      screen.getByRole("button", { name: "Bids, 2 unread" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Selling" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Account, 99+ unread" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All" })).toBeInTheDocument();
  });

  it("says how many are new in the filter on screen, not across the inbox", () => {
    wire(
      { results: [row({ _id: "u", isRead: false })] },
      { count: 5, capped: false },
      { bids: { count: 2, capped: false } }
    );
    renderPage();
    expect(screen.getByRole("button", { name: "5 new" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bids, 2 unread" }));
    expect(screen.getByRole("button", { name: "2 new" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "5 new" })).toBeNull();
  });

  it("hides Show more when the inbox is exhausted", () => {
    wire({ results: [row()], status: "Exhausted" });
    renderPage();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("lists the admin feed flat, with no Today or Earlier headings", () => {
    setRole("admin");
    wire({ results: [row({ createdAt: WED_LAST })] });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Admin" }));
    expect(screen.queryByRole("region", { name: "Today" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Earlier" })).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("shows the unread count as 5 new and adds since only after six hours", () => {
    window.localStorage.setItem("agribid.inbox.lastVisit", String(TUE_VISIT));
    wire({ results: [row()] }, { count: 5, capped: false });
    const { unmount } = renderPage();
    expect(screen.getByRole("button", { name: "5 new" })).toBeInTheDocument();
    expect(screen.getByText("· since Tue 24 Nov")).toBeInTheDocument();
    unmount();

    window.localStorage.setItem(
      "agribid.inbox.lastVisit",
      String(NOW - 60_000)
    );
    wire({ results: [row()] }, { count: 5, capped: false });
    renderPage();
    expect(screen.getByRole("button", { name: "5 new" })).toBeInTheDocument();
    expect(screen.queryByText(/since/)).toBeNull();
  });

  it("filters to unread rows when the new control is pressed", () => {
    wire(
      {
        results: [
          row({ _id: "read", title: "Read one", isRead: true }),
          row({ _id: "unread", title: "Unread one", isRead: false }),
        ],
      },
      { count: 1, capped: false }
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "1 new" }));
    expect(screen.queryByText("Read one")).toBeNull();
    expect(screen.getByText("Unread one")).toBeInTheDocument();
  });

  it("shows the empty state with one primary action and no other buttons", () => {
    wire({ results: [] });
    renderPage();
    expect(
      screen.getByText(
        "No notifications yet. We'll tell you when you're outbid, when a lot you watch is closing, and when to pay. Tap ♡ on a lot to watch it."
      )
    ).toBeInTheDocument();
    const browse = screen.getByRole("link", { name: "Browse sales" });
    expect(browse).toHaveAttribute("href", "/auctions");
    expect(
      screen
        .getByText(/No notifications yet/)
        .closest("[data-slot='inbox-empty']")
    ).not.toBeNull();
    expect(
      document.querySelectorAll("[data-slot='inbox-empty'] button")
    ).toHaveLength(0);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("promises no outbid notice while the admin switch is off", () => {
    wire({ results: [], alertsPaused: true });
    renderPage();
    expect(
      screen.getByText(
        "No notifications yet. We'll tell you when to pay. Outbid alerts are paused, so check My bids."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/when you're outbid/)).toBeNull();
  });

  it.each<[string, Record<string, unknown> | "loading", string]>([
    [
      "outbid switched off",
      { notificationsBidOutbid: false },
      "No notifications yet. We'll tell you when a lot you watch is closing, and when to pay. Outbid alerts are off in your settings, so check My bids.",
    ],
    [
      "closing switched off",
      { notificationsWatchlistEnding: "disabled" },
      "No notifications yet. We'll tell you when you're outbid, and when to pay. Tap ♡ on a lot to watch it.",
    ],
    ["still loading", "loading", "No notifications yet."],
  ])("empty inbox, %s", (_name, prefs, copy) => {
    wire({ results: [], prefs });
    renderPage();
    expect(screen.getByText(copy)).toBeInTheDocument();
  });

  it("draws one filled action across the view", () => {
    wire({
      results: [
        row({
          _id: "a",
          action: { label: "Pay now", href: "/dashboard/bids" },
          kind: "payByReminder",
        }),
        row({
          _id: "b",
          action: { label: "Review lot", href: "/admin/lots" },
          kind: undefined,
        }),
      ],
    });
    renderPage();
    expect(document.querySelectorAll('[data-emphasis="filled"]')).toHaveLength(
      1
    );
  });

  it("marks a row read, then navigates to its action href", async () => {
    const { markAsRead } = wire({
      results: [
        row({
          _id: "n-open",
          action: { label: "Pay now", href: "/dashboard/bids" },
        }),
      ],
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^You were outbid/ }));
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith("/dashboard/bids");
    });
    expect(markAsRead).toHaveBeenCalledWith({ notificationId: "n-open" });
  });

  it("still navigates and shows a toast when marking read fails", async () => {
    const { markAsRead } = wire({
      results: [row({ action: { label: "Pay now", href: "/dashboard/bids" } })],
    });
    markAsRead.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^You were outbid/ }));
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith("/dashboard/bids");
    });
    expect(toast.error).toHaveBeenCalled();
  });

  it("does not navigate for a withdrawn row", async () => {
    const { markAsRead } = wire({
      results: [
        row({
          _id: "w",
          resolution: "withdrawn",
          action: undefined,
          link: undefined,
        }),
      ],
    });
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: /^Notice unavailable/ })
    );
    await waitFor(() => {
      expect(markAsRead).toHaveBeenCalledWith({ notificationId: "w" });
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("opens a legacy row with no action by its link", async () => {
    wire({
      results: [
        row({
          action: undefined,
          resolution: "none",
          kind: undefined,
          link: "/legacy/9",
        }),
      ],
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^You were outbid/ }));
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith("/legacy/9");
    });
  });

  it("marks read from the dot without navigating", async () => {
    const { markAsRead } = wire({ results: [row({ _id: "dot" })] });
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Mark as read: You were outbid" })
    );
    await waitFor(() => {
      expect(markAsRead).toHaveBeenCalledWith({ notificationId: "dot" });
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows an error and does not navigate when the dot's mark-read fails", async () => {
    const { markAsRead } = wire({ results: [row({ _id: "dot-fail" })] });
    markAsRead.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Mark as read: You were outbid" })
    );
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Could not mark notification as read"
      );
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("lists a row once when two pages overlap, with no duplicate-key warning", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    wire({
      results: [
        row({ _id: "dup", title: "Repeated row" }),
        row({ _id: "dup", title: "Repeated row" }),
      ],
    });
    renderPage();
    expect(screen.getAllByText("Repeated row")).toHaveLength(1);
    expect(consoleError.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    consoleError.mockRestore();
  });

  it("drops the new-only view when a filter chip changes", () => {
    wire(
      {
        results: [
          row({ _id: "u", title: "Unread one", isRead: false }),
          row({ _id: "r", title: "Read one", isRead: true }),
        ],
      },
      { count: 1, capped: false }
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "1 new" }));
    expect(screen.queryByText("Read one")).toBeNull();
    expect(screen.getByRole("button", { name: "Show all" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    fireEvent.click(screen.getByRole("button", { name: "Bids, 1 unread" }));
    expect(screen.getByText("Read one")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 new" })).toBeInTheDocument();
  });

  it("returns to the full list after Mark all as read empties the new-only view", async () => {
    const { markAllRead } = wire(
      {
        results: [
          row({ _id: "u", title: "Unread one", isRead: false }),
          row({ _id: "r", title: "Read one", isRead: true }),
        ],
      },
      { count: 1, capped: false }
    );
    const { rerender } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "1 new" }));
    expect(screen.queryByText("Read one")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => {
      expect(markAllRead).toHaveBeenCalledTimes(1);
    });
    // The server now reports nothing unread, and the list re-reads.
    wire(
      {
        results: [
          row({ _id: "u", title: "Unread one", isRead: true }),
          row({ _id: "r", title: "Read one", isRead: true }),
        ],
      },
      { count: 0, capped: false }
    );
    rerender(pageTree());
    expect(screen.getByText("Read one")).toBeInTheDocument();
    // The full list is showing, so no toggle may claim "Show all" or a count.
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
    expect(screen.queryByRole("button", { name: /new$/ })).toBeNull();
  });

  it("shows the full list with no Show all toggle when the unread count reaches 0 under the new-only view", () => {
    wire(
      {
        results: [
          row({ _id: "u", title: "Unread one", isRead: false }),
          row({ _id: "r", title: "Read one", isRead: true }),
        ],
      },
      { count: 1, capped: false }
    );
    const { rerender } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "1 new" }));
    expect(screen.queryByText("Read one")).toBeNull();

    // Another tab marks everything read: the live count drops to 0.
    wire(
      {
        results: [
          row({ _id: "u", title: "Unread one", isRead: true }),
          row({ _id: "r", title: "Read one", isRead: true }),
        ],
      },
      { count: 0, capped: false }
    );
    rerender(pageTree());

    expect(screen.getByText("Read one")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("moves a row from Today to Earlier when the SAST day changes while the page is open", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const beforeMidnight = Date.UTC(2026, 10, 25, 21, 59, 0);
    vi.setSystemTime(beforeMidnight);
    wire({
      results: [
        row({
          _id: "late",
          title: "Late row",
          createdAt: beforeMidnight - 60_000,
        }),
      ],
    });
    renderPage();
    expect(
      within(screen.getByRole("region", { name: "Today" })).getByText(
        "Late row"
      )
    ).toBeInTheDocument();
    act(() => {
      vi.setSystemTime(beforeMidnight + 2 * 60_000);
      vi.advanceTimersByTime(2 * 60_000);
    });
    expect(screen.queryByRole("region", { name: "Today" })).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Earlier" })).getByText(
        "Late row"
      )
    ).toBeInTheDocument();
  });

  it("marks everything read with one Mark all as read call", async () => {
    const { markAllRead } = wire(
      { results: [row()] },
      { count: 1, capped: false }
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => {
      expect(markAllRead).toHaveBeenCalledTimes(1);
    });
  });

  it("hides Mark all as read when nothing is unread", () => {
    wire({ results: [row({ isRead: true })] }, { count: 0, capped: false });
    renderPage();
    expect(
      screen.queryByRole("button", { name: "Mark all as read" })
    ).toBeNull();
  });
});
