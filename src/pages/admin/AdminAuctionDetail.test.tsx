import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { getFunctionName } from "convex/server";

import AdminAuctionDetail from "./AdminAuctionDetail";

const { readSale, mutate, candidates, check } = vi.hoisted(() => ({
  check: vi.fn(),
  readSale: vi.fn(),
  mutate: vi.fn().mockResolvedValue({ success: true }),
  candidates: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: readSale,
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) =>
    (args: unknown): Promise<unknown> =>
      mutate(getFunctionName(ref), args) as Promise<unknown>,
  usePaginatedQuery: candidates,
  useAction: () => check,
}));
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

function renderPage(path = "/admin/auctions/sale") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/auctions/:id" element={<AdminAuctionDetail />} />
      </Routes>
    </MemoryRouter>
  );
}

const first = {
  _id: "first",
  title: "Trailer",
  location: "Pretoria",
  image: null,
  lotNumber: 1,
  reservePrice: 0,
  province: "gauteng",
  photoCount: 8,
  assigned: true,
  issues: [],
};
const second = { ...first, _id: "second", title: "Tractor", lotNumber: 2 };
const draft = {
  _id: "sale",
  title: "Equipment sale",
  location: "Online",
  status: "draft",
  startTime: Date.UTC(2030, 11, 10, 7),
  endTime: Date.UTC(2030, 11, 12, 9),
  bannerImageUrl: null,
  issues: [],
  capped: false,
  minPhotos: 8,
  lots: [first, second],
};

