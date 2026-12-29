import { describe, expect, it } from "vitest";

import {
  makeInvoice,
  makeLink,
  makeSummary,
} from "@/components/invoices/fixtures";

import { formatSastDayMonth, formatSastLongDay } from "./dates";
import {
  cleanVatNumber,
  documentBadge,
  footNote,
  listAmount,
  listBadge,
  paidLine,
  parseCreditAmount,
  userHoldText,
} from "./invoices";

describe("invoice wording", () => {
  it("dates in SAST", () => {
    const lateNight = Date.parse("2026-12-02T23:30:00Z");
    expect(formatSastLongDay(lateNight)).toBe("3 December 2026");
    expect(formatSastDayMonth(lateNight)).toBe("3 Dec");
    expect(formatSastLongDay(Number.NaN)).toBe("");
    expect(formatSastDayMonth(Number.NaN)).toBe("");
  });

  it("says how a buyer paid and what is left off", () => {
    const doc = makeInvoice();
    expect(paidLine(doc)).toBe(
      "Paid with lot payment AB-7K2M9Q on 3 December 2026"
    );
    expect(footNote(doc)).toMatch(
      /^The hammer price \(R.400.000\) is collected/
    );
  });

  it("claims the seller's subtraction only when it is exact", () => {
    const seller = makeInvoice({
      role: "seller",
      total: 36_800,
      netPayout: 363_200,
    });
    expect(paidLine(seller)).toBe(
      "Deducted from your payout on lot payment AB-7K2M9Q"
    );
    expect(footNote(seller)).toBe(
      "Hammer price R 400 000,00 less this invoice = net payout R 363 200,00."
    );
    expect(footNote({ ...seller, netPayout: 363_000 })).toBe(
      "Hammer price R 400 000,00. Net payout R 363 000,00."
    );
    expect(footNote({ ...seller, netPayout: undefined })).toMatch(
      /^Hammer price R.400.000\.$/
    );
  });

  it("explains a credit note", () => {
    const credit = makeInvoice({
      series: "credit_note",
      reason: "Agreed price change",
      credits: makeLink("INV-000123"),
    });
    expect(paidLine(credit)).toBe("Reason: Agreed price change");
    expect(footNote(credit)).toBe(
      "This reduces tax invoice INV-000123. The invoice itself is unchanged."
    );
    expect(footNote({ ...credit, credits: undefined })).toBe(
      "The invoice itself is unchanged."
    );
  });

  it("labels each status", () => {
    expect(documentBadge(makeInvoice()).label).toBe("Paid");
    expect(documentBadge(makeInvoice({ status: "replaced" })).label).toBe(
      "Replaced"
    );
    expect(documentBadge(makeInvoice({ status: "credited" })).label).toBe(
      "Credited"
    );
    expect(
      documentBadge(makeInvoice({ status: "credited_in_part" })).label
    ).toBe("Credited in part");
    expect(documentBadge(makeInvoice({ series: "credit_note" })).label).toBe(
      "Credit"
    );
    expect(listBadge(makeSummary()).label).toBe("Issued");
    expect(
      listBadge(
        makeSummary({
          status: "replaced",
          replacedBy: makeLink("INV-000125"),
        })
      ).label
    ).toBe("Replaced by INV-000125");
    expect(listBadge(makeSummary({ series: "credit_note" })).label).toBe(
      "Credit note"
    );
  });

  it("shows credit notes with a minus in lists", () => {
    expect(listAmount("credit_note", 9_200)).toBe("− R 9 200,00");
    expect(listAmount("invoice", 9_200)).toBe("R 9 200,00");
  });

  it("only offers the form for what the recipient can fix", () => {
    expect(userHoldText("recipient_address_missing")).toContain("address");
    expect(userHoldText("invoicing_off")).toBeNull();
    expect(userHoldText("vat_rate_unknown")).toBeNull();
  });

  it("reads a VAT number and a credit amount", () => {
    expect(cleanVatNumber(" 400 000 0000 ")).toBe("4000000000");
    expect(cleanVatNumber("5000000000")).toBeNull();
    expect(parseCreditAmount("R 8 000,50")).toBe(8000.5);
    expect(parseCreditAmount("8000.5")).toBe(8000.5);
    expect(parseCreditAmount("0")).toBeNull();
    expect(parseCreditAmount("8,000.00")).toBeNull();
    expect(parseCreditAmount("1.005")).toBeNull();
    expect(parseCreditAmount("")).toBeNull();
  });
});
