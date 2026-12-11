import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useQueries } from "convex/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AdminDashboard from "./AdminDashboard";

vi.mock("convex/react", () => ({ useQueries: vi.fn(), useQuery: vi.fn() }));

const noon = Date.UTC(2026, 11, 2, 10);
const minute = 60_000;
const day = 24 * 60 * minute;

const sale = {
  auctionId: "sale1",
  title: "Summer equipment sale",
  openLots: 8,
  openLotsCapped: false,
  closesAt: noon + 2 * 60 * minute,
};
const bids = {
  bidsToday: { count: 47, capped: false },
  topLots: [
    {
      lotId: "lot1",
      title: "John Deere 8370RT",
      thumbnail: null,
      bidsToday: 18,
    },
  ],
};
const figures = {
  soldValue: 690_000,
  lotsSold: 4,
  lotsStillUnsold: 2,
  capped: false,
};
const fees = {
  total: 138_000.45,
  buyerFees: 82_800.45,
  sellerFees: 55_200,
  vatOnBuyerFees: 12_420,
  vatOnSellerFees: 8_280,
  lotsMissingFees: 0,
  lotsMissingBuyerVat: 0,
  lotsMissingSellerVat: 0,
};
const business = {
  period: {
    current: { from: Date.UTC(2026, 10, 30, 22), to: noon },
    previous: {
      from: Date.UTC(2026, 9, 31, 22),
      to: Date.UTC(2026, 10, 2, 10),
    },
  },
  sales: {
    current: figures,
    previous: { ...figures, capped: true, soldValue: 542_000 },
  },
  fees: { available: false },
  registrations: { available: false },
};

function showToday() {
  return render(
    <MemoryRouter>
      <AdminDashboard />
    </MemoryRouter>
  );
}

function latestRequests(): Partial<Parameters<typeof useQueries>[0]> {
  return vi.mocked(useQueries).mock.lastCall?.[0] ?? {};
}

