import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { api } from "convex/_generated/api";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  mutationMock,
  resetConvexState,
  setQuery,
} from "@/pages/register/testing";

import { PAYMENT_CONFIRMATION_WAIT_TEXT } from "../../../convex/constants";
import { fixtureLotId, makeWonRow } from "./fixtures";
import { WonRow } from "./WonRow";

const showToast = vi.hoisted(() => vi.fn());
const branding = vi.hoisted(
  (): {
    value: { businessInfo: { whatsapp?: string; telephone?: string } };
  } => ({
    value: { businessInfo: { whatsapp: "+27 83 700 0000" } },
  })
);
vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  return {
    useQuery: t.mockUseQuery,
    useMutation: t.mockUseMutation,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  };
});
vi.mock("@/components/ds/showToast", () => ({ showToast }));
vi.mock("@/hooks/useBranding", () => ({ useBranding: () => branding.value }));

const NOW = Date.UTC(2026, 10, 25, 6, 30);
const BANK = {
  bank: "FNB",
  accountName: "AgriBid (Pty) Ltd",
  accountNumber: "62000000001",
  branchCode: "250655",
};

/**
 * Renders a won row.
 *
 * @param row - The row
 */
function renderRow(row: ReturnType<typeof makeWonRow>) {
  render(
    <MemoryRouter>
      <WonRow row={row} />
    </MemoryRouter>
  );
}

