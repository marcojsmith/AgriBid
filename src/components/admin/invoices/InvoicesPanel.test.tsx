import { fireEvent, screen, waitFor } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";
import type * as Sonner from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeLink, makeSummary } from "@/components/invoices/fixtures";
import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";

import { InvoicesPanel } from "./InvoicesPanel";

vi.mock("sonner", async (original) => ({
  ...(await original<typeof Sonner>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

const STATUS = fnName(api.admin.invoices.getInvoicingStatus);
const WAITING = fnName(api.admin.invoices.listWaiting);
const LIST = fnName(api.admin.invoices.listDocuments);
const SEARCH = fnName(api.admin.invoices.searchDocuments);

const numbering = { prefix: "INV-", next: 1, locked: false };
const ON = {
  enabled: true,
  missing: [],
  invoiceNumbering: numbering,
  creditNoteNumbering: numbering,
};
const OFF = { ...ON, enabled: false, missing: ["vatNumber"] };

const WAIT_ROW = {
  waitingId: "w1",
  role: "buyer",
  reason: "invoicing_off",
  lotId: "lot_14",
  lotTitle: "Tractor",
  lotNumber: 14,
  recipientName: "Karoo Boerdery",
  total: 55_200,
  paidAt: Date.parse("2026-12-03T12:00:00+02:00"),
  dueAt: Date.parse("2026-12-24T12:00:00+02:00"),
};

/**
 * Renders the panel.
 *
 * @param answers - Query answers
 * @returns The spies
 */
function renderPanel(answers: Record<string, unknown>) {
  return renderWithFixtures({
    path: "/admin/finance",
    element: <InvoicesPanel />,
    url: "/admin/finance?tab=invoices",
    answers: { [STATUS]: ON, [WAITING]: [], [LIST]: [], ...answers },
  });
}

describe("InvoicesPanel", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-10T12:00:00+02:00"));
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says why nothing is issued and keeps the issue button off", () => {
    renderPanel({
      [STATUS]: OFF,
      [WAITING]: [WAIT_ROW],
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No tax invoices can be issued: the VAT number is not set."
    );
    expect(
      screen.getByRole("link", { name: "Add it in Business info" })
    ).toHaveAttribute("href", "/admin/business-info");
    expect(
      screen.getByRole("heading", { name: "Waiting (1)" })
    ).toBeInTheDocument();
    expect(screen.getByText("Buyer · Lot 14 · paid 3 Dec")).toBeInTheDocument();
    expect(screen.getByText("Due 24 Dec")).toBeInTheDocument();
    expect(screen.queryByText("Invoicing is off")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Issue waiting invoices" })
    ).toBeDisabled();
  });

  it("names several missing details and a row's own reason", () => {
    renderPanel({
      [STATUS]: { ...OFF, missing: ["vatNumber", "legalName", "town"] },
      [WAITING]: [
        {
          ...WAIT_ROW,
          reason: "recipient_address_missing",
          recipientName: undefined,
          total: undefined,
          dueAt: Date.parse("2026-12-01T12:00:00+02:00"),
        },
      ],
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "the VAT number, legal name and address are not set."
    );
    expect(screen.getByText("Recipient address missing")).toBeInTheDocument();
    expect(screen.getByText("Name not held")).toBeInTheDocument();
    expect(screen.getByText("Overdue, due 1 Dec")).toBeInTheDocument();
  });

  it("issues every batch and reports the totals", async () => {
    const { mutation } = renderPanel({ [WAITING]: [WAIT_ROW] });
    mutation
      .mockResolvedValueOnce({
        issued: 25,
        stillWaiting: 1,
        cursor: "c1",
        done: false,
      })
      .mockResolvedValueOnce({
        issued: 2,
        stillWaiting: 0,
        cursor: "c2",
        done: true,
      });
    fireEvent.click(
      screen.getByRole("button", { name: "Issue waiting invoices" })
    );
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("27 issued, 1 still waiting.");
    });
    expect(mutation.mock.calls.map((call): unknown => call[1])).toEqual([
      { cursor: null },
      { cursor: "c1" },
    ]);
  });

  it("says how far a failed run got", async () => {
    const { mutation } = renderPanel({ [WAITING]: [WAIT_ROW] });
    mutation
      .mockResolvedValueOnce({
        issued: 3,
        stillWaiting: 0,
        cursor: "c1",
        done: false,
      })
      .mockRejectedValueOnce(new Error("Server busy"));
    fireEvent.click(
      screen.getByRole("button", { name: "Issue waiting invoices" })
    );
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Server busy 3 issued before it stopped."
      );
    });
  });

  it("lists documents with credit notes negative", () => {
    renderPanel({
      [LIST]: [
        {
          ...makeSummary({
            series: "credit_note",
            number: "CN-000007",
            total: 9_200,
            credits: makeLink("INV-000123"),
          }),
          recipientName: "Karoo Boerdery",
        },
        makeSummary({
          documentId: "doc_124" as never,
          number: "INV-000124",
          role: "seller",
        }),
      ],
    });
    expect(screen.getByText("− R 9 200,00")).toBeInTheDocument();
    expect(screen.getByText("Credit on INV-000123")).toBeInTheDocument();
    expect(screen.getByText("Seller · Lot 14")).toBeInTheDocument();
    expect(screen.getByText("Name can't be read")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open INV-000124" })
    ).toHaveAttribute("href", "/admin/finance/invoices/doc_124");
    expect(
      screen.queryByRole("button", { name: "Issue waiting invoices" })
    ).toBeNull();
  });

  it("searches, and says what a search covers", async () => {
    const { argsOf } = renderPanel({
      [SEARCH]: { rows: [], scanned: 500 },
    });
    expect(screen.getByText("No invoices issued yet.")).toBeInTheDocument();
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search invoices" }),
      {
        target: { value: "karoo" },
      }
    );
    expect(
      await screen.findByText("No invoices match that search.")
    ).toBeInTheDocument();
    expect(argsOf(SEARCH).at(-1)).toEqual({ term: "karoo" });
    expect(
      screen.getByText(/newest 500, showing at most 50/)
    ).toBeInTheDocument();
  });
});
