import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";
import type * as Sonner from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeInvoice } from "@/components/invoices/fixtures";
import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";

import AdminInvoice from "./AdminInvoice";

vi.mock("sonner", async (original) => ({
  ...(await original<typeof Sonner>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const DOCUMENT = fnName(api.admin.invoices.getDocument);
const open = (overrides = {}) => ({
  ...makeInvoice(),
  canCredit: true,
  canCorrect: true,
  remainingExVat: 48_000,
  ...overrides,
});

/**
 * Renders the page.
 *
 * @param doc - What the query answers; undefined while loading
 * @returns The spies
 */
function renderPage(doc: unknown) {
  return renderWithFixtures({
    path: "/admin/finance/invoices/:documentId",
    element: <AdminInvoice />,
    url: "/admin/finance/invoices/doc_123",
    answers: doc === undefined ? {} : { [DOCUMENT]: doc },
  });
}

const click = (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
};
const dialog = () => within(screen.getByRole("dialog"));

describe("AdminInvoice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows loading, then not found", () => {
    renderPage(undefined);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("says when there is no such document", () => {
    renderPage(null);
    expect(
      screen.getByText("We couldn't find this invoice.")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Invoices" })).toHaveAttribute(
      "href",
      "/admin/finance?tab=invoices"
    );
  });

  it("offers no correction for a finished document", () => {
    renderPage(open({ canCredit: false, canCorrect: false }));
    expect(screen.queryByText("Correct a mistake")).toBeNull();
  });

  it("issues a part credit note after checking the amount", async () => {
    const { mutation } = renderPage(open());
    mutation.mockResolvedValueOnce({ documentId: "doc_cn", number: "CN-1" });
    click("Credit note: amount or cancelled sale");

    fireEvent.click(
      dialog().getByRole("button", { name: "Issue credit note" })
    );
    expect(
      dialog().getByText("Enter an amount above zero, to the cent.")
    ).toBeInTheDocument();
    expect(dialog().getByText("Give a reason.")).toBeInTheDocument();

    fireEvent.change(dialog().getByLabelText("Amount excl. VAT"), {
      target: { value: "50000" },
    });
    fireEvent.click(
      dialog().getByRole("button", { name: "Issue credit note" })
    );
    expect(
      dialog().getByText("At most R 48 000,00 is left on this invoice.")
    ).toBeInTheDocument();
    expect(mutation).not.toHaveBeenCalled();

    fireEvent.change(dialog().getByLabelText("Amount excl. VAT"), {
      target: { value: "8 000" },
    });
    fireEvent.change(dialog().getByLabelText(/reason/i), {
      target: { value: " Agreed " },
    });
    fireEvent.click(
      dialog().getByRole("button", { name: "Issue credit note" })
    );
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Credit note CN-1 issued.");
    });
    expect(mutation.mock.calls[0]?.[1]).toEqual({
      documentId: "doc_123",
      kind: "amount",
      amountExVat: 8000,
      reason: "Agreed",
    });
    await waitFor(() => {
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/admin/finance/invoices/doc_cn"
      );
    });
  });

  it("credits a cancelled sale without an amount and shows a refusal", async () => {
    const { mutation } = renderPage(open());
    mutation.mockRejectedValueOnce(new Error("Already fully credited"));
    click("Credit note: amount or cancelled sale");
    fireEvent.click(dialog().getByRole("radio", { name: "Cancelled sale" }));
    fireEvent.change(dialog().getByLabelText(/reason/i), {
      target: { value: "Sale fell through" },
    });
    fireEvent.click(
      dialog().getByRole("button", { name: "Issue credit note" })
    );
    await waitFor(() => {
      expect(dialog().getByText("Already fully credited")).toBeInTheDocument();
    });
    expect(mutation.mock.calls[0]?.[1]).toEqual({
      documentId: "doc_123",
      kind: "cancelled",
      reason: "Sale fell through",
    });
  });

  it("confirms before issuing a corrected invoice", async () => {
    const { mutation } = renderPage(open({ canCredit: false }));
    mutation.mockRejectedValueOnce(new Error("Nothing has changed"));
    mutation.mockResolvedValueOnce({ documentId: "doc_new", number: "INV-9" });
    click("Corrected invoice: wrong name, address or VAT No.");
    expect(mutation).not.toHaveBeenCalled();

    fireEvent.click(
      dialog().getByRole("button", { name: "Issue corrected invoice" })
    );
    await waitFor(() => {
      expect(dialog().getByText("Nothing has changed")).toBeInTheDocument();
    });
    fireEvent.click(
      dialog().getByRole("button", { name: "Issue corrected invoice" })
    );
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Corrected invoice INV-9 issued."
      );
    });
    expect(mutation.mock.calls[1]?.[1]).toEqual({ documentId: "doc_123" });
  });
});
