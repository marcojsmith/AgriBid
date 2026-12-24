import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScrollToTop } from "@/components/ScrollToTop";
import { expectNoA11yViolations } from "@/test/axe";

import MyTickets from "./MyTickets";

type Ref = Parameters<typeof getFunctionName>[0];
interface Page {
  results: object[];
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  isLoading?: boolean;
}

const staffReply = {
  _id: "staff",
  authorRole: "admin",
  createdAt: 2,
  body: "Unread staff reply",
};
const openTicket = {
  _id: "ticket",
  reference: "ABH-1",
  subject: "Collection",
  status: "open",
  message: "Original",
  createdAt: 1,
  updatedAt: 3,
  newReply: true,
  hasPhoto: false,
  lot: null,
  lastStaffReply: staffReply,
};

const fixture = vi.hoisted(() => {
  const pages: Record<string, Page> = {};
  return {
    ticket: undefined as object | null | undefined,
    pages,
    wide: false,
    read: vi.fn(),
    reply: vi.fn(),
    loadMore: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  };
});

vi.mock("@/pages/help/HelpContact", () => ({ HelpContact: () => null }));
vi.mock("convex/react", () => ({
  useQuery: () => fixture.ticket,
  useMutation: (ref: Ref) =>
    getFunctionName(ref) === "support:markTicketRead"
      ? fixture.read
      : fixture.reply,
  usePaginatedQuery: (ref: Ref, args: "skip" | { status?: string }) => {
    const key =
      args === "skip"
        ? "skip"
        : getFunctionName(ref) === "support:getReplies"
          ? "replies"
          : (args.status ?? "");
    return {
      ...(fixture.pages[key] ?? { results: [], status: "Exhausted" }),
      loadMore: fixture.loadMore,
    };
  },
}));
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => fixture.wide,
}));
vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => ({ getToken: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: fixture.toastSuccess, error: fixture.toastError },
}));

function show(path = "/support/tickets/ticket") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ScrollToTop />
      <Routes>
        <Route path="/support/tickets" element={<MyTickets />} />
        <Route path="/support/tickets/:ticketId" element={<MyTickets />} />
      </Routes>
    </MemoryRouter>
  );
}

function summary(overrides: object) {
  return {
    _id: "ticket",
    reference: "ABH-1",
    subject: "Collection",
    topic: "collection",
    status: "open",
    updatedAt: 3,
    newReply: false,
    lot: null,
    ...overrides,
  };
}

beforeEach(() => {
  fixture.ticket = openTicket;
  fixture.pages = {
    replies: {
      results: [
        {
          _id: "recent",
          authorRole: "customer",
          createdAt: 3,
          body: "Newest message",
        },
      ],
      status: "CanLoadMore",
    },
  };
  fixture.wide = false;
  fixture.read.mockReset().mockResolvedValue(null);
  fixture.reply.mockReset().mockResolvedValue(null);
  fixture.loadMore.mockReset();
  fixture.toastSuccess.mockReset();
  fixture.toastError.mockReset();
});

