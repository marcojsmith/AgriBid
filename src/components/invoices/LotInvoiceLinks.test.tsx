import { screen } from "@testing-library/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { describe, expect, it } from "vitest";

import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";

import { makeLink, makeSummary } from "./fixtures";
import { LotInvoiceLinks } from "./LotInvoiceLinks";

const LOT_DOCUMENTS = fnName(api.invoices.getMyLotDocuments);

/**
 * Renders the links.
 *
 * @param data - What the query answers; undefined while loading
 * @param variant - Link or button
 * @returns The spies
 */
function renderLinks(data: unknown, variant?: "link" | "button") {
  return renderWithFixtures({
    path: "/dashboard/bids",
    element: (
      <LotInvoiceLinks lotId={"lot_14" as Id<"lots">} variant={variant} />
    ),
    url: "/dashboard/bids?tab=won",
    answers: data === undefined ? {} : { [LOT_DOCUMENTS]: data },
  });
}

describe("LotInvoiceLinks", () => {
  it("shows a placeholder while loading", () => {
    renderLinks(undefined);
    expect(
      screen.getByRole("status", { name: "Loading invoices" })
    ).toBeInTheDocument();
  });

  it.each([null, { documents: [], waiting: null }])(
    "shows nothing for %j",
    (data) => {
      renderLinks(data);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByText(/invoice/i)).toBeNull();
    }
  );

  it("links every document of the lot", () => {
    renderLinks(
      {
        documents: [
          makeSummary({ status: "replaced", replacedBy: makeLink("INV-2") }),
          makeSummary({
            documentId: "doc_cn" as Id<"invoiceDocuments">,
            series: "credit_note",
            number: "CN-000007",
          }),
        ],
        waiting: null,
      },
      "button"
    );
    expect(
      screen.getByRole("link", {
        name: "Tax invoice INV-000123 (replaced)",
      })
    ).toHaveAttribute("href", "/dashboard/invoices/doc_123");
    expect(
      screen.getByRole("link", { name: "Credit note CN-000007" })
    ).toHaveAttribute("href", "/dashboard/invoices/doc_cn");
  });

  it.each([
    "recipient_name_missing",
    "recipient_address_missing",
    "recipient_vat_number_missing",
    "details_unreadable",
  ])("offers the details form when held for %s", (reason) => {
    renderLinks({ documents: [], waiting: { reason, dueAt: 0 } });
    expect(
      screen.getByText("Tax invoice not available yet")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Add your invoice details" })
    ).toHaveAttribute("href", "/account/invoice-details");
  });

  it.each(["invoicing_off", "vat_rate_unknown", "error"])(
    "only says it isn't available when held for %s",
    (reason) => {
      renderLinks({ documents: [], waiting: { reason, dueAt: 0 } });
      expect(
        screen.getByText("Tax invoice not available yet")
      ).toBeInTheDocument();
      expect(screen.queryByRole("link")).toBeNull();
    }
  );
});
