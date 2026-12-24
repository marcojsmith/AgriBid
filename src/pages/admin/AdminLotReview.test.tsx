import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { toast } from "sonner";

import { expectNoA11yViolations } from "@/test/axe";

import AdminLotReview from "./AdminLotReview";

const { approve, reject, address } = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
  address: vi.fn(),
}));

const submittedAt = Date.UTC(2026, 10, 27, 8, 15);
const row = {
  _id: "test-lot",
  title: "New Holland T6070",
  location: "Malmesbury",
  date: submittedAt,
  photoCount: 1,
};
const hiddenAt = Date.UTC(2026, 11, 2, 8);
const reports = { count: 2, reasons: ["misleading", "suspicious"] };
let showHidden = false;
let pageStatus = "Exhausted";
let proclaimedHolidays: string[] = [];

const lot = {
  ...row,
  submittedAt,
  photos: [{ url: "/photo.jpg", angle: "front" }],
  seller: {
    name: "Naidoo Landbou",
    type: "farming_business",
    publicLabel: "Private seller",
    vatRegistered: true,
    earlierLots: 2,
  },
  make: "New Holland",
  model: "T6070",
  year: 2016,
  operatingHours: 4850,
  startingPrice: 400000,
  reservePrice: 450000,
};

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

vi.mock("@/hooks/useNow", () => ({ useNow: () => Date.UTC(2026, 11, 3, 10) }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(query).endsWith(":getReviewLot")
      ? showHidden
        ? { ...lot, reports, hiddenAt }
        : lot
      : {
          approvalBusinessDays: 2,
          proclaimedHolidays,
          minPhotos: 8,
          pending: 1,
          returned: 1,
          drafts: 1,
          approved: 1,
        },
  usePaginatedQuery: (
    query: Parameters<typeof getFunctionName>[0],
    args: { view?: string } | "skip"
  ) => {
    const results =
      args === "skip" || args.view === "legacy"
        ? []
        : getFunctionName(query).endsWith(":listDraftSales")
          ? [
              {
                _id: "draft-sale",
                title: "December sale",
                startTime: submittedAt,
              },
            ]
          : args.view === "hidden"
            ? showHidden
              ? [{ ...row, date: hiddenAt, reports }]
              : []
            : args.view === "approved"
              ? [{ ...row, reviewer: "Alex" }]
              : [{ ...row, reason: "Retake the photo." }];
    if (pageStatus === "LoadingFirstPage")
      return { results: [], status: pageStatus, loadMore: vi.fn() };
    return { results, status: pageStatus, loadMore: vi.fn() };
  },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(mutation);
    if (name.endsWith(":approveLot")) return approve;
    if (name.endsWith(":rejectLot")) return reject;
    return address;
  },
}));

function renderReview(url = "/admin/lots") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AdminLotReview />
    </MemoryRouter>
  );
}