describe("ticket thread", () => {
  it("has no accessibility violations", async () => {
    show();
    await expectNoA11yViolations({ page: true });
  });

  it("shows the newest window and the unread staff reply before marking it read", () => {
    show();
    expect(screen.getByText("Newest message")).toBeVisible();
    expect(screen.getByText("Unread staff reply")).toBeVisible();
    expect(screen.getByText("Latest reply from AgriBid")).toBeVisible();
    expect(screen.queryByText("Original")).not.toBeInTheDocument();
    expect(fixture.read).toHaveBeenCalledWith({
      ticketId: "ticket",
      replyAt: 2,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Show earlier messages" })
    );
    expect(fixture.loadMore).toHaveBeenCalledWith(20);
  });

  it("shows the staff reply only once when it is in the loaded window", () => {
    fixture.pages.replies = {
      results: [staffReply],
      status: "Exhausted",
    };
    show();
    expect(screen.getAllByText("Unread staff reply")).toHaveLength(1);
    expect(
      screen.queryByText("Latest reply from AgriBid")
    ).not.toBeInTheDocument();
    expect(screen.getByText("Original")).toBeVisible();
  });

  it("does not mark anything read without a new reply", () => {
    fixture.ticket = { ...openTicket, newReply: false };
    show();
    expect(fixture.read).not.toHaveBeenCalled();
  });

  it("reports a failed read marker", async () => {
    fixture.read.mockRejectedValue(new Error("Offline"));
    show();
    await waitFor(() => {
      expect(fixture.toastError).toHaveBeenCalledWith("Offline");
    });
  });

  it("shows the original message, photo button and linked lot once exhausted", () => {
    fixture.ticket = {
      ...openTicket,
      newReply: false,
      hasPhoto: true,
      previousReference: "ABH-0",
      lot: { id: "lot1", title: "John Deere 6155M", lotNumber: 12, image: "x" },
    };
    fixture.pages.replies = { results: [], status: "Exhausted" };
    show();
    expect(screen.getByText("Original")).toBeVisible();
    expect(screen.getByRole("button", { name: "View photo" })).toBeVisible();
    expect(screen.getByText("Follow-up to ABH-0")).toBeVisible();
    expect(screen.getByText("Lot 12")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "John Deere 6155M" })
    ).toHaveAttribute("href", "/auction/lot1");
  });

  it("sends a reply, clears the field and focuses it from Jump to reply", async () => {
    show();
    const field = screen.getByRole("textbox", { name: "Reply" });
    fireEvent.click(screen.getByRole("button", { name: /Jump to reply/ }));
    expect(field).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    expect(fixture.reply).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "Thanks" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => {
      expect(fixture.toastSuccess).toHaveBeenCalledWith("Reply sent.");
    });
    expect(fixture.reply).toHaveBeenCalledWith({
      ticketId: "ticket",
      body: "Thanks",
    });
    expect(field).toHaveValue("");
  });

  it("shows a reply error such as the rate limit", async () => {
    fixture.reply.mockRejectedValue(new Error("You are replying too quickly."));
    show();
    fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), {
      target: { value: "Again" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You are replying too quickly."
    );
  });

  it("offers a follow-up instead of a reply box on a closed ticket", () => {
    fixture.ticket = { ...openTicket, status: "closed", newReply: false };
    show();
    expect(
      screen.queryByRole("textbox", { name: "Reply" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Need more help?" })
    ).toHaveAttribute("href", "/support?from=ticket");
  });

  it("waits for the ticket and reports a missing one", () => {
    fixture.ticket = undefined;
    const { unmount } = render(
      <MemoryRouter initialEntries={["/support/tickets/ticket"]}>
        <Routes>
          <Route path="/support/tickets/:ticketId" element={<MyTickets />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    unmount();
    fixture.ticket = null;
    show();
    expect(screen.getByText("Ticket not found.")).toBeVisible();
  });
});

describe("ticket list", () => {
  it("groups open and closed tickets newest first and loads more", () => {
    fixture.pages.open = {
      results: [
        summary({
          _id: "a",
          subject: "Older open",
          updatedAt: 1,
          lot: { id: "lot1", title: "Tractor", image: "x" },
        }),
        summary({
          _id: "b",
          subject: "Newer open",
          updatedAt: 5,
          newReply: true,
        }),
      ],
      status: "CanLoadMore",
    };
    fixture.pages.closed = {
      results: [summary({ _id: "c", subject: "Closed one", status: "closed" })],
      status: "LoadingMore",
    };
    fixture.pages.resolved = {
      results: [
        summary({
          _id: "d",
          subject: "Legacy",
          status: "resolved",
          topic: undefined,
        }),
      ],
      status: "Exhausted",
    };
    show("/support/tickets");
    const open = screen.getByRole("region", { name: "Open tickets" });
    const links = open.querySelectorAll("a");
    expect(links[0]).toHaveTextContent("Newer open");
    expect(links[0]).toHaveTextContent("New reply");
    expect(links[1]).toHaveTextContent("Tractor");
    const closed = screen.getByRole("region", { name: "Closed tickets" });
    expect(closed).toHaveTextContent("Closed one");
    expect(closed).toHaveTextContent("General");
    expect(screen.getByRole("status")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Show more open tickets" })
    );
    expect(fixture.loadMore).toHaveBeenCalledWith(20);
    expect(
      screen.queryByRole("region", { name: "Ticket thread" })
    ).not.toBeInTheDocument();
  });

  it("opens the first ticket beside the list on a wide screen", () => {
    fixture.wide = true;
    fixture.pages.open = {
      results: [summary({ _id: "ticket", subject: "Collection" })],
      status: "Exhausted",
    };
    show("/support/tickets");
    expect(
      screen.getByRole("region", { name: "Ticket thread" })
    ).toBeInTheDocument();
    const open = screen.getByRole("region", { name: "Open tickets" });
    expect(within(open).getByRole("link")).toHaveAttribute(
      "aria-current",
      "page"
    );
  });

  it("shows an empty state once every queue is exhausted", () => {
    show("/support/tickets");
    expect(screen.getByText("No tickets yet")).toBeVisible();
    const empty = screen.getByText("No tickets yet").closest("section");
    if (!empty) throw new Error("Missing empty state");
    expect(
      within(empty).getByRole("link", { name: "Contact us" })
    ).toHaveAttribute("href", "/support");
  });

  it("shows a loader while the first page loads", () => {
    fixture.pages.open = { results: [], status: "LoadingFirstPage" };
    show("/support/tickets");
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("No tickets yet")).not.toBeInTheDocument();
  });
});

describe("scrolling when a ticket is picked", () => {
  const scrollTo = vi.fn();

  beforeEach(() => {
    scrollTo.mockReset();
    vi.stubGlobal("scrollTo", scrollTo);
    fixture.pages.open = {
      results: [summary({}), summary({ _id: "other", subject: "Payment" })],
      status: "Exhausted",
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the list's place when the thread is beside it", () => {
    fixture.wide = true;
    show("/support/tickets");

    fireEvent.click(screen.getByRole("link", { name: /Payment/ }));

    expect(
      screen.getByRole("link", { name: /Payment/, current: "page" })
    ).toBeInTheDocument();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("starts at the top when the thread replaces the list", () => {
    show("/support/tickets");

    fireEvent.click(screen.getByRole("link", { name: /Payment/ }));

    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });
});
