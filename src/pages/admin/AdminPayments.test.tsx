import type { ReactNode } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useMutation, usePaginatedQuery } from "convex/react";
import { MemoryRouter } from "react-router-dom";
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

import { expectNoA11yViolations } from "@/test/axe";
import { formatRand } from "@/lib/currency";

import AdminPayments from "./AdminPayments";

vi.mock("convex/react", () => ({
  usePaginatedQuery: vi.fn(),
  useMutation: vi.fn(),
}));
vi.mock("convex/_generated/api", () => ({
  api: {
    admin: {
      lotPayments: {
        listLotPayments: "pay:list",
        confirmLotPayment: "pay:confirm",
        extendLotPayBy: "pay:extend",
      },
    },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({
    children,
    title,
  }: {
    children: ReactNode;
    title: string;
  }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));

/**
 * Rand text as the DOM matcher sees it (no-break spaces normalised).
 *
 * @param amount - Rand amount
 * @returns The display text with plain spaces
 */
function rand(amount: number): string {
  return formatRand(amount).replace(/\u00A0/g, " ");
}

/**
 * Whole-element text with no-break spaces normalised.
 *
 * @param expected - Text to match
 * @returns A matcher for `getByText`
 */
function exactText(expected: string): (content: string) => boolean {
  return (content) => content.replace(/\u00A0/g, " ") === expected;
}

const DAY = 24 * 60 * 60 * 1000;

const claimed = {
  paymentId: "p1",
  lotId: "lot1",
  lotTitle: "John Deere 6120M",
  lotNumber: 4,
  buyerId: "u1",
  buyerName: "Thandi Nkosi",
  reference: "AB-7K3F2",
  status: "paid_claimed" as const,
  total: 105_000,
  depositCredit: 5000,
  amountDue: 100_000,
  payBy: Date.now() - DAY,
  paidClaimedAt: Date.UTC(2026, 10, 27, 10, 0),
  confirmedByDeposit: false,
  createdAt: 1,
  updatedAt: 2,
};
const awaiting = {
  ...claimed,
  paymentId: "p2",
  lotId: "lot2",
  lotNumber: undefined,
  lotTitle: "Massey 290",
  buyerName: undefined,
  reference: "AB-2R9XM",
  status: "awaiting" as const,
  depositCredit: 0,
  amountDue: 60_000,
  payBy: Date.now() + 3 * DAY,
  paidClaimedAt: undefined,
};
const confirmed = {
  ...claimed,
  paymentId: "p3",
  reference: "AB-9ZZZZ",
  status: "confirmed" as const,
  payBy: Date.now() - 5 * DAY,
  confirmedAt: Date.UTC(2026, 10, 28, 9, 0),
  confirmedByDeposit: true,
};

const listQuery = vi.fn();
let confirmMutation: Mock;

/**
 * Sets what the paginated list returns.
 *
 * @param results - The rows
 * @param status - The pagination status
 * @param loadMore - The load-more spy
 */
function setList(
  results: unknown[],
  status: "LoadingFirstPage" | "CanLoadMore" | "Exhausted" = "Exhausted",
  loadMore: Mock = vi.fn()
): void {
  (usePaginatedQuery as Mock).mockImplementation(
    (ref: string, args: { status: string }) => {
      listQuery(ref, args);
      return { results, status, loadMore, isLoading: false };
    }
  );
}

/**
 * Renders the page inside a router.
 * @param url - The starting page and optional status.
 */
function renderPage(url = "/admin/payments"): void {
  render(
    <MemoryRouter initialEntries={[url]}>
      <AdminPayments />
    </MemoryRouter>
  );
}

describe("AdminPayments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    confirmMutation = vi.fn().mockResolvedValue({ success: true });
    (useMutation as Mock).mockReturnValue(confirmMutation);
    setList([claimed]);
  });

  it("has no accessibility violations: the list and the confirm dialog", async () => {
    renderPage();
    await expectNoA11yViolations({ page: true });
    fireEvent.click(screen.getByRole("button", { name: /Confirm/ }));
    await expectNoA11yViolations({ page: true });
  });

  it("opens on the paid-to-check queue", () => {
    renderPage();

    expect(listQuery).toHaveBeenCalledWith("pay:list", {
      status: "paid_claimed",
    });
    expect(screen.getByRole("radio", { name: "Paid, to check" })).toBeChecked();
  });

  it("opens the awaiting queue from the Today link", () => {
    renderPage("/admin/payments?status=awaiting");
    expect(
      screen.getByRole("radio", { name: "Awaiting payment" })
    ).toBeChecked();
    expect(listQuery).toHaveBeenLastCalledWith("pay:list", {
      status: "awaiting",
    });
  });

  it("shows the lot, buyer, reference, amount and deposit credit", () => {
    renderPage();

    const link = screen.getByRole("link", { name: "Lot 4 · John Deere 6120M" });
    expect(link).toHaveAttribute("href", "/auction/lot1");
    expect(screen.getByText("Thandi Nkosi")).toBeInTheDocument();
    expect(screen.getByText("AB-7K3F2")).toBeInTheDocument();
    expect(screen.getByText(exactText(rand(100_000)))).toBeInTheDocument();
    expect(
      screen.getByText(exactText(`${rand(5000)} deposit credited`))
    ).toBeInTheDocument();
    expect(screen.getByText(/Claimed/)).toBeInTheDocument();
  });

  it("omits the deposit line when nothing was credited", () => {
    setList([awaiting]);
    renderPage();

    expect(screen.queryByText(/deposit credited/)).not.toBeInTheDocument();
    // No lot number: the title stands alone; no name: the user id shows.
    expect(
      screen.getByRole("link", { name: "Massey 290" })
    ).toBeInTheDocument();
    expect(screen.getByText("u1")).toBeInTheDocument();
  });

  it("flags only an awaiting payment from the day after its pay-by day", () => {
    setList([
      claimed,
      { ...awaiting, payBy: Date.now() - 2 * DAY },
      {
        ...awaiting,
        paymentId: "p4",
        reference: "AB-TODAY",
        payBy: Date.now(),
      },
    ]);
    renderPage();

    expect(screen.getAllByText("Overdue")).toHaveLength(1);
    expect(screen.getByText("Overdue")).toHaveClass("text-destructive");
  });

  it("does not flag a confirmed payment as overdue and says when and how it was confirmed", () => {
    setList([confirmed]);
    renderPage();

    expect(screen.queryByText("Overdue")).not.toBeInTheDocument();
    expect(screen.getByText(/Confirmed .* by deposit/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm payment" })
    ).not.toBeInTheDocument();
  });

  it("does not say 'by deposit' for a payment an admin confirmed", () => {
    setList([{ ...confirmed, confirmedByDeposit: false }]);
    renderPage();

    expect(screen.getByText(/^Confirmed /)).not.toHaveTextContent("by deposit");
  });

  it("queries each tab and shows its empty state", () => {
    setList([]);
    renderPage();
    expect(screen.getByText("No payments to check")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Awaiting payment" }));
    expect(listQuery).toHaveBeenLastCalledWith("pay:list", {
      status: "awaiting",
    });
    expect(
      screen.getByText("No payments are waiting on a buyer")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Confirmed" }));
    expect(listQuery).toHaveBeenLastCalledWith("pay:list", {
      status: "confirmed",
    });
    expect(screen.getByText("No confirmed payments yet")).toBeInTheDocument();
  });

  it("shows a spinner while the first page loads", () => {
    setList([], "LoadingFirstPage");
    renderPage();

    expect(screen.queryByText("No payments to check")).not.toBeInTheDocument();
  });

  it("loads more rows", () => {
    const loadMore = vi.fn();
    setList([claimed], "CanLoadMore", loadMore);
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(loadMore).toHaveBeenCalledWith(50);
  });

  it("copies the reference", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderPage();

    fireEvent.click(
      screen.getByRole("button", { name: "Copy reference AB-7K3F2" })
    );

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("AB-7K3F2");
    });
    expect(toast.success).toHaveBeenCalledWith("Reference copied");
  });

  it("says so when the reference can't be copied", async () => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("no")) },
    });
    renderPage();

    fireEvent.click(
      screen.getByRole("button", { name: "Copy reference AB-7K3F2" })
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Couldn't copy the reference");
    });
  });

  it("asks before confirming, naming the amount and reference", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Confirm payment" }));

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        exactText(
          `Confirm you received ${rand(100_000)} with reference AB-7K3F2? The buyer will see the seller's collection details.`
        )
      )
    ).toBeInTheDocument();
    expect(confirmMutation).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(confirmMutation).not.toHaveBeenCalled();
  });

  it("confirms the payment and says so", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Confirm payment" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Confirm received",
      })
    );

    await waitFor(() => {
      expect(confirmMutation).toHaveBeenCalledWith({ paymentId: "p1" });
    });
    expect(toast.success).toHaveBeenCalledWith("Payment confirmed");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("closes the dialog when another admin confirms the row first", () => {
    const { rerender } = render(
      <MemoryRouter>
        <AdminPayments />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm payment" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    setList([]);
    rerender(
      <MemoryRouter>
        <AdminPayments />
      </MemoryRouter>
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the server's message when confirming fails and keeps the dialog open", async () => {
    confirmMutation.mockRejectedValue(
      new Error("This payment is already confirmed.")
    );
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Confirm payment" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Confirm received",
      })
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "This payment is already confirmed."
      );
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  describe("Allow more time", () => {
    const due = Date.parse("2026-12-20T11:00:00+02:00");
    const late = { ...awaiting, buyerName: "Sipho Dlamini", payBy: due };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.parse("2026-12-22T09:00:00+02:00"));
      setList([late]);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /**
     * Opens the dialog.
     *
     * @returns The dialog
     */
    function open(): HTMLElement {
      renderPage("/admin/payments?status=awaiting");
      fireEvent.click(screen.getByRole("button", { name: "Allow more time" }));
      return screen.getByRole("dialog");
    }

    /**
     * Fills both fields.
     *
     * @param date - The new day
     * @param reason - Why
     */
    function fill(date = "2026-12-30", reason = "Bank delay"): void {
      fireEvent.change(screen.getByLabelText("New pay-by date"), {
        target: { value: date },
      });
      fireEvent.change(
        screen.getByLabelText("Reason (the buyer never sees it)"),
        { target: { value: reason } }
      );
    }

    const save = () => screen.getByRole("button", { name: "Save new date" });

    it("is offered only on an awaiting payment", () => {
      setList([claimed, confirmed]);
      renderPage();
      expect(
        screen.queryByRole("button", { name: "Allow more time" })
      ).not.toBeInTheDocument();
    });

    it("shows who, what, the current date and the limits", async () => {
      const dialog = open();

      expect(dialog).toHaveTextContent("Sipho Dlamini");
      expect(dialog).toHaveTextContent("AB-2R9XM");
      expect(dialog).toHaveTextContent("now due Sun 20 Dec");
      expect(dialog).toHaveTextContent("The buyer will be told the new date.");
      expect(dialog).toHaveTextContent("From Tue 22 Dec to Sat 20 Feb.");
      const date = screen.getByLabelText("New pay-by date");
      // Overdue: the earliest choice is today, not the day after the old date.
      expect(date).toHaveAttribute("min", "2026-12-22");
      expect(date).toHaveAttribute("max", "2027-02-20");
      await expectNoA11yViolations({ page: true });
    });

    it("starts the day after a pay-by date still ahead", () => {
      setList([{ ...late, payBy: Date.parse("2026-12-24T11:00:00+02:00") }]);
      open();
      expect(screen.getByLabelText("New pay-by date")).toHaveAttribute(
        "min",
        "2026-12-25"
      );
    });

    it("needs a date in range and a reason", () => {
      open();
      expect(save()).toBeDisabled();
      fill("2026-12-30", "   ");
      expect(save()).toBeDisabled();
      fill("2026-12-21");
      expect(save()).toBeDisabled();
      fill("2027-03-01");
      expect(save()).toBeDisabled();
      fill();
      expect(save()).toBeEnabled();
    });

    it("announces a date outside the limits", () => {
      open();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      fill("2026-12-21");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Choose a date from Tue 22 Dec to Sat 20 Feb."
      );
      fill();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("says when no later date is allowed", () => {
      setList([{ ...late, payBy: Date.parse("2027-03-01T11:00:00+02:00") }]);
      open();
      expect(screen.getByText(/already 60 days or more ahead/)).toBeVisible();
    });

    it("saves once on a double click, then closes", async () => {
      open();
      fill("2026-12-30", "  Bank delay  ");
      const button = save();
      fireEvent.click(button);
      fireEvent.click(button);

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(confirmMutation).toHaveBeenCalledTimes(1);
      expect(confirmMutation).toHaveBeenCalledWith({
        paymentId: "p2",
        date: "2026-12-30",
        reason: "Bank delay",
      });
      expect(toast.success).toHaveBeenCalledWith("Pay-by date moved");
      expect(toast.info).not.toHaveBeenCalled();
    });

    it("keeps what was typed when the server refuses", async () => {
      confirmMutation.mockRejectedValue(new Error("Choose a later day"));
      open();
      fill();
      fireEvent.click(save());

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("Choose a later day");
      });
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(screen.getByLabelText("New pay-by date")).toHaveValue(
        "2026-12-30"
      );
    });

    it("closes on Cancel without saving", () => {
      const dialog = open();
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(confirmMutation).not.toHaveBeenCalled();
    });

    it("closes when the row leaves the awaiting list", () => {
      const view = render(
        <MemoryRouter initialEntries={["/admin/payments?status=awaiting"]}>
          <AdminPayments />
        </MemoryRouter>
      );
      fireEvent.click(screen.getByRole("button", { name: "Allow more time" }));
      expect(screen.getByRole("dialog")).toBeInTheDocument();

      setList([]);
      view.rerender(
        <MemoryRouter initialEntries={["/admin/payments?status=awaiting"]}>
          <AdminPayments />
        </MemoryRouter>
      );

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(toast.info).toHaveBeenCalledWith(
        "This payment is no longer waiting for the buyer."
      );
      expect(toast.info).toHaveBeenCalledTimes(1);

      // It does not come back by itself if the row does.
      setList([late]);
      view.rerender(
        <MemoryRouter initialEntries={["/admin/payments?status=awaiting"]}>
          <AdminPayments />
        </MemoryRouter>
      );
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