describe("admin lot review", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    showHidden = false;
    pageStatus = "Exhausted";
    proclaimedHolidays = [];
  });

  it("shows only the loader, a screen high, until the first page is in", () => {
    pageStatus = "LoadingFirstPage";
    renderReview();
    expect(screen.getByRole("status").parentElement).toHaveClass("min-h-svh");
    // Nothing under the loader to be pushed down, and no false empty state.
    expect(
      screen.queryByRole("link", { name: "All lots" })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Nothing to review")).not.toBeInTheDocument();
  });

  it("has no accessibility violations: queue, review and both dialogs", async () => {
    showHidden = true;
    const queue = renderReview();
    await expectNoA11yViolations();
    queue.unmount();

    renderReview("/admin/lots?review=test-lot");
    await expectNoA11yViolations({ page: true });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await expectNoA11yViolations({ page: true });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Return to seller" }));
    await expectNoA11yViolations({ page: true });
  });

  it("switches to read-only returned and draft lists", () => {
    renderReview();
    expect(
      screen.getByRole("link", { name: /Review New Holland/ })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Returned/ }));
    expect(screen.getByText("Retake the photo.")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Review New Holland/ })
    ).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Drafts/ }));
    expect(screen.getByText("1 of 8 photos")).toBeInTheDocument();
  });

  it("shows the hidden-by-reports group and uses the hide time in review", () => {
    showHidden = true;
    const queue = renderReview();
    const group = screen.getByRole("region", { name: "Hidden by reports" });
    expect(
      within(group).getByText(/2 reports.*Misleading.*Suspicious/)
    ).toBeInTheDocument();
    expect(
      within(group).getByText("1 business day in queue")
    ).toBeInTheDocument();
    queue.unmount();

    renderReview("/admin/lots?review=test-lot");
    expect(
      screen.getByText(/2 reports.*Misleading.*Suspicious/)
    ).toBeInTheDocument();
    expect(screen.getByText("1 business day")).toBeInTheDocument();
    expect(screen.queryByText("Overdue")).toBeNull();
  });

  it("leaves proclaimed holidays out of the queue age", () => {
    showHidden = true;
    proclaimedHolidays = ["2026-12-03"];
    renderReview();
    expect(screen.getByText("0 business days in queue")).toBeInTheDocument();
  });

  it("labels an approval with the reviewer and date", () => {
    renderReview();
    fireEvent.click(screen.getByRole("radio", { name: /Approved/ }));
    expect(
      screen.getByText(/Approved by Alex on Fri 27 Nov/)
    ).toBeInTheDocument();
  });

  it("opens the collection address only on request and approves into a draft sale", async () => {
    address.mockResolvedValue({ formatted: "14 Kerk Street" });
    renderReview("/admin/lots?review=test-lot");
    expect(address).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show address" }));
    expect(await screen.findByText("14 Kerk Street")).toBeInTheDocument();
    expect(address).toHaveBeenCalledWith({ lotId: "test-lot" });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.change(screen.getByLabelText(/Add to a draft sale/), {
      target: { value: "draft-sale" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve lot" }));
    await waitFor(() => {
      expect(approve).toHaveBeenCalledWith({
        lotId: "test-lot",
        submittedAt,
        draftAuctionId: "draft-sale",
      });
    });
  });

  it("requires a seller reason and adds flagged photos to it", async () => {
    renderReview("/admin/lots?review=test-lot");
    fireEvent.click(screen.getByRole("button", { name: "Flag Front photo" }));
    fireEvent.click(screen.getByRole("button", { name: "Return to seller" }));
    const dialog = screen.getByRole("dialog");
    const submit = screen.getByRole("button", { name: "Return to seller" });
    expect(submit).toBeDisabled();
    expect(dialog).toHaveTextContent("Front photo flagged");
    fireEvent.click(screen.getByRole("button", { name: "Blurred photo" }));
    fireEvent.click(submit);
    await waitFor(() => {
      expect(reject).toHaveBeenCalledWith({
        lotId: "test-lot",
        submittedAt,
        flaggedPhotoAngles: ["front"],
        reason:
          "Replace the blurred photo with a sharp, readable one.\n\nFlagged photos: Front.",
      });
    });
  });

  it("enlarges a photo and restores focus when the dialog closes", async () => {
    renderReview("/admin/lots?review=test-lot");
    const desktopPhoto = screen
      .getAllByRole("button", {
        name: "Enlarge Front photo",
      })
      .at(1);
    if (!desktopPhoto) throw new Error("Missing desktop photo");
    fireEvent.click(desktopPhoto);
    const dialog = screen.getByRole("dialog", { name: "Front" });
    expect(within(dialog).getByRole("img", { name: "Front" })).toHaveAttribute(
      "src",
      "/photo.jpg"
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(desktopPhoto).toHaveFocus();
    });
  });

  it("keeps the edited return reason visible when saving fails", async () => {
    reject.mockRejectedValueOnce(new Error("Could not return this lot"));
    renderReview("/admin/lots?review=test-lot");
    fireEvent.click(screen.getByRole("button", { name: "Return to seller" }));
    const reason = screen.getByLabelText(/Reason for the seller/);
    fireEvent.change(reason, {
      target: { value: "  Retake the front photo.  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Return to seller" }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Could not return this lot");
    });
    expect(reject).toHaveBeenCalledWith({
      lotId: "test-lot",
      submittedAt,
      flaggedPhotoAngles: [],
      reason: "Retake the front photo.",
    });
    expect(reason).toHaveValue("  Retake the front photo.  ");
  });
});