describe("sale builder page", () => {
  beforeEach(() => {
    check.mockReset().mockResolvedValue(null);
    vi.clearAllMocks();
    readSale.mockReturnValue(draft);
    candidates.mockReturnValue({
      results: [
        { ...first, _id: "candidate", title: "Disc harrow", issues: [] },
      ],
      status: "Exhausted",
    });
  });

  it("lists a blocked lot and disables publishing", () => {
    readSale.mockReturnValue({
      ...draft,
      lots: [{ ...first, issues: ["6 of 8 photos"] }],
    });
    renderPage();
    expect(screen.getByText("6 of 8 photos")).toBeVisible();
    expect(screen.getByRole("button", { name: "Publish sale" })).toBeDisabled();
  });

  it("sends keyboard ordering and publishes a ready draft", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Move Tractor up" }));
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/assignment:reorderDraftLots",
        { auctionId: "sale", lotIds: ["second", "first"] }
      );
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Publish sale" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "Publish sale" }));
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/adminCrud:publishAuctionContainer",
        { auctionId: "sale" }
      );
    });
  });

  it("uses a separate published add action with fixed numbering", async () => {
    readSale.mockReturnValue({ ...draft, status: "published", lots: [second] });
    renderPage();
    expect(screen.getByText("Lot 2")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Move Tractor/ })).toBeNull();
    expect(screen.queryByText("Disc harrow")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add lot" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Add Disc harrow to sale" })
    );
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/assignment:addLotToPublishedSale",
        { auctionId: "sale", lotId: "candidate" }
      );
    });
  });

  it("displays SAST, blocks publish on unsaved changes, and saves the SAST timestamp", async () => {
    renderPage();
    const opens = screen.getByLabelText("Opens (SAST)");
    expect(opens).toHaveValue("2030-12-10T09:00");
    fireEvent.change(opens, { target: { value: "2030-12-10T10:30" } });
    expect(screen.getByRole("button", { name: "Publish sale" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/adminCrud:updateAuction",
        expect.objectContaining({ startTime: Date.UTC(2030, 11, 10, 8, 30) })
      );
    });
  });
  it("creates a draft from the new-sale form", async () => {
    mutate.mockResolvedValueOnce("sale");
    renderPage("/admin/auctions/new");
    for (const [label, value] of [
      ["Sale name", "Autumn sale"],
      ["Sale location", "Online"],
      ["Opens (SAST)", "2030-01-03T10:00"],
      ["Closes (SAST)", "2030-01-04T12:00"],
    ] as const)
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/adminCrud:createAuction",
        expect.objectContaining({
          title: "Autumn sale",
          location: "Online",
          startTime: Date.UTC(2030, 0, 3, 8),
          endTime: Date.UTC(2030, 0, 4, 10),
        })
      );
    });
    expect(
      await screen.findByRole("button", { name: "Save draft" })
    ).toBeVisible();
  });

  it("registers a chosen banner as the admin's upload before saving", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ storageId: "banner-id" }),
      })
    );
    const { container } = renderPage();
    const input = container.querySelector('input[type="file"]');
    if (!input) throw new Error("No banner input");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "b.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/adminCrud:updateAuction",
        expect.objectContaining({ bannerImage: "banner-id" })
      );
    });
    expect(check).toHaveBeenCalledWith({
      storageId: "banner-id",
      kind: "sale_banner",
    });
    vi.unstubAllGlobals();
  });

  it("shows why a banner was refused and does not save it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ storageId: "banner-id" }),
      })
    );
    check.mockResolvedValue("That file isn't an image we can use.");
    const { container } = renderPage();
    const input = container.querySelector('input[type="file"]');
    if (!input) throw new Error("No banner input");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "b.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    expect(
      await screen.findByText("That file isn't an image we can use.")
    ).toBeVisible();
    expect(mutate).not.toHaveBeenCalledWith(
      "auctions/mutations/adminCrud:updateAuction",
      expect.anything()
    );
    vi.unstubAllGlobals();
  });

  it("shows invalid date and server errors without leaving the form", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Closes (SAST)"), {
      target: { value: "2030-12-09T10:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(screen.getByRole("alert")).toHaveTextContent("closing time after");
    expect(mutate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Closes (SAST)"), {
      target: { value: "2030-12-13T10:00" },
    });
    mutate.mockRejectedValueOnce(new Error("The dates changed."));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The dates changed."
    );
  });

  it("confirms lot removal against the current sale", async () => {
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Trailer from sale" })
    );
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "draft numbers update"
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove lot" }));
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/assignment:unassignLot",
        { auctionId: "sale", lotId: "first" }
      );
    });
  });

  it("moves a lot dropped on another row", async () => {
    renderPage();
    const handles = document.querySelectorAll("[draggable=true]");
    const [firstHandle] = handles;
    const tractorRow = screen.getByText("Tractor").closest("li");
    expect(firstHandle).toBeDefined();
    expect(tractorRow).not.toBeNull();
    if (!firstHandle || !tractorRow) throw new Error("Missing draggable rows");
    fireEvent.dragStart(firstHandle, { dataTransfer: { setData: vi.fn() } });
    fireEvent.dragOver(tractorRow);
    fireEvent.drop(tractorRow);
    fireEvent.dragEnd(firstHandle);
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/assignment:reorderDraftLots",
        { auctionId: "sale", lotIds: ["second", "first"] }
      );
    });
  });

  it("shows a closed sale with read-only dates and no membership controls", () => {
    readSale.mockReturnValue({
      ...draft,
      status: "closed",
      lots: [
        {
          ...first,
          lotNumber: undefined,
          province: undefined,
          reservePrice: 50,
        },
      ],
      description: "Closed sale",
      bannerImageUrl: "https://example.test/banner.jpg",
      defaultBuyerPremiumPct: 0.07,
      defaultSellerCommissionPct: 0.08,
    });
    renderPage();
    expect(screen.getByLabelText("Opens (SAST)")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Closes (SAST)")).toHaveAttribute("readonly");
    expect(screen.getByText("Unnumbered")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Remove Trailer from sale" })
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Add lot" })).toBeNull();
  });

  it("shows an empty sale and pages through approved lots", () => {
    const loadMore = vi.fn();
    readSale.mockReturnValue({
      ...draft,
      lots: [],
      issues: ["Add at least one lot"],
    });
    candidates.mockReturnValue({
      results: [],
      status: "CanLoadMore",
      loadMore,
    });
    renderPage();
    expect(screen.getByText("No lots in this sale.")).toBeVisible();
    expect(screen.getByText("Add at least one lot")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "More approved lots" }));
    expect(loadMore).toHaveBeenCalledWith(20);
  });

  it("reports a missing sale", () => {
    readSale.mockReturnValue(null);
    renderPage();
    expect(
      screen.getByRole("link", { name: "Back to Auctions" })
    ).toBeVisible();
  });

  it("hides Close sale before a published sale opens", () => {
    readSale.mockReturnValue({ ...draft, status: "published" });
    renderPage();
    expect(screen.queryByRole("button", { name: "Close sale" })).toBeNull();
  });

  it("shows unready candidates before adding and hides Remove for lots with bids", () => {
    readSale.mockReturnValue({
      ...draft,
      status: "published",
      lots: [{ ...first, hasBids: true }],
    });
    candidates.mockReturnValue({
      status: "Exhausted",
      results: [
        {
          ...first,
          _id: "candidate",
          title: "Disc harrow",
          issues: ["Missing photos"],
        },
      ],
    });
    renderPage();
    expect(
      screen.queryByRole("button", { name: "Remove Trailer from sale" })
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add lot" }));
    expect(screen.getByText("Missing photos")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Add Disc harrow to sale" })
    ).toBeDisabled();
  });

  it("clears an edited fee and leaves the other fee at its stored precision", async () => {
    readSale.mockReturnValue({
      ...draft,
      defaultBuyerPremiumPct: 0.123456,
      defaultSellerCommissionPct: 0.076543,
    });
    renderPage();
    fireEvent.change(screen.getByLabelText("Buyer premium (%)"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        "auctions/mutations/adminCrud:updateAuction",
        expect.objectContaining({ defaultBuyerPremiumPct: null })
      );
    });
    expect(mutate.mock.calls[0]?.[1]).not.toHaveProperty(
      "defaultSellerCommissionPct"
    );
  });

  it("uses an ellipsis while loading more candidates", () => {
    candidates.mockReturnValue({ status: "LoadingMore", results: [] });
    renderPage();
    expect(
      screen.getByRole("button", { name: "Loading\u2026" })
    ).toBeDisabled();
  });
});
