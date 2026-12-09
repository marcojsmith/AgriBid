import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NotificationRow } from "./NotificationRow";
import type { InboxRow } from "./notificationView";

const NOW = Date.UTC(2026, 10, 26, 10);

function makeRow(overrides: Partial<InboxRow> = {}): InboxRow {
  return {
    _id: "row-1",
    _creationTime: NOW / 1000,
    recipientId: "user-1",
    type: "bid_outbid",
    title: "You were outbid",
    message: "Your bid was R 100",
    link: "/lots/1",
    isRead: false,
    createdAt: NOW - 60_000,
    resolution: "current",
    ...overrides,
  } as unknown as InboxRow;
}

function renderRow(
  row: InboxRow,
  options: {
    emphasis?: "filled" | "outline" | "link" | "none";
    variant?: "compact" | "full";
  } = {}
) {
  const onOpen = vi.fn();
  const onMarkRead = vi.fn();
  const utils = render(
    <ul>
      <NotificationRow
        row={row}
        now={NOW}
        emphasis={options.emphasis ?? "link"}
        variant={options.variant}
        onOpen={onOpen}
        onMarkRead={onMarkRead}
      />
    </ul>
  );
  return { onOpen, onMarkRead, ...utils };
}

const actionRow = makeRow({
  action: { label: "Pay now", href: "/my-bids/1" },
  card: { title: "JCB 3CX 4×4 TLB", thumbnailUrl: "https://x.test/1.jpg" },
});

describe("NotificationRow", () => {
  it("gives an unread row a 44px mark-read button named after its title, and an Unread status on the row", () => {
    const row = makeRow();
    const { onMarkRead, onOpen } = renderRow(row, { emphasis: "none" });
    const mark = screen.getByRole("button", {
      name: "Mark as read: You were outbid",
    });
    expect(mark).toHaveClass("size-11");
    expect(mark.querySelector('[data-slot="unread-dot"]')).toHaveClass(
      "size-2.5"
    );
    expect(screen.getByText("Unread")).toBeInTheDocument();
    fireEvent.click(mark);
    expect(onMarkRead).toHaveBeenCalledTimes(1);
    expect(onMarkRead).toHaveBeenCalledWith(row);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("has no mark-read button or Unread text on a read row", () => {
    renderRow(makeRow({ isRead: true }), { emphasis: "none" });
    expect(screen.queryByRole("button", { name: /Mark as read/ })).toBeNull();
    expect(screen.queryByText("Unread")).toBeNull();
  });

  it("names the action after its label and object", () => {
    renderRow(actionRow, { emphasis: "filled" });
    expect(
      screen.getByRole("button", { name: "Pay now: JCB 3CX 4×4 TLB" })
    ).toBeInTheDocument();
  });

  it("shows a removed row as view-only", () => {
    const row = makeRow({
      resolution: "removed",
      title: "Reserve met",
      message: "Reserve met on the lot. Top bid R 100 000.",
      card: { title: "John Deere 8370RT" },
      action: { label: "Browse auctions", href: "/auctions" },
    });
    renderRow(row, { emphasis: "link" });
    expect(screen.getByText("Reserve met")).toBeInTheDocument();
    expect(screen.getByText("Lot no longer available")).toBeInTheDocument();
    expect(
      screen.queryByText("Reserve met on the lot. Top bid R 100 000.")
    ).toBeNull();
    const action = screen.getByRole("button", {
      name: "Browse auctions: John Deere 8370RT",
    });
    expect(action).toHaveAttribute("data-variant", "link");
    expect(action).toHaveClass("min-h-11");
  });

  it("shows a withdrawn row without action, object or href", () => {
    const row = makeRow({
      resolution: "withdrawn",
      title: "Reserve met on John Deere 8370RT",
      action: { label: "Review lot", href: "/lots/1" },
      card: { title: "John Deere 8370RT" },
    });
    renderRow(row, { emphasis: "filled" });
    expect(screen.getByText("Notice unavailable")).toBeInTheDocument();
    expect(
      screen.getByText("This notice is no longer available.")
    ).toBeVisible();
    expect(screen.queryByText("Reserve met on John Deere 8370RT")).toBeNull();
    expect(screen.queryByText("John Deere 8370RT")).toBeNull();
    expect(screen.queryByRole("button", { name: /Review lot/ })).toBeNull();
  });

  it("renders a pinned row like any other", () => {
    const { container } = renderRow(makeRow({ pinnedUntilPaid: true }), {
      emphasis: "none",
    });
    const plain = renderRow(makeRow(), { emphasis: "none" }).container;
    expect(container.innerHTML).toBe(plain.innerHTML);
  });

  it("shows a 56px photo when there is a thumbnail", () => {
    const { container } = renderRow(actionRow, { emphasis: "none" });
    const image = container.querySelector("img");
    expect(image).toHaveAttribute("alt", "");
    expect(image).toHaveClass("size-14");
  });

  it("shows a 44px icon tile without a thumbnail", () => {
    renderRow(makeRow(), { emphasis: "none" });
    const tile = screen
      .getByRole("button", { name: /^You were outbid/ })
      .querySelector('[data-slot="notification-icon-tile"]');
    expect(tile).toHaveClass("size-11");
  });

  it("uses the filled and outline variants at 48px", () => {
    const filled = renderRow(actionRow, { emphasis: "filled" });
    const filledButton = screen.getByRole("button", {
      name: "Pay now: JCB 3CX 4×4 TLB",
    });
    expect(filledButton).toHaveAttribute("data-variant", "default");
    expect(filledButton).toHaveClass("h-12");
    expect(filledButton).toHaveClass("text-meta");
    filled.unmount();

    renderRow(actionRow, { emphasis: "outline" });
    const outline = screen.getByRole("button", {
      name: "Pay now: JCB 3CX 4×4 TLB",
    });
    expect(outline).toHaveAttribute("data-variant", "outline");
    expect(outline).toHaveClass("h-12");
  });

  it("renders a 44px link for a view-only action and nothing for none", () => {
    renderRow(actionRow, { emphasis: "link" });
    const link = screen.getByRole("button", {
      name: "Pay now: JCB 3CX 4×4 TLB",
    });
    expect(link).toHaveAttribute("data-variant", "link");
    expect(link).toHaveClass("min-h-11");
  });

  it("renders no action button when emphasis is none", () => {
    renderRow(actionRow, { emphasis: "none" });
    expect(screen.queryByRole("button", { name: /Pay now/ })).toBeNull();
  });

  it("opens the row from the body and from the action, once per click", () => {
    const row = actionRow;
    const { onOpen } = renderRow(row, { emphasis: "filled" });
    fireEvent.click(screen.getByRole("button", { name: /^You were outbid/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(row);
    fireEvent.click(
      screen.getByRole("button", { name: "Pay now: JCB 3CX 4×4 TLB" })
    );
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("omits the fact line in the compact variant", () => {
    renderRow(actionRow, { emphasis: "filled", variant: "compact" });
    expect(screen.getByText("You were outbid")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Pay now: JCB 3CX 4×4 TLB" })
    ).toBeInTheDocument();
    expect(screen.queryByText("Your bid was R 100")).toBeNull();
  });
});
