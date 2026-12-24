import { fireEvent, screen, waitFor } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

import DepositStep from "./DepositStep";
import {
  makeRegistration,
  mutationMock,
  renderAt,
  resetConvexState,
  SA_DETAILS,
  setQuery,
} from "./testing";

const showToast = vi.hoisted(() => vi.fn());
const branding = vi.hoisted(
  (): {
    value: { businessInfo: { whatsapp?: string; telephone?: string } };
  } => ({
    value: { businessInfo: { whatsapp: "+27 83 700 0000" } },
  })
);
vi.mock("convex/react", async () => {
  const t = await import("./testing");
  return { useQuery: t.mockUseQuery, useMutation: t.mockUseMutation };
});
vi.mock("@/components/ds/showToast", () => ({ showToast }));
vi.mock("@/hooks/useBranding", () => ({ useBranding: () => branding.value }));

const BANK = {
  bank: "FNB",
  accountName: "AgriBid (Pty) Ltd",
  accountNumber: "62000000001",
  branchCode: "250655",
};
const NBSP = " ";
const UNDER_REVIEW = { kind: "under_review", depositReceived: false } as const;

/**
 * Renders the deposit step.
 *
 * @param entry - The URL
 */
function renderStep(entry = "/register/deposit") {
  renderAt(<DepositStep />, "/register/deposit", entry);
}

