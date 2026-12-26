import { act, fireEvent, screen } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  makePayoutStatement,
  type PayoutStatementFixture,
} from "@/components/my-listings/fixtures";
import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";

import SellerStatement from "./SellerStatement";

const NOW = Date.parse("2026-12-14T08:00:00+02:00");
const STATEMENT = fnName(api.sellerStatements.getMyPayoutStatement);

/**
 * Renders the page.
 *
 * @param statement - What the query answers; undefined while loading
 * @returns The spies
 */
function renderPage(statement: PayoutStatementFixture | null | undefined) {
  return renderWithFixtures({
    path: "/dashboard/listings/:lotId/statement",
    element: <SellerStatement />,
    url: "/dashboard/listings/lot_jd1140/statement",
    answers: statement === undefined ? {} : { [STATEMENT]: statement },
  });
}

/**
 * The value beside a label.
 *
 * @param label - The term
 * @returns Its definition
 */
const valueOf = (label: string) => screen.getByText(label).nextSibling;

/**
 * The pending statement: nothing paid yet.
 *
 * @returns The statement
 */
const pending = () => {
  const statement = makePayoutStatement({ status: "pending" });
  delete statement.paidAt;
  delete statement.transferReference;
  return statement;
};

describe("SellerStatement", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows a paid statement with the stored amounts", () => {
    const { argsOf } = renderPage(makePayoutStatement());

    expect(argsOf(STATEMENT).at(-1)).toEqual({ lotId: "lot_jd1140" });
    expect(
      screen.getByRole("heading", { level: 1, name: "Payout statement" })
    ).toBeInTheDocument();
    expect(screen.getByText("John Deere 1140")).toBeInTheDocument();
    expect(
      screen.getByText("Lot 14 · Tractor & TLB Clearance")
    ).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();
    expect(valueOf("Seller")).toHaveTextContent("Karoo Boerdery");
    expect(valueOf("Payment reference")).toHaveTextContent("AB-7K2M9Q");
    expect(valueOf("Buyer payment confirmed")).toHaveTextContent("11 Dec 2026");
    expect(valueOf("Paid to you")).toHaveTextContent("16 Dec 2026");
    expect(valueOf("Transfer reference")).toHaveTextContent("EFT-7781");
    expect(valueOf("Hammer price")).toHaveTextContent("R 52 000");
    expect(valueOf("Auction Seller Commission (8%)")).toHaveTextContent(
      "−R 4 160"
    );
    expect(valueOf("VAT on commission (15%)")).toHaveTextContent("−R 624");
    expect(valueOf("Net paid")).toHaveTextContent("R 47 216");
    expect(screen.getByText("Not a tax invoice.")).toBeInTheDocument();
    expect(screen.queryByText(/invoice (no|number)/i)).toBeNull();
  });

  it("says net payout and when it is due before it is paid", () => {
    renderPage(pending());

    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(valueOf("Due by")).toHaveTextContent("18 Dec 2026");
    expect(valueOf("Net payout")).toHaveTextContent("R 47 216");
    expect(screen.queryByText("Net paid")).toBeNull();
    expect(screen.queryByText("Paid to you")).toBeNull();
    expect(screen.queryByText("Transfer reference")).toBeNull();
  });

  it("turns overdue at SAST midnight after the due day", () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(Date.parse("2026-12-18T23:59:30+02:00"));
    renderPage(pending());
    expect(screen.getByText("Pending")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(valueOf("Was due by")).toHaveTextContent("18 Dec 2026");
  });

  it("lists several fees with their cents", () => {
    renderPage(
      makePayoutStatement({
        salePrice: 118_500,
        lines: [
          { name: "Auction Seller Commission", rate: 0.075, amount: 8887.5 },
          { name: "Listing fee", amount: 250 },
        ],
        vat: 1370.63,
        payout: 107_991.87,
      })
    );

    expect(valueOf("Auction Seller Commission (7.5%)")).toHaveTextContent(
      /^−R\s8\s887,50$/
    );
    expect(valueOf("Listing fee")).toHaveTextContent("−R 250");
    expect(valueOf("Net paid")).toHaveTextContent(/^R\s107\s991,87$/);
  });

  it("leaves out what is missing", () => {
    const statement = makePayoutStatement({
      lines: [],
      commission: 0,
      vat: 0,
      payout: 52_000,
    });
    delete statement.lotNumber;
    delete statement.saleTitle;
    delete statement.sellerName;
    delete statement.paymentReference;
    delete statement.paidAt;
    delete statement.transferReference;
    renderPage(statement);

    for (const label of [
      "Seller",
      "Payment reference",
      "Paid to you",
      "Transfer reference",
    ]) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.queryByText(/^Lot /)).toBeNull();
    expect(valueOf("Commission")).toHaveTextContent(/^R\s0$/);
    expect(valueOf("VAT on commission (15%)")).toHaveTextContent(/^R\s0$/);
  });

  it("prints from the button, and keeps controls off the page", () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    renderPage(makePayoutStatement());

    const button = screen.getByRole("button", { name: "Print or save as PDF" });
    fireEvent.click(button);

    expect(print).toHaveBeenCalledOnce();
    expect(button).toHaveClass("print:hidden");
    const back = screen.getByRole("link", { name: "Sale details" });
    expect(back).toHaveAttribute("href", "/dashboard/listings/lot_jd1140/sale");
    expect(back).toHaveClass("print:hidden");
  });

  it("has one message when there is no statement", () => {
    renderPage(null);

    expect(
      screen.getByText("We couldn't find this statement.")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My listings" })).toHaveAttribute(
      "href",
      "/dashboard/listings"
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a placeholder while loading", () => {
    renderPage(undefined);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });
});