describe("Admin Today", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(noon);
    vi.mocked(useQueries).mockReset();
    vi.mocked(useQueries).mockReturnValue({});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps the SAST date and section headings visible while all reads load", () => {
    showToday();
    expect(screen.getByRole("heading", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByText("Wed 2 Dec")).toBeInTheDocument();
    for (const heading of ["Needs you", "Live now", "Business"]) {
      const section = screen.getByRole("region", { name: heading });
      expect(
        within(section).getByRole("status", { name: `Loading ${heading}` })
      ).toBeInTheDocument();
    }
  });

  it("groups work in server order and preserves capped, unavailable and draft states", () => {
    const base = {
      count: 1,
      capped: false,
      oldestAt: noon - 5 * 60 * minute,
      oldestDueAt: null,
      overdueCount: 0,
      dueTodayCount: 0,
    };
    vi.mocked(useQueries).mockReturnValue({
      queues: {
        allClear: false,
        unavailable: ["depositClaims"],
        queues: [
          {
            ...base,
            key: "lotReview",
            count: 3,
            overdueCount: 1,
            oldestAt: noon - 4 * day,
            oldestDueAt: noon - day,
          },
          {
            ...base,
            key: "latePayments",
            overdueCount: 1,
            oldestDueAt: noon - day,
            oldestAt: noon - day,
          },
          {
            ...base,
            key: "draftSales",
            dueTodayCount: 1,
            oldestDueAt: sale.closesAt,
            oldestAt: sale.closesAt,
            readinessUnchecked: true,
          },
          { ...base, key: "buyerPayments", count: 500, capped: true },
          {
            ...base,
            key: "depositRefunds",
            count: 0,
            capped: true,
            oldestAt: null,
          },
          { ...base, key: "sellerBios", count: 0 },
          { ...base, key: "buyerDocuments", oldestAt: null, legacyUntimed: 1 },
        ],
      },
    });

    showToday();
    const work = within(screen.getByRole("region", { name: "Needs you" }));
    const links = work.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/admin/lots?view=review",
      "/admin/payments?status=awaiting",
      "/admin/auctions?status=draft",
      "/admin/payments?status=paid_claimed",
      "/admin/deposits?status=refund_requested",
      "/admin/users",
      "/admin/deposits?status=paid_claimed",
    ]);
    expect(work.getByRole("heading", { name: "Overdue" })).toBeInTheDocument();
    expect(
      work.getByRole("heading", { name: "Due today" })
    ).toBeInTheDocument();
    expect(work.getByRole("heading", { name: "Waiting" })).toBeInTheDocument();
    expect(work.getByText(/opening within 24 h/i)).toBeInTheDocument();
    expect(work.getByText("Waiting 5 hours")).toBeInTheDocument();
    expect(work.getByText("Waiting since Sat 28 Nov")).toBeInTheDocument();
    expect(work.getByText("500+")).toBeInTheDocument();
    expect(work.getByText("0+")).toBeInTheDocument();
    expect(work.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.queryByText("All clear")).not.toBeInTheDocument();
  });

  it("uses the server's all-clear flag and gives the next scheduled opening", () => {
    vi.mocked(useQueries).mockReturnValue({
      queues: { allClear: true, queues: [], unavailable: [] },
      sales: { closingSoon: [], nextOpeningAt: noon + day },
      bids: { bidsToday: { count: 0, capped: false }, topLots: [] },
    });
    showToday();
    expect(screen.getByText("All clear")).toBeInTheDocument();
    expect(
      screen.getByText(/Next sale opens Thu 3 Dec, 12:00/)
    ).toBeInTheDocument();
    expect(screen.getByText("No open sales.")).toBeInTheDocument();
  });

  it("shows an incomplete live ranking, real and uncertain close times, and today's bids", () => {
    vi.mocked(useQueries).mockReturnValue({
      sales: {
        closingSoon: [
          sale,
          {
            ...sale,
            auctionId: "sale2",
            title: "Mixed equipment sale",
            closesAt: null,
            openLots: 50,
            openLotsCapped: true,
            closeUncertain: true,
          },
        ],
        salesCapped: true,
      },
      bids: { ...bids, bidsToday: { count: 2000, capped: true } },
    });
    showToday();
    expect(
      screen.getByText(/closing time may be earlier/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Closes in .*Wed 2 Dec, 14:00/)
    ).toBeInTheDocument();
    expect(screen.getByText(/50\+ open lots/)).toBeInTheDocument();
    expect(screen.getByText("2 000+").parentElement).toHaveTextContent(
      "2 000+ bids today"
    );
    expect(
      screen.getByRole("link", { name: /John Deere 8370RT/ })
    ).toHaveAttribute("href", "/auction/lot1");
  });

  it("retries a failed section in place while the other sections keep their data", () => {
    vi.mocked(useQueries).mockReturnValue({
      queues: new Error("read limit"),
      sales: { closingSoon: [sale] },
      bids,
      business,
    });
    showToday();
    const before = latestRequests();
    const work = within(screen.getByRole("region", { name: "Needs you" }));
    expect(work.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(work.getByRole("button", { name: "Retry Connection" }));
    const after = latestRequests();
    expect(after.queues?.args).not.toEqual(before.queues?.args);
    expect(after.sales?.args).toEqual(before.sales?.args);
    expect(after.business?.args).toEqual(before.business?.args);
    expect(screen.getByText("Summer equipment sale")).toBeInTheDocument();
    expect(screen.getByText("Lots still unsold")).toBeInTheDocument();
  });

  it("restarts the timeout when a pending read is retried", () => {
    vi.mocked(useQueries).mockReturnValue({ business });
    showToday();
    const work = within(screen.getByRole("region", { name: "Needs you" }));
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    fireEvent.click(work.getByRole("button", { name: "Retry Connection" }));
    expect(
      work.getByRole("status", { name: "Loading Needs you" })
    ).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(work.getByRole("alert")).toBeInTheDocument();
  });

  it("keeps available sales figures and never renders unavailable fees, VAT or registrations as zero", () => {
    vi.mocked(useQueries).mockReturnValue({ business });
    showToday();
    const figuresTable = within(screen.getByRole("table"));
    expect(figuresTable.getByText("R 690 000")).toBeInTheDocument();
    expect(figuresTable.getByText("R 542 000+")).toBeInTheDocument();
    for (const label of [
      "AgriBid fees earned",
      "VAT on fees",
      "New registrations",
    ]) {
      const row = within(
        figuresTable.getByRole("row", {
          name: (name) => name.startsWith(label),
        })
      );
      expect(row.getAllByText("Not available yet")).toHaveLength(2);
    }
  });

  it("shows fee income to the cent and discloses which VAT records are missing", () => {
    vi.mocked(useQueries).mockReturnValue({
      business: {
        ...business,
        fees: {
          available: true,
          current: {
            ...fees,
            lotsMissingFees: 1,
            lotsMissingBuyerVat: 2,
            lotsMissingSellerVat: 1,
          },
          previous: fees,
        },
      },
    });
    showToday();
    expect(screen.getAllByText("R 138 000,45")).toHaveLength(2);
    expect(screen.getByRole("row", { name: /VAT on fees/ })).toHaveTextContent(
      "R 20 700"
    );
    expect(
      screen.getByText(/buyer VAT missing for 2 lots/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/seller VAT missing for 1 lot/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/fee records missing for 1 lot/i)
    ).toBeInTheDocument();
  });

  it("refreshes sales at caps and both Live now reads at openings and closes", () => {
    const tick = latestRequests;
    vi.mocked(useQueries).mockReturnValue({
      sales: {
        closingSoon: [{ ...sale, closesAt: noon + 100_000 }],
        nextOpeningAt: noon + 80_000,
        salesCapped: true,
      },
      bids,
    });
    showToday();
    const initial = tick();
    act(() => {
      vi.advanceTimersByTime(minute);
    });
    expect(tick().sales?.args).not.toEqual(initial.sales?.args);
    expect(tick().bids?.args).toEqual(initial.bids?.args);
    const capped = tick();
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(tick().sales?.args).not.toEqual(capped.sales?.args);
    expect(tick().bids?.args).not.toEqual(capped.bids?.args);
    const opening = tick();
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(tick().sales?.args).not.toEqual(opening.sales?.args);
    expect(tick().bids?.args).not.toEqual(opening.bids?.args);
  });

  it("resubscribes all reads and updates the date at SAST midnight", () => {
    vi.setSystemTime(Date.UTC(2026, 11, 2, 21, 59, 50));
    showToday();
    const before = latestRequests();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    const after = latestRequests();
    expect(screen.getByText("Thu 3 Dec")).toBeInTheDocument();
    for (const [updated, previous] of [
      [after.queues, before.queues],
      [after.sales, before.sales],
      [after.bids, before.bids],
      [after.business, before.business],
    ]) {
      expect(updated?.args).not.toEqual(previous?.args);
    }
  });

  it("subscribes to live reads only while their section is near the viewport", () => {
    let intersectionChanged:
      ((entries: { isIntersecting: boolean }[]) => void) | undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof intersectionChanged) {
          intersectionChanged = callback;
        }
        observe = vi.fn();
        disconnect = disconnect;
      }
    );
    const requests = latestRequests;
    const { unmount } = showToday();
    expect(requests().sales).toBeUndefined();
    expect(requests().bids).toBeUndefined();
    act(() => {
      intersectionChanged?.([{ isIntersecting: true }]);
    });
    expect(requests().sales).toBeDefined();
    expect(requests().bids).toBeDefined();
    act(() => {
      intersectionChanged?.([{ isIntersecting: false }]);
    });
    expect(requests().sales).toBeUndefined();
    expect(requests().bids).toBeUndefined();
    expect(requests().queues).toBeDefined();
    expect(requests().business).toBeDefined();
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
