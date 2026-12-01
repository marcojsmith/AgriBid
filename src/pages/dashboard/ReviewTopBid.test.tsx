import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { mockupRows } from "@/components/my-listings/fixtures";
import { showToast } from "@/components/ds/showToast";
import { fnName, renderWithFixtures } from "@/test/renderWithFixtures";
import type { ListingRow } from "@/lib/myListings";

import ReviewTopBid from "./ReviewTopBid";

vi.mock("@/components/ds/showToast", () => ({ showToast: vi.fn() }));

const NOW = Date.now();
const GET_LOT = fnName(api.myListings.getMyLot);
const decision = mockupRows(NOW, null)[0] as ListingRow;

/**
 * Renders the page for the mockup's Case JX 110.
 *
 * @param row - What `getMyLot` answers
 * @returns The spies
 */
function renderPage(row: ListingRow | null | undefined) {
  return renderWithFixtures({
    path: "/dashboard/listings/:lotId/review",
    element: <ReviewTopBid />,
    url: "/dashboard/listings/lot_jx110/review",
    answers: row === undefined ? {} : { [GET_LOT]: row },
  });
}

describe("ReviewTopBid", () => {
  beforeEach(() => {
    vi.mocked(showToast).mockClear();
  });

  it("shows the top bid against the reserve, the deadline and the 48-hour line", () => {
    const { argsOf } = renderPage(decision);
    expect(argsOf(GET_LOT).at(-1)).toEqual({ lotId: "lot_jx110" });
    expect(
      screen.getByRole("heading", { level: 1, name: "Review top bid" })
    ).toBeInTheDocument();
    expect(screen.getByText("Case JX 110 4x4")).toBeInTheDocument();
    expect(screen.getByText("Reserve not met")).toBeInTheDocument();
    expect(screen.getByText("Top bid").nextSibling).toHaveTextContent(
      "R 138 000"
    );
    expect(screen.getByText("Your reserve").nextSibling).toHaveTextContent(
      "R 141 000"
    );
    expect(screen.getByText(/Decide by/)).toBeInTheDocument();
    expect(
      screen.getByText(
        "You have 48 hours from close. If you don't accept, the lot stays unsold."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My listings" })).toHaveAttribute(
      "href",
      "/dashboard/listings"
    );
  });

  it("accepts after the confirm sheet, passing the amount shown", async () => {
    const { mutation } = renderPage(decision);
    mutation.mockResolvedValueOnce({ status: "sold", expired: false });
    fireEvent.click(screen.getByRole("button", { name: "Accept top bid" }));
    const sheet = await screen.findByRole("dialog", {
      name: /^Accept R\s138\s000\?$/,
    });
    expect(
      within(sheet).getByText(
        "The lot will be sold. The buyer will be asked to pay."
      )
    ).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Accept bid" }));
    await waitFor(() => {
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/dashboard/listings?filter=closed"
      );
    });
    expect(mutation.mock.calls[0]?.[1]).toEqual({
      lotId: "lot_jx110",
      expectedAmount: 138_000,
    });
    expect(showToast).toHaveBeenCalledWith("Sold for R 138 000.");
  });

  it("declines after the confirm sheet", async () => {
    const { mutation } = renderPage(decision);
    mutation.mockResolvedValueOnce({ status: "unsold", expired: false });
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    const sheet = await screen.findByRole("dialog", {
      name: "Decline the top bid?",
    });
    expect(
      within(sheet).getByText("The lot will move to Unsold.")
    ).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Decline bid" }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Top bid declined. The lot is unsold."
      );
    });
    expect(mutation.mock.calls[0]?.[1]).toEqual({ lotId: "lot_jx110" });
  });

  it("says when the 48 hours had already passed", async () => {
    const { mutation } = renderPage(decision);
    mutation.mockResolvedValue({ status: "unsold", expired: true });
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Decline bid",
      })
    );
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "The 48 hours had passed, so the lot is unsold."
      );
    });
  });

  it("reports an expired accept the same way", async () => {
    const { mutation } = renderPage(decision);
    mutation.mockResolvedValue({ status: "unsold", expired: true });
    fireEvent.click(screen.getByRole("button", { name: "Accept top bid" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Accept bid",
      })
    );
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "The 48 hours had passed, so the lot is unsold."
      );
    });
  });

  it("keeps the sheet open and shows the server's words on failure", async () => {
    const { mutation } = renderPage(decision);
    mutation.mockRejectedValueOnce(new Error("The top bid has changed."));
    fireEvent.click(screen.getByRole("button", { name: "Accept top bid" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Accept bid",
      })
    );
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "The top bid has changed.",
        "error"
      );
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Back" })
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("hides the buttons once the time to decide has passed", () => {
    renderPage({ ...decision, considerationDeadline: NOW - 1000 });
    expect(
      screen.getByText(
        "The time to decide has passed. This lot will be marked unsold."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept top bid" })).toBeNull();
  });

  it("explains when the lot is not waiting for a decision", () => {
    renderPage({ ...decision, status: "sold" });
    expect(
      screen.getByText("This lot isn't waiting for your decision.")
    ).toBeInTheDocument();
  });

  it("explains when the lot is not the seller's", () => {
    renderPage(null);
    expect(
      screen.getByText("This lot isn't waiting for your decision.")
    ).toBeInTheDocument();
  });

  it("shows a placeholder while loading", () => {
    renderPage(undefined);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });
});
