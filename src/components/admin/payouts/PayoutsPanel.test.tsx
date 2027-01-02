import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import { PayoutAmountRows } from "@/components/ds/PayoutAmountRows";

import { PAYOUT_PAGE_SIZE, PayoutsPanel } from "./PayoutsPanel";
import type { PayoutRow } from "./payoutRow";
import { PAYOUT_ALREADY_PAID_MESSAGE } from "../../../../convex/constants";

vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
  usePaginatedQuery: vi.fn(),
  useMutation: vi.fn(),
}));
vi.mock("convex/_generated/api", () => ({
  api: {
    admin: {
      sellerPayouts: {
        listPayouts: "payouts:list",
        getPayoutSummary: "payouts:summary",
        listPayoutIssues: "payouts:issues",
        markPayoutPaid: "payouts:markPaid",
      },
    },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

/** Wed 2 Dec 2026, 10:00 SAST: the demo date of adminlots-r1. */
const NOW = Date.parse("2026-12-02T10:00:00+02:00");
const DAY = 24 * 60 * 60 * 1000;
const CONFIRMED = Date.parse("2026-11-24T15:10:00+02:00");

const overdue: PayoutRow = {
  payoutId: "po1" as PayoutRow["payoutId"],
  lotId: "lot1" as PayoutRow["lotId"],
  lotTitle: "John Deere 1140",
  lotNumber: 1,
  auctionTitle: "Tractor & TLB Clearance",
  photo: "https://img.test/jd.jpg",
  sellerName: "Highveld Implements",
  salePrice: 52_000,
  commission: 4160,
  commissionRate: 0.08,
  vatRatePct: 15,
  vat: 624,
  payout: 47_216,
  status: "pending",
  confirmedAt: CONFIRMED,
  dueAt: CONFIRMED + 7 * DAY,
};
const dueToday: PayoutRow = {
  ...overdue,
  payoutId: "po2" as PayoutRow["payoutId"],
  lotId: "lot2" as PayoutRow["lotId"],
  lotTitle: "Massey Ferguson 290",
  lotNumber: 3,
  dueAt: Date.parse("2026-12-02T08:00:00+02:00"),
};
const later: PayoutRow = {
  ...overdue,
  payoutId: "po3" as PayoutRow["payoutId"],
  lotId: "lot3" as PayoutRow["lotId"],
  lotTitle: "Revaro T Rex 915 Loader",
  lotNumber: 2,
  salePrice: 118_000,
  commission: 9440,
  vat: 1416,
  payout: 107_144,
  confirmedAt: Date.parse("2026-11-30T13:30:00+02:00"),
  dueAt: Date.parse("2026-12-07T13:30:00+02:00"),
};
const paid: PayoutRow = {
  ...overdue,
  status: "paid",
  paidAt: Date.parse("2026-12-02T09:00:00+02:00"),
  paidReference: "AB-P1140-0212",
  paidByName: "Marco S.",
};

const loadMore = vi.fn();
const markPaid = vi.fn();
const SUMMARY = {
  pending: { count: 3, capped: false },
  paid: { count: 100, capped: true },
  payoutDays: 7,
};
const NO_ISSUES = { issues: [], capped: false };
let issues: unknown = NO_ISSUES;

/**
 * Sets what the mocked list returns.
 *
 * @param results - The rows
 * @param status - The pagination status
 */
function mockList(results: PayoutRow[], status = "Exhausted"): void {
  (usePaginatedQuery as Mock).mockReturnValue({ results, status, loadMore });
}

/**
 * Text with every space (including U+00A0 in amounts) made plain.
 *
 * @param el - The element
 * @returns Its text
 */
function text(el: HTMLElement): string {
  return el.textContent.replace(/\s/g, " ");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
  issues = NO_ISSUES;
  (useQuery as Mock).mockImplementation((name: string) =>
    name === "payouts:summary" ? SUMMARY : issues
  );
  (useMutation as Mock).mockReturnValue(markPaid);
  mockList([overdue, dueToday, later]);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("PayoutsPanel", () => {
  it("shows the counts, the payout days and a loading state", () => {
    mockList([], "LoadingFirstPage");
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /To pay\s*3/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Paid\s*100\+/ })).toBeVisible();
    expect(
      screen.getByText("Due 7 days after buyer payment confirmation.")
    ).toBeVisible();
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(usePaginatedQuery).toHaveBeenCalledWith(
      "payouts:list",
      { status: "pending" },
      { initialNumItems: PAYOUT_PAGE_SIZE }
    );
  });

  it("switches view through the segmented control", () => {
    const onViewChange = vi.fn();
    render(<PayoutsPanel view="pending" onViewChange={onViewChange} />);
    fireEvent.click(screen.getByRole("radio", { name: /Paid/ }));
    expect(onViewChange).toHaveBeenCalledWith("paid");
  });

  it("lists due payouts with overdue, due today and later pills and the amounts", () => {
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    const rows = screen.getAllByTestId("payout-row");
    expect(rows).toHaveLength(3);

    const first = within(rows[0]);
    expect(first.getByText("Lot 1 · John Deere 1140")).toBeVisible();
    expect(
      first.getByText("Tractor & TLB Clearance · Highveld Implements")
    ).toBeVisible();
    expect(first.getByText("Due Tue 1 Dec")).toBeVisible();
    expect(first.getByText("Overdue")).toBeVisible();
    expect(
      first.getByText("Buyer payment confirmed Tue 24 Nov, 15:10")
    ).toBeVisible();
    expect(first.getByText("Commission (8%)")).toBeVisible();
    expect(first.getByText("VAT on commission (15%)")).toBeVisible();
    const total = first.getByText("Seller receives").closest("div");
    if (!total) throw new Error("no total line");
    expect(text(total)).toBe("Seller receivesR 47 216");
    expect(text(rows[0])).toContain("−R 4 160");
    expect(text(rows[0])).toContain("−R 624");

    expect(within(rows[1]).getByText("Due today")).toBeVisible();
    expect(within(rows[2]).getByText("Due in 5 days")).toBeVisible();
    expect(
      within(rows[2]).getByRole("button", {
        name: "Mark paid: Lot 2 · Revaro T Rex 915 Loader",
      })
    ).toBeVisible();
  });

  it("shows paid rows with the transfer date, reference and admin, and no action", () => {
    mockList([paid]);
    render(<PayoutsPanel view="paid" onViewChange={vi.fn()} />);
    const row = screen.getByTestId("payout-row");
    expect(within(row).getByText("Paid")).toBeVisible();
    expect(within(row).getByText("Wed 2 Dec")).toBeVisible();
    expect(within(row).getByText("AB-P1140-0212")).toBeVisible();
    expect(within(row).getByText("by Marco S.")).toBeVisible();
    expect(within(row).queryByText("Overdue")).toBeNull();
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("shows the empty states", () => {
    mockList([]);
    const { rerender } = render(
      <PayoutsPanel view="pending" onViewChange={vi.fn()} />
    );
    expect(screen.getByText("No payouts due")).toBeVisible();
    rerender(<PayoutsPanel view="paid" onViewChange={vi.fn()} />);
    expect(screen.getByText("No payouts paid yet")).toBeVisible();
  });

  it("loads more through Show more", () => {
    mockList([overdue], "CanLoadMore");
    const { rerender } = render(
      <PayoutsPanel view="pending" onViewChange={vi.fn()} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(loadMore).toHaveBeenCalledWith(PAYOUT_PAGE_SIZE);
    mockList([overdue], "LoadingMore");
    rerender(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();
  });

  it("lists confirmed sales with no payout record under Needs attention, read-only", () => {
    issues = {
      issues: [
        {
          paymentId: "pay1",
          lotId: "lotA",
          lotTitle: "Ford 5000",
          lotNumber: 9,
          paymentReference: "AB-L9",
          reason: "no_confirmation_date",
        },
        {
          paymentId: "pay2",
          lotId: "lotB",
          lotTitle: "Unknown lot",
          paymentReference: "AB-L8",
          confirmedAt: CONFIRMED,
          reason: "lot_missing",
        },
        {
          paymentId: "pay3",
          lotId: "lotC",
          lotTitle: "Case 580",
          paymentReference: "AB-L7",
          confirmedAt: CONFIRMED,
          reason: "lot_not_sold",
        },
        {
          paymentId: "pay4",
          lotId: "lotD",
          lotTitle: "MF 165",
          paymentReference: "AB-L6",
          confirmedAt: CONFIRMED,
          reason: "not_recorded",
        },
      ],
      capped: true,
    };
    mockList([]);
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    const section = screen.getByRole("region", { name: "Needs attention" });
    const s = within(section);
    expect(s.getByText("Lot 9 · Ford 5000")).toBeVisible();
    expect(
      s.getByText("No confirmation date, so there is no due date.")
    ).toBeVisible();
    expect(s.getByText("The lot was deleted.")).toBeVisible();
    expect(s.getByText("The lot is no longer marked sold.")).toBeVisible();
    expect(
      s.getByText(/Confirmed before payout records existed/)
    ).toBeVisible();
    expect(text(section)).toContain(
      "Payment AB-L8 · confirmed Tue 24 Nov, 15:10"
    );
    expect(s.getByText(/Showing the first 4/)).toBeVisible();
    expect(s.queryByRole("button")).toBeNull();
    // The empty state never says "No payouts due" while any exist.
    expect(screen.queryByText("No payouts due")).toBeNull();
    expect(
      screen.getByText(
        "No payout records to pay. 4+ confirmed sales need attention above."
      )
    ).toBeVisible();
  });

  it("says older sales weren't checked when the scan stops short with none found", () => {
    issues = { issues: [], capped: true };
    mockList([]);
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    const section = screen.getByRole("region", { name: "Needs attention" });
    expect(text(section)).toContain(
      "Only the latest confirmed sales were checked for a missing payout record. If a seller's payout is missing, contact support."
    );
    expect(within(section).queryByRole("listitem")).toBeNull();
    expect(screen.queryByText("No payouts due")).toBeNull();
    expect(
      screen.getByText(
        "No payout records to pay in the latest confirmed sales."
      )
    ).toBeVisible();
  });

  it("shows no Needs attention section when there is nothing, or on Paid", () => {
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(
      screen.queryByRole("region", { name: "Needs attention" })
    ).toBeNull();
    issues = {
      issues: [
        {
          paymentId: "pay1",
          lotId: "lotA",
          lotTitle: "Ford 5000",
          paymentReference: "AB-L9",
          reason: "not_recorded",
        },
      ],
      capped: false,
    };
    mockList([]);
    const { unmount } = render(
      <PayoutsPanel view="paid" onViewChange={vi.fn()} />
    );
    expect(
      screen.queryByRole("region", { name: "Needs attention" })
    ).toBeNull();
    unmount();
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(
      screen.getByText(
        "No payout records to pay. 1 confirmed sale needs attention above."
      )
    ).toBeVisible();
  });

  it("shows no empty state until the issue scan has loaded", () => {
    issues = undefined;
    mockList([]);
    const { rerender } = render(
      <PayoutsPanel view="pending" onViewChange={vi.fn()} />
    );
    expect(screen.queryByText("No payouts due")).toBeNull();
    expect(screen.queryByText(/No payout records to pay/)).toBeNull();
    expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
    // The scan arrives capped with nothing found: never "No payouts due".
    issues = { issues: [], capped: true };
    rerender(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(screen.queryByText("No payouts due")).toBeNull();
    expect(
      screen.getByText(
        "No payout records to pay in the latest confirmed sales."
      )
    ).toBeVisible();
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
  });

  it("does not wait for the issue scan on Paid", () => {
    issues = undefined;
    mockList([]);
    render(<PayoutsPanel view="paid" onViewChange={vi.fn()} />);
    expect(screen.getByText("No payouts paid yet")).toBeVisible();
  });

  it("is empty only when nothing more can load, keeping Show more for an empty page", () => {
    mockList([], "CanLoadMore");
    const { rerender } = render(
      <PayoutsPanel view="pending" onViewChange={vi.fn()} />
    );
    expect(screen.queryByText("No payouts due")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(loadMore).toHaveBeenCalledWith(PAYOUT_PAGE_SIZE);
    mockList([], "LoadingMore");
    rerender(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(screen.queryByText("No payouts due")).toBeNull();
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();
    mockList([], "Exhausted");
    rerender(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(screen.getByText("No payouts due")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("hides the counts while the summary loads", () => {
    (useQuery as Mock).mockReturnValue(undefined);
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(screen.getByRole("radio", { name: "To pay" })).toBeVisible();
    expect(screen.queryByText(/days after buyer payment/)).toBeNull();
  });
});

describe("Mark paid", () => {
  /**
   * Opens Mark paid on the first row.
   *
   * @returns The dialog
   */
  function open(): HTMLElement {
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Mark paid: Lot 1 · John Deere 1140" })
    );
    return screen.getByRole("dialog", { name: "Mark paid" });
  }

  it("shows the lot, what the seller receives, today's date and the limits", () => {
    const dialog = open();
    expect(within(dialog).getByText("Lot 1 · John Deere 1140")).toBeVisible();
    expect(text(dialog)).toContain("Seller receivesR 47 216");
    const date = within(dialog).getByLabelText("Date paid");
    expect(date).toHaveValue("2026-12-02");
    expect(date).toHaveAttribute("max", "2026-12-02");
    expect(date).toHaveAttribute("min", "2026-11-24");
    const reference = within(dialog).getByLabelText("Transfer reference");
    expect(reference).toHaveAttribute("maxLength", "60");
    expect(
      within(dialog).getByText(/Required\. Up to 60 characters \(0\/60\)/)
    ).toBeVisible();
  });

  it("moves today's date and the latest allowed date on at SAST midnight", () => {
    vi.setSystemTime(Date.parse("2026-12-02T23:59:30+02:00"));
    const dialog = open();
    const date = within(dialog).getByLabelText("Date paid");
    expect(date).toHaveValue("2026-12-02");
    expect(date).toHaveAttribute("max", "2026-12-02");
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(date).toHaveValue("2026-12-03");
    expect(date).toHaveAttribute("max", "2026-12-03");
  });

  it("keeps a date the admin picked when the day changes", () => {
    vi.setSystemTime(Date.parse("2026-12-02T23:59:30+02:00"));
    const dialog = open();
    const date = within(dialog).getByLabelText("Date paid");
    fireEvent.change(date, { target: { value: "2026-12-01" } });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(date).toHaveValue("2026-12-01");
    expect(date).toHaveAttribute("max", "2026-12-03");
  });

  it("requires a reference and refuses a future date", async () => {
    const dialog = open();
    fireEvent.change(within(dialog).getByLabelText("Date paid"), {
      target: { value: "2026-12-05" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark paid" }));
    expect(
      await within(dialog).findByText("Enter the transfer reference.")
    ).toBeVisible();
    expect(
      within(dialog).getByText("The date can't be in the future.")
    ).toBeVisible();
    expect(markPaid).not.toHaveBeenCalled();
  });

  it("saves the date and trimmed reference, then closes with a toast", async () => {
    markPaid.mockResolvedValue(null);
    const dialog = open();
    fireEvent.change(within(dialog).getByLabelText("Date paid"), {
      target: { value: "2026-11-30" },
    });
    fireEvent.change(within(dialog).getByLabelText("Transfer reference"), {
      target: { value: "  AB-P1140-0212 " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark paid" }));
    await waitFor(() => {
      expect(markPaid).toHaveBeenCalledWith({
        lotId: "lot1",
        paidOn: "2026-11-30",
        reference: "AB-P1140-0212",
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(toast.success).toHaveBeenCalledWith(
      "Payout to Highveld Implements marked paid"
    );
  });

  it("shows the loading state and keeps the dialog open on an error", async () => {
    let reject: (err: Error) => void = () => undefined;
    markPaid.mockReturnValue(
      new Promise((_, r) => {
        reject = r;
      })
    );
    const dialog = open();
    fireEvent.change(within(dialog).getByLabelText("Transfer reference"), {
      target: { value: "EFT 1" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark paid" }));
    const saving = await within(dialog).findByRole("button", {
      name: "Saving…",
    });
    expect(saving).toBeDisabled();
    // Escape does nothing while saving.
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeVisible();
    reject(new Error("Couldn't reach the server."));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Couldn't reach the server.");
    });
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Mark paid" })
    ).toBeEnabled();
  });

  it("closes on Escape", async () => {
    const dialog = open();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("returns focus to the Mark paid button on Escape", async () => {
    const dialog = open();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Mark paid: Lot 1 · John Deere 1140",
        })
      ).toHaveFocus();
    });
  });

  it("returns focus to the Mark paid button from the close button", async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Mark paid: Lot 1 · John Deere 1140",
        })
      ).toHaveFocus();
    });
  });

  it("moves focus to the next row after a save", async () => {
    markPaid.mockResolvedValue(null);
    const dialog = open();
    fireEvent.change(within(dialog).getByLabelText("Transfer reference"), {
      target: { value: "EFT 1" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark paid" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Mark paid: Lot 3 · Massey Ferguson 290",
        })
      ).toHaveFocus();
    });
  });

  it("moves focus to the queue heading after saving the last row", async () => {
    markPaid.mockResolvedValue(null);
    render(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Mark paid: Lot 2 · Revaro T Rex 915 Loader",
      })
    );
    const dialog = screen.getByRole("dialog", { name: "Mark paid" });
    fireEvent.change(within(dialog).getByLabelText("Transfer reference"), {
      target: { value: "EFT 2" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark paid" }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Seller payouts" })
      ).toHaveFocus();
    });
  });

  it("shows the cents of what the seller receives", () => {
    mockList([{ ...overdue, payout: 2_835.68 }]);
    const dialog = open();
    expect(text(dialog)).toContain("Seller receivesR 2 835,68");
  });

  it("closes with a notice and moves focus on when another admin pays it", async () => {
    const { rerender } = render(
      <PayoutsPanel view="pending" onViewChange={vi.fn()} />
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Mark paid: Lot 1 · John Deere 1140" })
    );
    expect(screen.getByRole("dialog")).toBeVisible();
    mockList([dueToday, later]);
    rerender(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(
      "Already marked paid: Lot 1 · John Deere 1140"
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Mark paid: Lot 3 · Massey Ferguson 290",
        })
      ).toHaveFocus();
    });
  });

  it("moves focus to the heading when the paid row was the last", async () => {
    const { rerender } = render(
      <PayoutsPanel view="pending" onViewChange={vi.fn()} />
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Mark paid: Lot 2 · Revaro T Rex 915 Loader",
      })
    );
    mockList([overdue, dueToday]);
    rerender(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Seller payouts" })
      ).toHaveFocus();
    });
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["before", true],
    ["after", false],
  ])(
    "shows one notice when another admin wins the race (row leaves %s the error)",
    async (_when, removeFirst) => {
      let fail: (error: Error) => void = () => undefined;
      markPaid.mockReturnValue(
        new Promise<null>((_resolve, reject) => {
          fail = reject;
        })
      );
      const { rerender } = render(
        <PayoutsPanel view="pending" onViewChange={vi.fn()} />
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Mark paid: Lot 1 · John Deere 1140",
        })
      );
      const dialog = screen.getByRole("dialog", { name: "Mark paid" });
      fireEvent.change(within(dialog).getByLabelText("Transfer reference"), {
        target: { value: "EFT 1" },
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Mark paid" })
      );
      await waitFor(() => {
        expect(markPaid).toHaveBeenCalled();
      });
      const removeRow = () => {
        mockList([dueToday, later]);
        rerender(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
      };
      if (removeFirst) removeRow();
      await act(async () => {
        fail(new ConvexError(PAYOUT_ALREADY_PAID_MESSAGE));
        await Promise.resolve();
      });
      if (!removeFirst) removeRow();
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      expect(toast.error).not.toHaveBeenCalled();
      expect(toast.info).toHaveBeenCalledTimes(1);
      expect(toast.info).toHaveBeenCalledWith(
        "Already marked paid: Lot 1 · John Deere 1140"
      );
      await waitFor(() => {
        expect(
          screen.getByRole("button", {
            name: "Mark paid: Lot 3 · Massey Ferguson 290",
          })
        ).toHaveFocus();
      });
    }
  );

  it("stays open, with no notice, when its own save removes the row", async () => {
    let finish: (value: null) => void = () => undefined;
    markPaid.mockReturnValue(
      new Promise<null>((resolve) => {
        finish = resolve;
      })
    );
    const { rerender } = render(
      <PayoutsPanel view="pending" onViewChange={vi.fn()} />
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Mark paid: Lot 1 · John Deere 1140" })
    );
    const dialog = screen.getByRole("dialog", { name: "Mark paid" });
    fireEvent.change(within(dialog).getByLabelText("Transfer reference"), {
      target: { value: "EFT 1" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark paid" }));
    await waitFor(() => {
      expect(markPaid).toHaveBeenCalled();
    });
    // The live list drops the row before the mutation's promise settles.
    mockList([dueToday, later]);
    rerender(<PayoutsPanel view="pending" onViewChange={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Mark paid" })).toBeVisible();
    await act(async () => {
      finish(null);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Mark paid: Lot 3 · Massey Ferguson 290",
        })
      ).toHaveFocus();
    });
  });
});

describe("amount rows match the seller's Sale details", () => {
  it("renders the same lines and net for the same payout record", () => {
    const { container: admin } = render(
      <PayoutAmountRows payout={overdue} totalLabel="Seller receives" />
    );
    const { container: seller } = render(
      <PayoutAmountRows payout={overdue} totalLabel="You receive" />
    );
    const amounts = (root: HTMLElement) =>
      Array.from(root.querySelectorAll("dd")).map(text);
    expect(amounts(admin)).toEqual([
      "R 52 000",
      "−R 4 160",
      "−R 624",
      "R 47 216",
    ]);
    expect(amounts(seller)).toEqual(amounts(admin));
  });
});
