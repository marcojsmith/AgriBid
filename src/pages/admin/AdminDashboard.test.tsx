import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useQueries } from "convex/react";
import { useLayoutEffect } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { expectNoA11yViolations } from "@/test/axe";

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
  registrations: { current: null, previous: null },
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
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.mocked(useQueries).mockReset();
    vi.mocked(useQueries).mockReturnValue({});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps the SAST date and section headings visible while all reads load", () => {
    showToday();
    // The work count's line is held under the title.
    expect(screen.getByTestId("work-summary-space")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByText("Wed 2 Dec")).toBeInTheDocument();
    for (const heading of ["Needs you", "Live now", "Business"]) {
      const section = screen.getByRole("region", { name: heading });
      expect(
        within(section).getByRole("status", { name: `Loading ${heading}` })
      ).toBeInTheDocument();
    }
  });

  it("warns about overdue lots, and says when job health cannot be read", () => {
    vi.mocked(useQueries).mockReturnValue({
      health: {
        jobs: [],
        overdue: { count: 3, capped: false, settleEnabled: false },
      },
    });
    const { unmount } = showToday();
    expect(
      screen.getByText(/3 lots are past their close.*The settle job is off/)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Background jobs" })
    ).toHaveAttribute("href", "/admin/performance");
    unmount();

    vi.mocked(useQueries).mockReturnValue({ health: new Error("limit") });
    showToday();
    expect(
      screen.getByText("Background jobs could not be checked.")
    ).toBeInTheDocument();
  });

  it.each([
    ["lots are listed", { failures: [{}], capped: false }, "See failed lots"],
    ["the list is empty", { failures: [], capped: false }, "Background jobs"],
    ["the list cannot be read", new Error("limit"), "Background jobs"],
  ])("links the job warning by whether %s", (_, failures, name) => {
    vi.mocked(useQueries).mockReturnValue({
      health: new Error("limit"),
      failures,
    });
    showToday();
    expect(screen.getByRole("link", { name })).toHaveAttribute(
      "href",
      "/admin/performance"
    );
  });

  it("reads the failed lots only while a job warning shows", () => {
    vi.mocked(useQueries).mockReturnValue({
      health: {
        jobs: [],
        overdue: { count: 0, capped: false, settleEnabled: true },
      },
    });
    const { unmount } = showToday();
    expect(latestRequests()).not.toHaveProperty("failures");
    unmount();

    vi.mocked(useQueries).mockReturnValue({ health: new Error("limit") });
    showToday();
    expect(latestRequests()).toHaveProperty("failures");
  });

  it("holds the work summary until job health is in, so it is not taken back", () => {
    vi.mocked(useQueries).mockReturnValue({
      queues: { allClear: true, queues: [], unavailable: [] },
    });
    showToday();
    expect(screen.queryByText("All clear")).not.toBeInTheDocument();
    expect(screen.getByTestId("work-summary-space")).toBeInTheDocument();
  });

  it("does not claim all is well under a job warning", () => {
    vi.mocked(useQueries).mockReturnValue({
      queues: { allClear: true, queues: [], unavailable: [] },
      health: {
        jobs: [],
        overdue: { count: 1, capped: false, settleEnabled: true },
      },
    });
    showToday();
    expect(screen.queryByText("All clear")).not.toBeInTheDocument();
    // The line stays, so hiding the summary moves nothing.
    expect(screen.getByTestId("work-summary-space")).toBeInTheDocument();
    expect(
      screen.getByText("No work is waiting in the queues.")
    ).toBeInTheDocument();
  });

  it("groups work in server order and preserves capped, unavailable and draft states", async () => {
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
      "/admin/lots",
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
    expect(work.getByText("Readiness unchecked")).toBeInTheDocument();
    expect(work.getByText("Waiting 5 hours")).toBeInTheDocument();
    expect(work.getByText("Waiting since Sat 28 Nov")).toBeInTheDocument();
    expect(work.getByText("500+")).toBeInTheDocument();
    expect(work.getByText("0+")).toBeInTheDocument();
    expect(work.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.queryByText("All clear")).not.toBeInTheDocument();

    // axe schedules its own work, so it needs the real clock.
    vi.useRealTimers();
    await expectNoA11yViolations({ page: true });
  });

  it.each([
    {
      opens: noon - day,
      overdueCount: 1,
      dueTodayCount: 0,
      date: "Tue 1 Dec",
      status: "1 overdue",
    },
    {
      opens: noon + 2 * 60 * minute,
      overdueCount: 0,
      dueTodayCount: 1,
      date: "Wed 2 Dec",
      status: "Due today",
    },
  ])(
    "labels a draft due $date with its date and unchecked readiness",
    ({ opens, overdueCount, dueTodayCount, date, status }) => {
      vi.mocked(useQueries).mockReturnValue({
        queues: {
          allClear: false,
          unavailable: [],
          queues: [
            {
              key: "draftSales",
              count: 1,
              capped: false,
              oldestAt: opens,
              oldestDueAt: opens,
              overdueCount,
              dueTodayCount,
              readinessUnchecked: true,
            },
          ],
        },
      });
      showToday();
      const row = screen.getByRole("link", { name: /Draft sales due to open/ });
      expect(row).toHaveTextContent(`Due ${date}`);
      expect(row).toHaveTextContent(status);
      expect(row).toHaveTextContent("Readiness unchecked");
      expect(row).not.toHaveTextContent("Opening within 24 h");
    }
  );

  it("marks capped queue deadline counts as lower bounds and uses the support tickets view", () => {
    vi.mocked(useQueries).mockReturnValue({
      queues: {
        allClear: false,
        unavailable: [],
        queues: [
          {
            key: "lotReview",
            count: 500,
            capped: true,
            oldestAt: noon - day,
            oldestDueAt: noon - day,
            overdueCount: 3,
            dueTodayCount: 6,
          },
          {
            key: "supportTickets",
            count: 2,
            capped: false,
            oldestAt: noon - day,
            oldestDueAt: null,
            overdueCount: 0,
            dueTodayCount: 0,
          },
        ],
      },
    });
    showToday();
    const row = screen.getByRole("link", { name: /Review lots/ });
    expect(row).toHaveTextContent("3+ overdue");
    expect(row).toHaveTextContent("6+ due today");
    expect(screen.getAllByText("3+ overdue")).toHaveLength(2);
    expect(
      screen.getByRole("link", { name: /Answer support tickets/ })
    ).toHaveAttribute("href", "/admin/support?view=tickets");
  });

  it("uses the server's all-clear flag and gives the next scheduled opening", () => {
    vi.mocked(useQueries).mockReturnValue({
      queues: { allClear: true, queues: [], unavailable: [] },
      sales: { closingSoon: [], nextOpeningAt: noon + day },
      bids: { bidsToday: { count: 0, capped: false }, topLots: [] },
      health: {
        jobs: [],
        overdue: { count: 0, capped: false, settleEnabled: true },
      },
    });
    showToday();
    expect(screen.getByText("All clear")).toBeInTheDocument();
    expect(
      screen.getByText(/Next sale opens Thu 3 Dec, 12:00/)
    ).toBeInTheDocument();
    expect(screen.getByText("No open sales.")).toBeInTheDocument();
  });

  it("shows an incomplete live ranking, real and uncertain close times, and today's bids", async () => {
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
    const lot = screen.getByRole("link", { name: /John Deere 8370RT/ });
    expect(lot).toHaveTextContent("18+ bids");
    expect(lot).toHaveAttribute("href", "/auction/lot1");
    expect(
      screen.getByRole("heading", { name: "Top lots from the latest bids" })
    ).toBeInTheDocument();

    // axe schedules its own work, so it needs the real clock.
    vi.useRealTimers();
    await expectNoA11yViolations({ page: true });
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

  it("says a checked draft is ready to publish, not how long it has waited", () => {
    vi.mocked(useQueries).mockReturnValue({
      queues: {
        allClear: false,
        unavailable: [],
        queues: [
          {
            key: "draftSales",
            count: 1,
            capped: false,
            oldestAt: noon + 3_600_000,
            oldestDueAt: noon + 3_600_000,
            overdueCount: 0,
            dueTodayCount: 1,
            readinessUnchecked: false,
          },
        ],
      },
    });
    showToday();
    const row = screen.getByRole("link", { name: /Draft sales due to open/ });
    expect(row).toHaveTextContent("Ready to publish");
    expect(row).not.toHaveTextContent("Waiting");
  });

  it("shows a draft that cannot be published as needing a fix", () => {
    vi.mocked(useQueries).mockReturnValue({
      queues: {
        allClear: false,
        unavailable: [],
        queues: [
          {
            key: "draftSales",
            count: 0,
            capped: false,
            oldestAt: null,
            oldestDueAt: null,
            overdueCount: 0,
            dueTodayCount: 0,
            readinessUnchecked: false,
            blocked: 1,
          },
        ],
      },
    });
    showToday();
    const row = screen.getByRole("link", { name: /Draft sales due to open/ });
    expect(row).toHaveTextContent("1 needs fixing");
    expect(row).not.toHaveTextContent("Ready to publish");
    expect(row).not.toHaveTextContent("Wait time unavailable");
    expect(screen.getByText("1 open")).toBeInTheDocument();
    expect(within(row).getByText("1")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Due today" })
    ).toBeInTheDocument();
  });

  it.each([
    { overdueCount: 0, band: "Due today" },
    { overdueCount: 1, band: "Overdue" },
  ])(
    "shows ready and blocked drafts together under $band",
    ({ overdueCount, band }) => {
      vi.mocked(useQueries).mockReturnValue({
        queues: {
          allClear: false,
          unavailable: [],
          queues: [
            {
              key: "draftSales",
              count: 2,
              capped: false,
              oldestAt: noon,
              oldestDueAt: noon,
              overdueCount,
              dueTodayCount: 0,
              readinessUnchecked: false,
              blocked: 3,
            },
          ],
        },
      });
      showToday();
      const row = screen.getByRole("link", { name: /Draft sales due to open/ });
      expect(within(row).getByText("5")).toBeInTheDocument();
      expect(row).toHaveTextContent("Ready to publish");
      expect(row).toHaveTextContent("3 need fixing");
      expect(screen.getByRole("heading", { name: band })).toBeInTheDocument();
    }
  );

  it("shows recorded first-time registrations and leaves an unrecorded period unavailable", () => {
    vi.mocked(useQueries).mockReturnValue({
      business: {
        ...business,
        registrations: {
          current: { count: 500, capped: true },
          previous: null,
        },
      },
    });
    showToday();
    const row = within(
      within(screen.getByRole("table")).getByRole("row", {
        name: (name) => name.startsWith("New registrations"),
      })
    );
    expect(row.getByText("500+")).toBeInTheDocument();
    expect(row.getByText("Not available yet")).toBeInTheDocument();
    expect(
      screen.getByText("Figures marked + are lower bounds.")
    ).toBeInTheDocument();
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

  it("refreshes sales at caps and all reads at openings and closes", () => {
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
    expect(tick().queues?.args).toEqual(initial.queues?.args);
    expect(tick().business?.args).toEqual(initial.business?.args);
    const capped = tick();
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(tick().sales?.args).not.toEqual(capped.sales?.args);
    expect(tick().bids?.args).not.toEqual(capped.bids?.args);
    expect(tick().queues?.args).not.toEqual(capped.queues?.args);
    expect(tick().business?.args).not.toEqual(capped.business?.args);
    const opening = tick();
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(tick().sales?.args).not.toEqual(opening.sales?.args);
    expect(tick().bids?.args).not.toEqual(opening.bids?.args);
    expect(tick().queues?.args).not.toEqual(opening.queues?.args);
    expect(tick().business?.args).not.toEqual(opening.business?.args);
  });

  it("refreshes work and the business cutoff within five minutes without a known boundary", () => {
    vi.mocked(useQueries).mockReturnValue({
      sales: { closingSoon: [] },
      bids,
      business,
    });
    showToday();
    const before = latestRequests();
    act(() => {
      vi.advanceTimersByTime(5 * minute - 1);
    });
    expect(latestRequests()).toEqual(before);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    const after = latestRequests();
    expect(after.queues?.args).not.toEqual(before.queues?.args);
    expect(after.business?.args).not.toEqual(before.business?.args);
    expect(after.sales?.args).toEqual(before.sales?.args);
    expect(after.bids?.args).toEqual(before.bids?.args);
  });

  it("cancels all timers when hidden and catches up once after crossing midnight and a close", () => {
    vi.setSystemTime(Date.UTC(2026, 11, 2, 21, 57));
    const started = Date.now();
    vi.mocked(useQueries).mockReturnValue({
      queues: { allClear: true, queues: [], unavailable: [] },
      sales: {
        closingSoon: [{ ...sale, closesAt: started + 2 * minute }],
        salesCapped: true,
      },
      bids,
      business,
    });
    const { unmount } = showToday();
    const before = latestRequests();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    act(() => {
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(vi.getTimerCount()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(10 * minute);
    });
    expect(latestRequests()).toEqual(before);

    act(() => {
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const resumed = latestRequests();
    expect(screen.getByText("Thu 3 Dec")).toBeInTheDocument();
    for (const [current, previous] of [
      [resumed.queues, before.queues],
      [resumed.business, before.business],
      [resumed.sales, before.sales],
      [resumed.bids, before.bids],
    ]) {
      expect(current?.args).toEqual({ tick: started + 10 * minute });
      expect(current?.args).not.toEqual(previous?.args);
    }
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(1);
    });
    expect(latestRequests()).toEqual(resumed);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts refreshing if the tab becomes visible before the listener attaches", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");

    function DashboardBecomesVisible() {
      useLayoutEffect(() => {
        visibility.mockReturnValue("visible");
      }, []);
      return <AdminDashboard />;
    }

    render(
      <MemoryRouter>
        <DashboardBecomesVisible />
      </MemoryRouter>
    );
    const attached = latestRequests();
    expect(attached.queues?.args).not.toEqual({ tick: noon });
    act(() => {
      vi.advanceTimersByTime(6 * minute);
    });
    expect(latestRequests().queues?.args).not.toEqual(attached.queues?.args);
  });

  it.each([
    {
      refresh: "a sale boundary",
      closesIn: 20_000,
      salesCapped: false,
      elapsed: 20_000,
    },
    {
      refresh: "a capped-sales refresh",
      closesIn: 2 * minute,
      salesCapped: true,
      elapsed: minute,
    },
  ])(
    "retains the focused sale link during $refresh while the fresh read is pending",
    ({ closesIn, salesCapped, elapsed }) => {
      vi.mocked(useQueries).mockReturnValue({
        sales: {
          closingSoon: [{ ...sale, closesAt: noon + closesIn }],
          salesCapped,
        },
        bids,
      });
      showToday();
      const live = within(screen.getByRole("region", { name: "Live now" }));
      const link = live.getByRole("link", { name: /Summer equipment sale/ });
      link.focus();
      vi.mocked(useQueries).mockReturnValue({ bids });
      act(() => {
        vi.advanceTimersByTime(elapsed);
      });
      expect(
        live.queryByRole("status", { name: "Loading Live now" })
      ).not.toBeInTheDocument();
      expect(live.getByRole("link", { name: /Summer equipment sale/ })).toBe(
        link
      );
      expect(link).toHaveFocus();
    }
  );

  it("keeps the queue link focused when a refreshed draft moves to Overdue", () => {
    const draft = {
      key: "draftSales",
      count: 1,
      capped: false,
      oldestAt: noon + minute,
      oldestDueAt: noon + minute,
      overdueCount: 0,
      dueTodayCount: 1,
      readinessUnchecked: true,
    };
    const payout = {
      ...draft,
      key: "sellerPayouts",
      dueTodayCount: 0,
      readinessUnchecked: false,
    };
    vi.mocked(useQueries).mockReturnValue({
      queues: { allClear: false, unavailable: [], queues: [draft, payout] },
    });
    showToday();
    const work = within(screen.getByRole("region", { name: "Needs you" }));
    const link = work.getByRole("link", { name: /Draft sales due to open/ });
    expect(work.getByRole("heading", { name: "Due today" })).toBeVisible();
    link.focus();

    vi.mocked(useQueries).mockReturnValue({
      queues: {
        allClear: false,
        unavailable: [],
        queues: [{ ...draft, overdueCount: 1, dueTodayCount: 0 }, payout],
      },
    });
    act(() => {
      vi.advanceTimersByTime(5 * minute);
    });
    expect(work.getByRole("heading", { name: "Overdue" })).toBeVisible();
    expect(
      work.queryByRole("heading", { name: "Due today" })
    ).not.toBeInTheDocument();
    expect(work.getByRole("link", { name: /Draft sales due to open/ })).toBe(
      link
    );
    expect(link).toHaveFocus();
    expect(link).toHaveTextContent("1 overdue");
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