describe("DepositStep", () => {
  beforeEach(() => {
    resetConvexState();
    showToast.mockReset();
    branding.value = { businessInfo: { whatsapp: "+27 83 700 0000" } };
    setQuery(api.admin.platformSettings.getDepositBankDetails, BANK);
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({
        eligibility: UNDER_REVIEW,
        details: SA_DETAILS,
        deposit: { reference: "AB-7K3F2", status: "awaiting", amount: 5000 },
      })
    );
    mutationMock(api.registration.startMyDeposit).mockResolvedValue({
      reference: "AB-NEW99",
    });
    mutationMock(api.registration.claimMyDepositPaid).mockResolvedValue({
      success: true,
    });
  });

  it("shows the heading, refund copy and 4-step progress", () => {
    renderStep();
    expect(
      screen.getByRole("group", { name: "Step 4 of 4, Deposit" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: `Pay your R${NBSP}5${NBSP}000 deposit`,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "You only need it to bid. If you win, it counts towards payment. To get it back, ask for a refund under Account, Deposit. We refund within 3 working days of your request."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText("Refunds go back to the account you paid from.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/Sample data/)).toBeNull();
  });

  it("renders the bank details and the reference with copy buttons", () => {
    renderStep();
    expect(
      screen.getByRole("heading", { name: "Pay by EFT" })
    ).toBeInTheDocument();
    for (const value of Object.values(BANK)) {
      expect(screen.getByText(value)).toBeInTheDocument();
    }
    expect(screen.getByText("AB-7K3F2")).toBeInTheDocument();
    for (const label of [
      "Bank",
      "Account name",
      "Account number",
      "Branch code",
      "Reference. Use exactly",
    ]) {
      expect(
        screen.getByRole("button", { name: `Copy ${label}` })
      ).toBeInTheDocument();
    }
  });

  it("says when a claimed deposit is confirmed, with no second I've paid", () => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({
        eligibility: UNDER_REVIEW,
        details: SA_DETAILS,
        deposit: {
          reference: "AB-7K3F2",
          status: "paid_claimed",
          amount: 5000,
        },
      })
    );
    renderStep();
    expect(
      screen.getByText(
        "We're checking your deposit payment. We confirm deposits within 1 business day and notify you."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "I've paid" })).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "Your deposit" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /^Pay (by|your)/ })
    ).toBeNull();
    expect(screen.getByText(BANK.accountNumber)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Send proof of payment/ })
    ).toBeInTheDocument();
    expect(screen.getByText("AB-7K3F2")).toBeInTheDocument();
  });

  it("does not start a deposit when one already exists", () => {
    renderStep();
    expect(
      mutationMock(api.registration.startMyDeposit)
    ).not.toHaveBeenCalled();
  });

  it("starts the deposit on mount when there is none and shows the new reference", async () => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({ eligibility: UNDER_REVIEW, details: SA_DETAILS })
    );
    renderStep();
    expect(await screen.findByText("AB-NEW99")).toBeInTheDocument();
    expect(
      mutationMock(api.registration.startMyDeposit)
    ).toHaveBeenCalledOnce();
  });

  it("shows an error toast when the reference can't be created", async () => {
    mutationMock(api.registration.startMyDeposit).mockRejectedValue(
      new Error("nope")
    );
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({ eligibility: UNDER_REVIEW, details: SA_DETAILS })
    );
    renderStep();
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(expect.any(String), "error");
    });
    expect(screen.getByRole("button", { name: "I've paid" })).toBeDisabled();
  });

  it("offers Try again and shows the reference once it works", async () => {
    const start = mutationMock(api.registration.startMyDeposit);
    start.mockRejectedValueOnce(new Error("nope"));
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({ eligibility: UNDER_REVIEW, details: SA_DETAILS })
    );
    renderStep();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("AB-NEW99")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("builds the WhatsApp link from the business number and the reference", () => {
    branding.value = { businessInfo: { whatsapp: "083 700 0000" } };
    renderStep();
    const link = screen.getByRole("link", {
      name: /Send proof of payment on WhatsApp/,
    });
    expect(link).toHaveAttribute(
      "href",
      "https://wa.me/27837000000?text=Proof%20of%20payment%20AB-7K3F2"
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each([undefined, "123"])(
    "hides the WhatsApp button for an absent or unusable number (%s)",
    (whatsapp) => {
      branding.value = { businessInfo: { whatsapp } };
      renderStep();
      expect(
        screen.queryByRole("link", { name: /Send proof of payment/ })
      ).toBeNull();
    }
  );

  it("replaces the bank rows with a warning when any field is missing, keeping the reference", () => {
    branding.value = { businessInfo: { whatsapp: "083 700 0000" } };
    setQuery(api.admin.platformSettings.getDepositBankDetails, {
      ...BANK,
      branchCode: null,
    });
    renderStep();
    const banner = screen.getByRole("alert");
    expect(banner.closest("[data-slot=banner]")).toHaveAttribute(
      "data-kind",
      "warn"
    );
    expect(screen.queryByText("FNB")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy Bank" })).toBeNull();
    expect(screen.getByText("AB-7K3F2")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Ask for bank details on WhatsApp" })
    ).toHaveAttribute(
      "href",
      `https://wa.me/27837000000?text=${encodeURIComponent("Please confirm the bank details for my payment, reference AB-7K3F2")}`
    );
    expect(
      screen.queryByRole("link", { name: /Send proof of payment/ })
    ).toBeNull();
  });

  it("offers a configured phone when EFT details and WhatsApp are unusable", () => {
    branding.value = {
      businessInfo: { whatsapp: "+", telephone: "021 555 0100" },
    };
    setQuery(api.admin.platformSettings.getDepositBankDetails, {
      ...BANK,
      bank: "  ",
    });
    renderStep();
    expect(
      screen.getByRole("link", { name: "Call us for bank details" })
    ).toHaveAttribute("href", "tel:+27215550100");
    expect(screen.queryByText(BANK.accountNumber)).toBeNull();
  });

  it("offers Help and still lets a buyer report a deposit already paid", async () => {
    branding.value = { businessInfo: { whatsapp: "123", telephone: "+" } };
    setQuery(api.admin.platformSettings.getDepositBankDetails, {
      ...BANK,
      accountNumber: "broken",
    });
    renderStep("/register/deposit?callbackUrl=%2Fauction%2Fabc");
    expect(
      screen.getByRole("link", { name: "Get payment help" })
    ).toHaveAttribute("href", "/support");
    expect(screen.queryByText("broken")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "I've paid" }));
    await waitFor(() => {
      expect(
        mutationMock(api.registration.claimMyDepositPaid)
      ).toHaveBeenCalledOnce();
      expect(screen.getByTestId("loc")).toHaveTextContent(
        "/register/status?callbackUrl=%2Fauction%2Fabc"
      );
    });
  });

  it("I've paid calls the mutation and goes to the status page", async () => {
    renderStep("/register/deposit?callbackUrl=%2Fauction%2Fabc");
    fireEvent.click(screen.getByRole("button", { name: "I've paid" }));
    await waitFor(() => {
      expect(screen.getByTestId("loc")).toHaveTextContent(
        "/register/status?callbackUrl=%2Fauction%2Fabc"
      );
    });
    expect(
      mutationMock(api.registration.claimMyDepositPaid)
    ).toHaveBeenCalledOnce();
  });

  it("shows an error toast and stays when I've paid fails", async () => {
    mutationMock(api.registration.claimMyDepositPaid).mockRejectedValue(
      new Error("x")
    );
    renderStep();
    fireEvent.click(screen.getByRole("button", { name: "I've paid" }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(expect.any(String), "error");
    });
    expect(screen.queryByTestId("loc")).toBeNull();
  });

  it("I'll pay later links to the status page", () => {
    renderStep("/register/deposit?callbackUrl=%2Fauction%2Fabc");
    expect(
      screen.getByRole("link", { name: "I'll pay later" })
    ).toHaveAttribute("href", "/register/status?callbackUrl=%2Fauction%2Fabc");
  });

  it("redirects to status when the deposit is off", () => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({
        eligibility: UNDER_REVIEW,
        depositSettings: { enabled: false, amount: 5000, refundDays: 3 },
      })
    );
    renderStep();
    expect(screen.getByTestId("loc")).toHaveTextContent("/register/status");
  });

  it("only lets a buyer report an existing awaiting deposit after deposits are switched off", async () => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({
        eligibility: { kind: "ok" },
        deposit: { reference: "AB-7K3F2", status: "awaiting", amount: 5000 },
        depositSettings: { enabled: false, amount: 5000, refundDays: 3 },
      })
    );
    renderStep();
    expect(
      screen.getByText(/A deposit is no longer required to bid/)
    ).toBeInTheDocument();
    expect(screen.getByText("AB-7K3F2")).toBeInTheDocument();
    expect(screen.queryByText(BANK.accountNumber)).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Ask for bank details on WhatsApp" })
    ).toBeNull();
    expect(
      mutationMock(api.registration.startMyDeposit)
    ).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "I've paid" }));
    await waitFor(() =>
      expect(screen.getByTestId("loc")).toHaveTextContent("/register/status")
    );
    expect(
      mutationMock(api.registration.claimMyDepositPaid)
    ).toHaveBeenCalledOnce();
  });

  it("redirects a refunded deposit when deposits are off", () => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({
        eligibility: { kind: "ok" },
        deposit: { reference: "AB-7K3F2", status: "refunded", amount: 5000 },
        depositSettings: { enabled: false, amount: 5000, refundDays: 3 },
      })
    );
    renderStep();
    expect(screen.getByTestId("loc")).toHaveTextContent("/register/status");
  });

  it("keeps the claimed reference and confirmation text available while deposits are off", () => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({
        eligibility: { kind: "ok" },
        deposit: {
          reference: "AB-7K3F2",
          status: "paid_claimed",
          amount: 5000,
        },
        depositSettings: { enabled: false, amount: 5000, refundDays: 3 },
      })
    );
    renderStep();
    expect(
      screen.getByText(/We're checking your deposit payment/)
    ).toBeInTheDocument();
    expect(screen.getByText("AB-7K3F2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "I've paid" })).toBeNull();
    expect(screen.queryByText(BANK.accountNumber)).toBeNull();
  });

  it("redirects to status once the deposit is received", () => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({
        eligibility: UNDER_REVIEW,
        deposit: { reference: "AB-7K3F2", status: "received", amount: 5000 },
      })
    );
    renderStep();
    expect(screen.getByTestId("loc")).toHaveTextContent("/register/status");
  });

  it("redirects an unfinished registration to its step without creating a deposit", () => {
    setQuery(api.registration.getMyRegistration, makeRegistration());
    renderStep();
    expect(screen.getByTestId("loc")).toHaveTextContent("/register/details");
    expect(
      mutationMock(api.registration.startMyDeposit)
    ).not.toHaveBeenCalled();
  });

  it("shows a loading state while the bank details load", () => {
    resetConvexState();
    setQuery(api.registration.getMyRegistration, makeRegistration());
    renderStep();
    expect(screen.getByLabelText("Loading deposit...")).toBeInTheDocument();
  });
});
