import { fireEvent, screen, waitFor } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Registration } from "@/lib/registrationCopy";

import AddressStep from "./AddressStep";
import DepositStep from "./DepositStep";
import DetailsStep from "./DetailsStep";
import IdStep from "./IdStep";
import RegistrationStatus from "./RegistrationStatus";
import {
  makeDoc,
  makeRegistration,
  mutationMock,
  renderAt,
  resetConvexState,
  SA_DETAILS,
  setQuery,
} from "./testing";

vi.mock("convex/react", async () => {
  const t = await import("./testing");
  return { useQuery: t.mockUseQuery, useMutation: t.mockUseMutation };
});
vi.mock("@/hooks/useBranding", () => ({ useBranding: () => undefined }));
vi.mock("@/hooks/useDocumentPreview", () => ({
  useDocumentPreview: () => ({ isPdf: false, loading: false }),
}));
vi.mock("@/hooks/useRegistrationUpload", () => ({
  useRegistrationUpload: () => ({
    upload: vi.fn(),
    uploadingKind: null,
    error: null,
  }),
}));

const SELL = `?callbackUrl=${encodeURIComponent("/sell?edit=abc&step=4")}`;
const BUY = `?callbackUrl=${encodeURIComponent("/")}`;
const DOCS = [
  makeDoc("id_front"),
  makeDoc("id_back"),
  makeDoc("proof_of_address"),
];
const OFF = { enabled: false, amount: 5000, refundDays: 3 };
const APPROVED =
  "Your documents are approved. You don't need a deposit to sell.";
const DUE = { kind: "deposit_due", amount: 5000 } as const;
const UNDER_REVIEW = { kind: "under_review", depositReceived: false } as const;

/**
 * Sets the registration the pages read.
 *
 * @param overrides - Fields to replace
 */
function given(overrides: Parameters<typeof makeRegistration>[0]) {
  setQuery(
    api.registration.getMyRegistration,
    makeRegistration({ details: SA_DETAILS, documents: DOCS, ...overrides })
  );
}

/**
 * Renders the status page.
 *
 * @param query - The query string
 */
function renderStatus(query: string) {
  renderAt(
    <RegistrationStatus />,
    "/register/status",
    `/register/status${query}`
  );
}

beforeEach(() => {
  resetConvexState();
  setQuery(api.admin.platformSettings.getDepositBankDetails, {
    bank: "FNB",
    accountName: "AgriBid",
    accountNumber: "1",
    branchCode: "2",
  });
});

