import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { api } from "convex/_generated/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  makePayoutStatement,
  makeSaleDetails,
  type SaleDetailsFixture,
} from "@/components/my-listings/fixtures";
import { showToast } from "@/components/ds/showToast";
import { sastInputToMs } from "@/lib/myListings";
import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";

import SaleDetails from "./SaleDetails";

vi.mock("@/components/ds/showToast", () => ({ showToast: vi.fn() }));

const NOW = Date.UTC(2026, 10, 25, 6, 30);
const DAY = 86_400_000;
const DETAILS = fnName(api.sellerSales.getMySaleDetails);
const STATEMENT = fnName(api.sellerStatements.getMyPayoutStatement);

/**
 * Renders the page.
 *
 * @param details - What the query answers
 * @param statement - What the statement query answers
 * @returns The spies
 */
function renderPage(
  details: SaleDetailsFixture | null | undefined,
  statement: ReturnType<typeof makePayoutStatement> | null = null
) {
  return renderWithFixtures({
    path: "/dashboard/listings/:lotId/sale",
    element: <SaleDetails />,
    url: "/dashboard/listings/lot_jd1140/sale",
    answers: {
      ...(details !== undefined && { [DETAILS]: details }),
      [STATEMENT]: statement,
    },
  });
}

describe("SaleDetails", () => {
  beforeEach(() => {
    vi.mocked(showToast).mockClear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("itemises the payout with no VAT line on the sale price", () => {
    const { argsOf } = renderPage(makeSaleDetails(NOW, null));
    expect(argsOf(DETAILS).at(-1)).toEqual({ lotId: "lot_jd1140" });
    expect(screen.getByText("Sold")).toBeInTheDocument();
    expect(screen.getByText("Sale price").nextSibling).toHaveTextContent(
      "R 52 000"
    );
    expect(screen.getByText("Commission (8%)").nextSibling).toHaveTextContent(
      "−R 4 160"
    );
    expect(
      screen.getByText("VAT on commission (15%)").nextSibling
    ).toHaveTextContent("−R 624");
    expect(screen.getByText("You receive").nextSibling).toHaveTextContent(
      "R 47 216"
    );
    expect(screen.queryByText(/VAT on sale/i)).toBeNull();
    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.getByText(/Due by Tue 1 Dec/)).toBeInTheDocument();
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Arranged")).toBeInTheDocument();
    expect(screen.getByText("Fri 27 Nov, 08:30")).toBeInTheDocument();
  });

  it("waits for the buyer's payment before the payout falls due", () => {
    renderPage(
      makeSaleDetails(NOW, null, {
        payoutStatus: { kind: "waiting_payment", payoutDays: 7 },
        buyerPayment: { status: "awaiting", payBy: NOW + DAY },
        collection: { canRecord: false },
      })
    );
    expect(screen.getByText("Waiting for payment")).toBeInTheDocument();
    expect(
      screen.getByText(/Payout within 7 days of confirmation/)
    ).toBeInTheDocument();
    expect(screen.getByText("Awaiting")).toBeInTheDocument();
    expect(screen.getByText("Due Thu 26 Nov, 08:30")).toBeInTheDocument();
    expect(
      screen.getByText("Details shared after payment is confirmed")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add collection date" })
    ).toBeNull();
  });

  it("says when a pending payout is past its due date", () => {
    renderPage(
      makeSaleDetails(NOW, null, {
        payoutStatus: { kind: "pending", dueAt: NOW - 2 * DAY },
      })
    );
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByText(/Was due by Mon 23 Nov/)).toBeInTheDocument();
    expect(screen.queryByText("Pending")).toBeNull();
  });

  it("stays pending until the SAST day after the due date", () => {
    // 23:30 SAST on the due day: the due time (15:10) has passed, the day
    // has not.
    vi.setSystemTime(Date.parse("2026-12-01T23:30:00+02:00"));
    renderPage(
      makeSaleDetails(NOW, null, {
        payoutStatus: {
          kind: "pending",
          dueAt: Date.parse("2026-12-01T15:10:00+02:00"),
        },
      })
    );
    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.getByText(/Due by Tue 1 Dec/)).toBeInTheDocument();
    expect(screen.queryByText("Overdue")).toBeNull();
  });

  it("turns overdue at SAST midnight while the page is open", () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(Date.parse("2026-12-01T23:59:30+02:00"));
    renderPage(
      makeSaleDetails(NOW, null, {
        payoutStatus: {
          kind: "pending",
          dueAt: Date.parse("2026-12-01T15:10:00+02:00"),
        },
      })
    );
    expect(screen.getByText("Pending")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByText(/Was due by Tue 1 Dec/)).toBeInTheDocument();
  });

  it("shows the cents of the payout", () => {
    renderPage(
      makeSaleDetails(NOW, null, {
        payout: {
          salePrice: 3_123,
          commission: 249.84,
          commissionRate: 0.08,
          vatRatePct: 15,
          vat: 37.48,
          payout: 2_835.68,
        },
      })
    );
    expect(screen.getByText("Commission (8%)").nextSibling).toHaveTextContent(
      /^−R\s249,84$/
    );
    expect(screen.getByText("You receive").nextSibling).toHaveTextContent(
      /^R\s2\s835,68$/
    );
  });

  it("shows a paid payout with its date and reference", () => {
    renderPage(
      makeSaleDetails(NOW, null, {
        payoutStatus: { kind: "paid", paidAt: NOW, reference: "EFT 123" },
      })
    );
    expect(screen.getByText("Paid")).toBeInTheDocument();
    expect(
      screen.getByText(/Wed 25 Nov · Reference EFT 123/)
    ).toBeInTheDocument();
  });

  it("covers a claimed payment, older sales and a plain commission", () => {
    renderPage(
      makeSaleDetails(NOW, null, {
        payout: {
          salePrice: 52_000,
          commission: 4660,
          vatRatePct: 15,
          vat: 699,
          payout: 46_641,
        },
        payoutStatus: { kind: "untracked" },
        buyerPayment: { status: "paid_claimed", payBy: NOW },
        collection: { canRecord: false },
      })
    );
    expect(screen.getByText("Commission")).toBeInTheDocument();
    expect(
      screen.getByText("This older sale has no payout record here.")
    ).toBeInTheDocument();
    expect(screen.getByText("Checking")).toBeInTheDocument();
  });

  it("shows an unknown payment for sales with no record", () => {
    renderPage(
      makeSaleDetails(NOW, null, {
        buyerPayment: { status: "none" },
        payoutStatus: { kind: "untracked" },
        collection: { canRecord: false },
      })
    );
    expect(screen.getByText("Unknown")).toBeInTheDocument();
    expect(screen.getByText("Not recorded for this sale")).toBeInTheDocument();
  });

  it("lets the seller add the collection date once the buyer has paid", async () => {
    const { mutation } = renderPage(
      makeSaleDetails(NOW, null, { collection: { canRecord: true } })
    );
    expect(screen.getByText("Ready to arrange")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Add collection date" })
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Collection date",
    });
    const input = within(sheet).getByLabelText("When the buyer collects");
    expect(input).toHaveAttribute("type", "datetime-local");

    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(
      await within(sheet).findByText("Choose a date and time.")
    ).toBeInTheDocument();
    expect(mutation).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "2026-11-27T10:00" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Collection date saved.");
    });
    expect(mutation.mock.calls[0]?.[1]).toEqual({
      lotId: "lot_jd1140",
      collectionAt: sastInputToMs("2026-11-27T10:00"),
    });
  });

  it("prefills a change of date and shows a refusal in the sheet", async () => {
    const { mutation } = renderPage(makeSaleDetails(NOW, null));
    mutation.mockRejectedValueOnce(
      new Error("Choose a collection date in the next 90 days.")
    );
    fireEvent.click(screen.getByRole("button", { name: "Change date" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByLabelText("When the buyer collects")).toHaveValue(
      "2026-11-27T08:30"
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(
      await within(sheet).findByText(
        "Choose a collection date in the next 90 days."
      )
    ).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Back" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("links to the statement when there is one", () => {
    const { argsOf } = renderPage(
      makeSaleDetails(NOW, null),
      makePayoutStatement()
    );
    expect(argsOf(STATEMENT).at(-1)).toEqual({ lotId: "lot_jd1140" });
    expect(
      screen.getByRole("link", { name: "View statement" })
    ).toHaveAttribute("href", "/dashboard/listings/lot_jd1140/statement");
  });

  it("has no statement link without a payout record", () => {
    renderPage(makeSaleDetails(NOW, null), null);
    expect(screen.queryByRole("link", { name: "View statement" })).toBeNull();
  });

  it("says when the sale is not found", () => {
    renderPage(null);
    expect(screen.getByText("We couldn't find this sale.")).toBeInTheDocument();
  });

  it("shows a placeholder while loading", () => {
    renderPage(undefined);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });
});
