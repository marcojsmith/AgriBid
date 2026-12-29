import { fireEvent, screen, within } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeInvoice, makeLink } from "@/components/invoices/fixtures";
import type { InvoiceData } from "@/lib/invoices";
import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";

import InvoiceView from "./InvoiceView";

const DOCUMENT = fnName(api.invoices.getMyDocument);

/**
 * Renders the page.
 *
 * @param doc - What the query answers; undefined while loading
 * @returns The spies
 */
function renderPage(doc: InvoiceData | null | undefined) {
  return renderWithFixtures({
    path: "/dashboard/invoices/:documentId",
    element: <InvoiceView />,
    url: "/dashboard/invoices/doc_123",
    answers: doc === undefined ? {} : { [DOCUMENT]: doc },
  });
}

/**
 * The print-only sheet, apart from the screen view.
 *
 * @returns Queries within the sheet
 */
const sheet = () => within(screen.getByTestId("invoice-print-sheet"));

describe("InvoiceView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows a placeholder while loading", () => {
    renderPage(undefined);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("says nothing about a document that isn't the caller's", () => {
    renderPage(null);
    expect(
      screen.getByText("We couldn't find this invoice.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/INV-/)).toBeNull();
    expect(screen.getByRole("link", { name: "My bids" })).toHaveAttribute(
      "href",
      "/dashboard/bids?tab=won"
    );
  });

  it("shows a buyer's invoice and prints it", () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const { argsOf } = renderPage(makeInvoice());

    expect(argsOf(DOCUMENT).at(-1)).toEqual({ documentId: "doc_123" });
    expect(
      screen.getByRole("heading", { level: 1, name: "Tax invoice" })
    ).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();
    expect(screen.getAllByText("VAT No. 4000000000")).toHaveLength(2);
    expect(screen.getByText("VAT (15%)").nextSibling).toHaveTextContent(
      "R 7 200,00"
    );
    expect(screen.getByText("Total incl. VAT").nextSibling).toHaveTextContent(
      "R 55 200,00"
    );
    expect(sheet().getByText("From (supplier)")).toBeInTheDocument();
    expect(
      sheet().getByText("Date of issue: 3 December 2026")
    ).toBeInTheDocument();
    expect(sheet().getByText("Reg. No. 2019/123456/07")).toBeInTheDocument();
    expect(sheet().getByText("Total (ZAR)")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Print or save as PDF" })
    );
    expect(print).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("link", { name: "Change your invoice details" })
    ).toHaveAttribute("href", "/account/invoice-details");
  });

  it("links a seller back to the sale", () => {
    renderPage(
      makeInvoice({ role: "seller", total: 36_800, netPayout: 363_200 })
    );
    expect(screen.getByRole("link", { name: "Sale details" })).toHaveAttribute(
      "href",
      "/dashboard/listings/lot_14/sale"
    );
  });

  it("shows a credit note without a minus sign, naming its invoice", () => {
    renderPage(
      makeInvoice({
        series: "credit_note",
        number: "CN-000007",
        amountExVat: 8_000,
        vat: 1_200,
        total: 9_200,
        reason: "Agreed price change",
        credits: makeLink("INV-000123", 55_200),
      })
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Credit note" })
    ).toBeInTheDocument();
    expect(screen.getByText("Credit")).toBeInTheDocument();
    expect(
      screen.getByText("Total credit incl. VAT").nextSibling
    ).toHaveTextContent(/^R 9 200,00$/);
    expect(
      screen.getByRole("link", { name: "Tax invoice INV-000123" })
    ).toHaveAttribute("href", "/dashboard/invoices/doc_INV-000123");
    expect(sheet().getByText("Total credit (ZAR)")).toBeInTheDocument();
  });

  it("says on screen and paper when it was replaced", () => {
    renderPage(
      makeInvoice({ status: "replaced", replacedBy: makeLink("INV-000125") })
    );
    expect(screen.getByText("Replaced")).toBeInTheDocument();
    expect(screen.queryByText("Paid")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Replaced by INV-000125" })
    ).toBeInTheDocument();
    expect(sheet().getByText("Replaced by INV-000125")).toBeInTheDocument();
  });

  it("lists its credit notes and what it replaces", () => {
    renderPage(
      makeInvoice({
        status: "credited_in_part",
        creditNotes: [makeLink("CN-000007")],
        replaces: makeLink("INV-000100"),
      })
    );
    expect(
      screen.getByRole("link", { name: "Credit note CN-000007 (− R 9 200,00)" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Replaces tax invoice INV-000100" })
    ).toBeInTheDocument();
    expect(
      sheet().getByText("Replaces tax invoice INV-000100 of 3 December 2026")
    ).toBeInTheDocument();
  });
});