describe("registration steps on the way to selling", () => {
  it.each([
    ["seller, deposit on", SELL, undefined, 3],
    ["seller, deposit off", SELL, OFF, 3],
    ["buyer, deposit on", BUY, undefined, 4],
    ["buyer, deposit off", BUY, OFF, 3],
    ["seller back without the path", "", undefined, 4],
  ])("%s: details and ID count %#", (_name, query, settings, total) => {
    const overrides: Partial<Registration> = settings
      ? { depositSettings: settings }
      : {};
    given({
      eligibility: { kind: "incomplete", step: 2, totalSteps: 4 },
      documents: [],
      ...overrides,
    });
    renderAt(<DetailsStep />, "/register/details", `/register/details${query}`);
    expect(
      screen.getByRole("group", { name: `Step 1 of ${String(total)}, Details` })
    ).toBeInTheDocument();
    renderAt(<IdStep />, "/register/id", `/register/id${query}`);
    expect(
      screen.getByRole("group", { name: `Step 2 of ${String(total)}, ID` })
    ).toBeInTheDocument();
  });

  it("sends a seller from the address step to the status page, keeping the path", async () => {
    given({
      eligibility: { kind: "incomplete", step: 3, totalSteps: 4 },
    });
    mutationMock(api.registration.submitMyDocuments).mockResolvedValue({
      submittedAt: 1,
    });
    renderAt(<AddressStep />, "/register/address", `/register/address${SELL}`);
    expect(
      screen.getByRole("group", { name: "Step 3 of 3, Address" })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send documents" }));
    await waitFor(() => {
      expect(screen.getByTestId("loc")).toHaveTextContent(
        `/register/status${SELL}`
      );
    });
  });

  it("redirects a seller away from the deposit step without creating a reference", () => {
    given({ eligibility: UNDER_REVIEW });
    renderAt(<DepositStep />, "/register/deposit", `/register/deposit${SELL}`);
    expect(screen.getByTestId("loc")).toHaveTextContent(
      `/register/status${SELL}`
    );
    expect(
      mutationMock(api.registration.startMyDeposit)
    ).not.toHaveBeenCalled();
  });

  it("says on the deposit step that the deposit is for bidding only", () => {
    given({
      eligibility: UNDER_REVIEW,
      deposit: { reference: "AB-1", status: "awaiting", amount: 5000 },
    });
    renderAt(<DepositStep />, "/register/deposit", "/register/deposit");
    expect(screen.getByText(/^You only need it to bid\./)).toBeInTheDocument();
  });
});

describe("status page on the way to selling", () => {
  it.each([
    ["deposit on", DUE, undefined],
    ["deposit off", { kind: "ok" } as const, OFF],
  ])("approved seller, %s", (_name, eligibility, settings) => {
    given({
      eligibility,
      ...(settings ? { depositSettings: settings } : {}),
    });
    renderStatus(SELL);
    expect(screen.getByText(APPROVED)).toBeInTheDocument();
    expect(screen.queryByText("Deposit")).not.toBeInTheDocument();
    expect(screen.queryByText(/to bid/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to selling" })
    ).toHaveAttribute("href", "/sell?edit=abc&step=4");
  });

  it("seller under review: no deposit row and nothing about paying", () => {
    given({ eligibility: UNDER_REVIEW });
    renderStatus(SELL);
    expect(screen.queryByText("Deposit")).not.toBeInTheDocument();
    expect(screen.queryByText("Pay now")).not.toBeInTheDocument();
    expect(
      screen.getByText("We notify you when it's done.")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to selling" })
    ).toBeInTheDocument();
  });

  it.each([
    ["paid_claimed", DUE, "R 5 000 · payment being checked"],
    ["received", { kind: "ok" }, "R 5 000 received"],
    [
      "refund_requested",
      { kind: "refund_requested" },
      "R 5 000 · Refund requested",
    ],
  ] as const)("shows a seller's %s deposit", (status, eligibility, rowText) => {
    given({
      eligibility,
      deposit: { reference: "AB-1", status, amount: 5000 },
    });
    renderStatus(SELL);
    expect(screen.getByText("Deposit")).toBeInTheDocument();
    expect(screen.getByText(rowText)).toBeInTheDocument();
    expect(screen.getByText(APPROVED)).toBeInTheDocument();
  });

  it("suspended seller: says they can't send lots, not that they're approved", () => {
    given({ eligibility: { kind: "suspended" } });
    renderStatus(SELL);
    expect(
      screen.getByText("Your account is suspended. You can't bid or send lots.")
    ).toBeInTheDocument();
    expect(screen.queryByText(APPROVED)).not.toBeInTheDocument();
  });

  it.each(["awaiting", "refunded"] as const)(
    "leaves out a seller's %s deposit",
    (status) => {
      given({
        eligibility: DUE,
        deposit: { reference: "AB-1", status, amount: 5000 },
      });
      renderStatus(SELL);
      expect(screen.queryByText("Deposit")).not.toBeInTheDocument();
    }
  );

  it.each([
    ["buyer", BUY],
    ["seller back without the path", ""],
  ])("%s: the deposit is shown as needed to bid", (_name, query) => {
    given({ eligibility: DUE });
    renderStatus(query);
    expect(screen.getByText(/needed to bid, not yet received/)).toBeVisible();
    expect(
      screen.getByText(/^Pay your R.*deposit to bid\.$/)
    ).toBeInTheDocument();
    expect(screen.queryByText(APPROVED)).not.toBeInTheDocument();
  });
});