describe("WonRow", () => {
  beforeEach(() => {
    resetConvexState();
    showToast.mockReset();
    branding.value = { businessInfo: { whatsapp: "+27 83 700 0000" } };
    setQuery(api.admin.platformSettings.getDepositBankDetails, BANK);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the pay summary, the steps and the collection note for an unpaid lot", () => {
    renderRow(makeWonRow(NOW));
    expect(screen.getByText("Won")).toBeVisible();
    expect(screen.getByText("Lot 1")).toBeVisible();
    expect(screen.getByText("1998 · Mthatha")).toBeVisible();
    expect(screen.getByText("Closed Tue 24 Nov, 12:30")).toBeVisible();
    const summary = screen.getByText("Your bid").closest("dl");
    expect(summary?.textContent.replaceAll(" ", " ")).toBe(
      "Your bidR 92 000Buyer's premiumR 11 040VAT on the premiumR 1 656TotalR 104 696Deposit paid−R 5 000To payR 99 696"
    );
    const steps = screen.getByRole("list", { name: "Payment steps" });
    expect(steps.textContent).toContain("Pay");
    expect(steps.textContent).toContain("by Thu 26 Nov");
    expect(steps.textContent).toContain(
      "within 7 days of confirmation. The address shows then."
    );
    expect(steps.textContent).toContain(PAYMENT_CONFIRMATION_WAIT_TEXT);
    expect(screen.getByRole("button", { name: "Pay by EFT" })).toBeVisible();
  });

  it("leaves the deposit line out when no deposit was credited", () => {
    renderRow(makeWonRow(NOW, { depositCredit: 0, amountDue: 104_696 }));
    expect(screen.queryByText("Deposit paid")).toBeNull();
  });

  it("opens the EFT sheet with the bank rows and the lot's own reference", () => {
    branding.value = { businessInfo: { whatsapp: "083 700 0000" } };
    renderRow(makeWonRow(NOW));
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    expect(screen.getByText(/^Pay R.99.696$/)).toBeVisible();
    expect(
      screen.getByText(
        /By EFT by Thu 26 Nov\. Your R.5.000 deposit is already counted\./
      )
    ).toBeVisible();
    expect(screen.getByText("FNB")).toBeVisible();
    expect(screen.getByText("62000000001")).toBeVisible();
    expect(screen.getByText("AB-1042")).toBeVisible();
    expect(
      screen.getByRole("link", { name: /Send proof of payment on WhatsApp/ })
    ).toHaveAttribute(
      "href",
      `https://wa.me/27837000000?text=${encodeURIComponent("Proof of payment AB-1042")}`
    );
  });

  it("offers bank-details help on WhatsApp when EFT details are unavailable", () => {
    setQuery(api.admin.platformSettings.getDepositBankDetails, {
      ...BANK,
      accountNumber: null,
    });
    renderRow(makeWonRow(NOW));
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("alert")).toHaveTextContent(/Bank details/);
    expect(
      dialog.getByRole("link", { name: "Ask for bank details on WhatsApp" })
    ).toHaveAttribute(
      "href",
      `https://wa.me/27837000000?text=${encodeURIComponent("Please confirm the bank details for my payment, reference AB-1042")}`
    );
    expect(
      dialog.queryByRole("link", { name: /Send proof of payment/ })
    ).toBeNull();
    expect(screen.getByText("AB-1042")).toBeVisible();
  });

  it("offers a usable business phone in the sheet if EFT details are missing", () => {
    branding.value = {
      businessInfo: { whatsapp: "abc", telephone: "021 555 0100" },
    };
    setQuery(api.admin.platformSettings.getDepositBankDetails, {
      ...BANK,
      branchCode: " ",
    });
    renderRow(makeWonRow(NOW));
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(
      dialog.getByRole("link", { name: "Call us for bank details" })
    ).toHaveAttribute("href", "tel:+27215550100");
    expect(dialog.queryByText(BANK.accountNumber)).toBeNull();
  });

  it("offers Help and still lets the buyer report a won-lot payment without EFT details", async () => {
    branding.value = { businessInfo: {} };
    setQuery(api.admin.platformSettings.getDepositBankDetails, {
      ...BANK,
      accountNumber: null,
    });
    const claim = mutationMock(api.lotPayments.claimLotPaid);
    renderRow(makeWonRow(NOW));
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(
      dialog.getByRole("link", { name: "Get payment help" })
    ).toHaveAttribute("href", "/support");
    fireEvent.click(dialog.getByRole("button", { name: "I've paid" }));
    await waitFor(() => {
      expect(claim).toHaveBeenCalledWith({ lotId: fixtureLotId("jcb3cx") });
    });
  });

  it("shows a skeleton while the bank details load and no WhatsApp link without a number", () => {
    setQuery(api.admin.platformSettings.getDepositBankDetails, undefined);
    renderRow(makeWonRow(NOW));
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    expect(screen.queryByText("FNB")).toBeNull();
    expect(screen.getByRole("button", { name: "I've paid" })).toBeVisible();
  });

  it("omits the deposit sentence and the WhatsApp link when there is neither", () => {
    branding.value = { businessInfo: {} };
    renderRow(makeWonRow(NOW, { depositCredit: 0 }));
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    expect(screen.queryByText(/deposit is already counted/)).toBeNull();
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
  });

  it('records the payment with "I\'ve paid" and closes the sheet', async () => {
    const claim = mutationMock(api.lotPayments.claimLotPaid);
    claim.mockResolvedValue({ success: true });
    renderRow(makeWonRow(NOW));
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    fireEvent.click(screen.getByRole("button", { name: "I've paid" }));
    await waitFor(() => {
      expect(claim).toHaveBeenCalledWith({ lotId: fixtureLotId("jcb3cx") });
    });
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        `Thanks. ${PAYMENT_CONFIRMATION_WAIT_TEXT}`
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "I've paid" })).toBeNull();
    });
  });

  it("keeps the sheet open and shows an error when the claim fails", async () => {
    mutationMock(api.lotPayments.claimLotPaid).mockRejectedValue(
      new Error("Nope")
    );
    renderRow(makeWonRow(NOW));
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    fireEvent.click(screen.getByRole("button", { name: "I've paid" }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(expect.any(String), "error");
    });
    expect(screen.getByRole("button", { name: "I've paid" })).toBeVisible();
  });

  it("shows a claimed payment as being checked, with no Pay button", () => {
    renderRow(
      makeWonRow(NOW, {
        status: "paid_claimed",
        paidClaimedAt: Date.UTC(2026, 10, 24, 13, 10),
      })
    );
    expect(screen.getByText("Awaiting confirmation")).toBeVisible();
    expect(screen.queryByText("To pay")).toBeNull();
    expect(
      screen.getByText("Amount reported").parentElement?.textContent
    ).toMatch(/R.99.696/);
    expect(screen.queryByRole("button", { name: "Pay by EFT" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Payment details" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      "Awaiting confirmation"
    );
    expect(screen.queryByText(/^Pay R/)).toBeNull();
    expect(screen.getByText("AB-1042")).toBeVisible();
    expect(screen.queryByRole("button", { name: "I've paid" })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    const steps = screen.getByRole("list", { name: "Payment steps" });
    expect(steps.textContent).toContain("Tue 24 Nov, 15:10");
    expect(steps.querySelector('[aria-current="step"]')?.textContent).toContain(
      "We confirm"
    );
  });

  it("shows a paid lot with its collection card", () => {
    setQuery(api.lotPayments.getMyCollectionDetails, {
      sellerName: "Thandi N.",
      sellerPhone: "082 555 0188",
      collectionAddress: "Farm Rietfontein, Mthatha, Eastern Cape",
      collectBy: Date.UTC(2026, 11, 1, 9, 0),
    });
    renderRow(
      makeWonRow(NOW, {
        status: "confirmed",
        paidClaimedAt: Date.UTC(2026, 10, 24, 13, 10),
        confirmedAt: Date.UTC(2026, 10, 24, 13, 10),
        collectBy: Date.UTC(2026, 11, 1, 9, 0),
      })
    );
    expect(screen.getAllByText("Paid")).toHaveLength(2);
    expect(screen.getByText("Won at")).toBeVisible();
    expect(
      screen.getByText("Payment received Tue 24 Nov, 15:10")
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Pay by EFT" })).toBeNull();
    expect(screen.getByText("Tue 1 Dec")).toBeVisible();
    expect(
      screen.getByRole("list", { name: "Payment steps" }).textContent
    ).toContain("by Tue 1 Dec");
    expect(
      screen.getByText("Farm Rietfontein, Mthatha, Eastern Cape")
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "082 555 0188" })).toHaveAttribute(
      "href",
      "tel:0825550188"
    );
  });

  it("opens the transport quote sheet for the lot", () => {
    renderRow(makeWonRow(NOW));
    fireEvent.click(
      screen.getByRole("button", { name: "Request a transport quote" })
    );
    expect(screen.getByText("JCB 3CX 4x4 TLB · Lot 1")).toBeVisible();
  });

  it("shows the VAT rate in the breakdown when it is known", () => {
    setQuery(api.admin.getVatRate, { vatRatePct: 15 });
    renderRow(makeWonRow(NOW));
    expect(screen.getByText("VAT 15% on the premium")).toBeVisible();
    expect(screen.getByText("Buyer's premium")).toBeVisible();
  });

  it("closes the pay sheet when the payment gets confirmed underneath it", () => {
    const row = makeWonRow(NOW);
    const view = render(
      <MemoryRouter>
        <WonRow row={row} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    expect(screen.getByRole("button", { name: "I've paid" })).toBeVisible();
    view.rerender(
      <MemoryRouter>
        <WonRow row={{ ...row, status: "confirmed", confirmedAt: NOW }} />
      </MemoryRouter>
    );
    expect(screen.queryByRole("button", { name: "I've paid" })).toBeNull();
  });

  it("keeps a claimed payment read-only while its sheet closes on confirmation", () => {
    const computeStyle = window.getComputedStyle.bind(window);
    const styleSpy = vi
      .spyOn(window, "getComputedStyle")
      .mockImplementation((element, pseudo) => {
        const style = computeStyle(element, pseudo);
        if (element.getAttribute("data-slot") === "bottom-sheet") {
          // Radix reads live computed styles to keep the exiting sheet mounted.
          Object.defineProperty(style, "animationName", {
            get: () =>
              element.getAttribute("data-state") === "closed" ? "exit" : "none",
          });
        }
        return style;
      });
    try {
      const row = makeWonRow(NOW, {
        status: "paid_claimed",
        paidClaimedAt: NOW,
      });
      const view = render(
        <MemoryRouter>
          <WonRow row={row} />
        </MemoryRouter>
      );
      fireEvent.click(screen.getByRole("button", { name: "Payment details" }));
      const dialog = screen.getByRole("dialog");
      view.rerender(
        <MemoryRouter>
          <WonRow row={{ ...row, status: "confirmed", confirmedAt: NOW }} />
        </MemoryRouter>
      );
      expect(dialog).toBeInTheDocument();
      expect(dialog).toHaveAttribute("data-state", "closed");
      expect(dialog).toHaveAccessibleName("Awaiting confirmation");
      expect(
        within(dialog).queryByRole("button", { name: "I've paid" })
      ).toBeNull();
    } finally {
      styleSpy.mockRestore();
    }
  });

  it("is not late on the pay-by day, even after the time of day", () => {
    renderRow(makeWonRow(NOW, { payBy: NOW - 60_000 }));
    expect(screen.queryByText(/Overdue/)).toBeNull();
    expect(
      screen.getByRole("list", { name: "Payment steps" }).textContent
    ).toContain("by Wed 25 Nov");
  });

  it("says a late payment is overdue on the step and in the sheet", () => {
    branding.value = { businessInfo: { whatsapp: "083 700 0000" } };
    renderRow(makeWonRow(NOW, { payBy: NOW - 24 * 60 * 60 * 1000 }));
    expect(
      screen.getByRole("list", { name: "Payment steps" }).textContent
    ).toContain("Overdue. Was due Tue 24 Nov");
    fireEvent.click(screen.getByRole("button", { name: "Pay by EFT" }));
    expect(
      screen.getByText(
        /^Overdue: this was due Tue 24 Nov\. Pay by EFT now, or contact us if you need more time\./
      )
    ).toBeVisible();
    expect(screen.queryByText(/By EFT by/)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Ask for more time on WhatsApp" })
    ).toHaveAttribute(
      "href",
      `https://wa.me/27837000000?text=${encodeURIComponent("I need more time to pay, reference AB-1042")}`
    );
    expect(screen.getByRole("button", { name: "I've paid" })).toBeVisible();
  });

  it("never calls a claimed payment late, and says to wait", () => {
    renderRow(
      makeWonRow(NOW, {
        status: "paid_claimed",
        paidClaimedAt: NOW,
        payBy: NOW - 3 * 24 * 60 * 60 * 1000,
      })
    );
    expect(screen.queryByText(/Overdue/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Payment details" }));
    expect(screen.queryByText(/By EFT|Overdue/)).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain(
      PAYMENT_CONFIRMATION_WAIT_TEXT
    );
  });

  it.each(["awaiting", "paid_claimed", "confirmed"] as const)(
    "has exactly one help link, with the reference, when %s",
    (status) => {
      setQuery(api.lotPayments.getMyCollectionDetails, null);
      renderRow(makeWonRow(NOW, { status, confirmedAt: NOW }));
      const links = screen.getAllByRole("link", {
        name: "Get help on WhatsApp",
      });
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveAttribute(
        "href",
        `https://wa.me/27837000000?text=${encodeURIComponent("Help with my won lot, reference AB-1042")}`
      );
    }
  );

  it.each([undefined, "123"])(
    "offers the phone when WhatsApp is unavailable (%s)",
    (whatsapp) => {
      branding.value = {
        businessInfo: { whatsapp, telephone: "021 555 0100" },
      };
      renderRow(makeWonRow(NOW));
      expect(
        screen.getByRole("link", { name: "Call us for help" })
      ).toHaveAttribute("href", "tel:+27215550100");
    }
  );

  it.each([{}, { whatsapp: "123", telephone: "021" }])(
    "falls back to the support page with unusable contacts (%o)",
    (businessInfo) => {
      branding.value = { businessInfo };
      renderRow(makeWonRow(NOW));
      expect(
        screen.getByRole("link", { name: "Contact us for help" })
      ).toHaveAttribute("href", "/support");
    }
  );
});
