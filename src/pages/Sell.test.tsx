import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { expectNoA11yViolations } from "@/test/axe";
import {
  CATEGORIES,
  KNOWN_ADDRESSES,
  READY_SELLER,
  SELL_SETTINGS,
  makeSellDraft,
} from "@/components/listing-wizard/fixtures";
import {
  convexState,
  mutationMock,
  resetConvexState,
  setQuery,
} from "@/pages/register/testing";

import Sell from "./Sell";

const m = vi.hoisted(() => ({ toast: vi.fn(), upload: vi.fn() }));

vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  return {
    useQuery: t.mockUseQuery,
    useMutation: t.mockUseMutation,
    useAction: t.mockUseAction,
  };
});
vi.mock("@/components/ds/showToast", () => ({ showToast: m.toast }));
vi.mock("@/lib/uploadWithProgress", () => ({ uploadWithProgress: m.upload }));
vi.mock("@/lib/image-resize", () => ({
  resizeImageFile: (file: File) => Promise.resolve(file),
  createPhotoSizes: () => Promise.resolve(null),
}));

/**
 * Shows the Sell URL.
 *
 * @returns The search string
 */
function Url() {
  return <p data-testid="url">{useLocation().search}</p>;
}

/**
 * Renders the page at a URL.
 *
 * @param url - The Sell URL
 */
function renderSell(url = "/sell") {
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/sell"
            element={
              <>
                <Sell />
                <Url />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>
  );
}

beforeEach(() => {
  resetConvexState();
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  setQuery(api.sell.getSellSettings, SELL_SETTINGS);
  setQuery(api.sell.getMySellerReadiness, READY_SELLER);
  setQuery(api.sell.getMyCollectionAddresses, KNOWN_ADDRESSES);
  setQuery(api.auctions.getCategories, CATEGORIES);
  mutationMock(api.auctions.mutations.create.saveDraft).mockResolvedValue(
    "lot_new"
  );
});

describe("Sell page", () => {
  it("has no accessibility violations: draft choice and delete dialog", async () => {
    setQuery(api.sell.getMyDraft, makeSellDraft());
    renderSell();
    await expectNoA11yViolations({ page: true });
    fireEvent.click(screen.getByRole("button", { name: "Delete this draft" }));
    await screen.findByRole("button", { name: "Delete" });
    await expectNoA11yViolations({ page: true });
  });

  it("has no accessibility violations: the photos step", async () => {
    setQuery(api.sell.getMyDraft, null);
    renderSell();
    await expectNoA11yViolations({ page: true });
  });

  it("waits for the settings", () => {
    setQuery(api.sell.getSellSettings, undefined);
    renderSell();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("opens a new listing when there is no draft", () => {
    setQuery(api.sell.getMyDraft, null);
    renderSell();
    expect(
      screen.getByRole("heading", { level: 1, name: "Photos" })
    ).toBeInTheDocument();
  });

  it("offers to continue the latest draft, on the step it needs", () => {
    setQuery(
      api.sell.getMyDraft,
      makeSellDraft({ startingPrice: 0 }, [null, null, null, null, null])
    );
    renderSell();
    expect(
      screen.getByRole("heading", { level: 1, name: "Sell equipment" })
    ).toBeInTheDocument();
    expect(screen.getByText("New Holland T6070")).toBeInTheDocument();
    expect(
      screen.getByText("Draft · 5 of 8 photos · Step 1 of 4")
    ).toBeInTheDocument();
    expect(screen.getByText("Saved Tue 24 Nov, 16:20")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue draft" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Photos" })
    ).toBeInTheDocument();
    expect(screen.getByTestId("url")).toHaveTextContent("edit=lot_t6070");
  });

  it("opens Review for a complete draft", () => {
    setQuery(
      api.sell.getMyDraft,
      makeSellDraft({}, [
        "https://front",
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ])
    );
    renderSell();
    expect(screen.getByText(/8 of 8 photos · Step 4 of 4/)).toBeInTheDocument();
    expect(document.querySelector("img")).toHaveAttribute(
      "src",
      "https://front"
    );
  });

  it("calls an untitled draft a new listing", () => {
    setQuery(api.sell.getMyDraft, makeSellDraft({ title: "" }));
    renderSell();
    expect(screen.getByText("New listing")).toBeInTheDocument();
  });

  it("starts a new listing and keeps it open once the URL follows it", async () => {
    setQuery(api.sell.getMyDraft, makeSellDraft());
    renderSell();
    fireEvent.click(
      screen.getByRole("button", { name: "Start a new listing" })
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Photos" })
    ).toBeInTheDocument();
    expect(screen.getByTestId("url")).toHaveTextContent("new=1");
    m.upload.mockResolvedValue("s_front");
    URL.createObjectURL = vi.fn(() => "blob:front");
    fireEvent.change(screen.getByLabelText("Add Front photo"), {
      target: { files: [new File(["x"], "f.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(
      () => {
        expect(screen.getByTestId("url")).toHaveTextContent("edit=lot_new");
      },
      { timeout: 3000 }
    );
    expect(screen.getByTestId("url")).not.toHaveTextContent("new=1");
    expect(document.getElementById("photo-count")).toHaveTextContent(
      "1 of 8 photos"
    );
  });

  it("deletes the draft after asking", async () => {
    setQuery(api.sell.getMyDraft, makeSellDraft());
    const remove = mutationMock(api.auctions.mutations.delete.deleteDraft);
    remove.mockResolvedValue({ success: true });
    renderSell();
    fireEvent.click(screen.getByRole("button", { name: "Delete this draft" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith({ lotId: "lot_t6070" });
    });
    expect(m.toast).toHaveBeenCalledWith("Draft deleted.");
  });

  it("explains a failed delete", async () => {
    setQuery(api.sell.getMyDraft, makeSellDraft());
    mutationMock(api.auctions.mutations.delete.deleteDraft).mockRejectedValue(
      new Error("Lot not found")
    );
    renderSell();
    fireEvent.click(screen.getByRole("button", { name: "Delete this draft" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith("Lot not found", "error");
    });
  });

  it("opens the lot My listings links to", () => {
    setQuery(api.sell.getMyDraft, makeSellDraft());
    renderSell("/sell?edit=lot_t6070&step=3");
    expect(
      screen.getByRole("heading", { level: 1, name: "Condition and price" })
    ).toBeInTheDocument();
  });

  it("explains a lot that can't be edited here", () => {
    setQuery(api.sell.getMyDraft, null);
    renderSell("/sell?edit=lot_pending");
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "This listing can't be edited here",
      })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My listings" })).toHaveAttribute(
      "href",
      "/dashboard/listings"
    );
  });

  it("waits while the lot loads", () => {
    renderSell("/sell?edit=lot_t6070");
    expect(convexState.queries).not.toHaveProperty("sell:getMyDraft");
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });
});
