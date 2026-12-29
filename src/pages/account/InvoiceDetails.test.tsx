import { fireEvent, screen, waitFor } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";
import type * as Sonner from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";

import InvoiceDetails from "./InvoiceDetails";

vi.mock("sonner", async (original) => ({
  ...(await original<typeof Sonner>()),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/components/ds/showToast", () => ({ showToast: vi.fn() }));
const { showToast } = await import("@/components/ds/showToast");

const DETAILS = fnName(api.invoices.getMyInvoiceDetails);

const HELD = {
  name: "Karoo Boerdery",
  streetAddress: "",
  town: "",
  postalCode: "",
  vatNumber: "",
  vatRegistered: false,
  missing: ["streetAddress", "town", "postalCode"],
};

/**
 * Renders the page.
 *
 * @param details - What the query answers; undefined while loading
 * @param state - Router state
 * @returns The spies
 */
function renderPage(details: unknown, state?: unknown) {
  return renderWithFixtures({
    path: "/account/invoice-details",
    element: <InvoiceDetails />,
    url: "/account/invoice-details",
    state,
    answers: details === undefined ? {} : { [DETAILS]: details },
  });
}

const type = (label: RegExp | string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const save = () => {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
};
const fill = () => {
  type("Street address", "2 Farm Lane");
  type("Town", "Beaufort West");
  type("Postal code", "6970");
};

describe("InvoiceDetails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a placeholder while loading", () => {
    renderPage(undefined);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("says so when the details can't be loaded", () => {
    renderPage(null);
    expect(
      screen.getByText("We couldn't load your details.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("prefills what is held and refuses blanks", () => {
    const { mutation } = renderPage(HELD);
    expect(screen.getByLabelText("Registered name")).toHaveValue(
      "Karoo Boerdery"
    );
    save();
    expect(screen.getByText("Enter your street address.")).toBeInTheDocument();
    expect(screen.getByText("Enter your town.")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid postal code.")).toBeInTheDocument();
    expect(screen.queryByText("Enter your VAT number.")).toBeNull();
    expect(mutation).not.toHaveBeenCalled();
  });

  it("requires the VAT number of a registered user and checks it", () => {
    const { mutation } = renderPage({ ...HELD, vatRegistered: true });
    fill();
    save();
    expect(screen.getByText("Enter your VAT number.")).toBeInTheDocument();
    type("VAT number", "123");
    save();
    expect(
      screen.getByText("A VAT number is 10 digits and starts with 4.")
    ).toBeInTheDocument();
    expect(mutation).not.toHaveBeenCalled();
  });

  it("saves, says what became ready and returns", async () => {
    const { mutation } = renderPage(HELD, { back: "/dashboard/bids?tab=won" });
    mutation.mockResolvedValueOnce({ issued: 1 });
    expect(screen.getByRole("link", { name: "My bids" })).toHaveAttribute(
      "href",
      "/dashboard/bids?tab=won"
    );
    fill();
    save();

    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Saved. Your tax invoice is ready."
      );
    });
    expect(mutation.mock.calls[0]?.[1]).toEqual({
      name: "Karoo Boerdery",
      streetAddress: "2 Farm Lane",
      town: "Beaufort West",
      postalCode: "6970",
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps the form and shows why a save failed", async () => {
    const { mutation } = renderPage(HELD, { back: "https://evil.test" });
    mutation.mockRejectedValueOnce(new Error("Too many changes"));
    expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute(
      "href",
      "/account"
    );
    fill();
    save();
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Too many changes");
    });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
