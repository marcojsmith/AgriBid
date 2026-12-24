import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { api } from "convex/_generated/api";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { expectNoA11yViolations } from "@/test/axe";
import {
  fixtureLotId,
  makeBidRow,
  makeWatchedLot,
  makeWonRow,
} from "@/components/my-bids/fixtures";
import {
  makeRegistration,
  mutationMock,
  resetConvexState,
  setQuery,
} from "@/pages/register/testing";
import { formatSastWeekday } from "@/lib/dates";

import MyBids from "./MyBids";

const pages = vi.hoisted(
  (): {
    value: Record<string, { results: unknown[]; status: string } | undefined>;
  } => ({ value: {} })
);
vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  const { getFunctionName: nameOf } = await import("convex/server");
  return {
    useQuery: t.mockUseQuery,
    useMutation: t.mockUseMutation,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    usePaginatedQuery: (ref: FunctionReference<"query">, args: unknown) => {
      if (args === "skip") {
        return { results: [], status: "LoadingFirstPage", loadMore: vi.fn() };
      }
      const page = pages.value[nameOf(ref)];
      return {
        results: page?.results ?? [],
        status: page?.status ?? "Exhausted",
        loadMore: vi.fn(),
      };
    },
  };
});
vi.mock("@/hooks/useBranding", () => ({
  useBranding: () => ({ businessInfo: {} }),
}));

const NOW = Date.now();
const COUNTS = { bidding: 2, won: 1, lost: 1, watching: 1 };

/**
 * Shows the current URL so tests can see the tab being kept in it.
 *
 * @returns The path and query
 */
function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

/**
 * Renders the page at a URL.
 *
 * @param entry - The URL
 * @returns Renders the current fixture again without resetting its URL
 */
function renderPage(entry = "/dashboard/bids") {
  const tree = () => (
    <MemoryRouter initialEntries={[entry]}>
      <MyBids />
      <Where />
    </MemoryRouter>
  );
  const view = render(tree());
  return () => {
    view.rerender(tree());
  };
}

/**
 * Registers the queries of a buyer with data in every tab.
 *
 * @param overrides - Overview fields to replace
 * @param overrides.bidding - Bidding rows
 * @param overrides.lost - Lost rows
 * @param overrides.counts - Tab counts
 */
function seed(
  overrides: {
    bidding?: ReturnType<typeof makeBidRow>[];
    lost?: ReturnType<typeof makeBidRow>[];
    counts?: typeof COUNTS;
  } = {}
) {
  setQuery(api.auctions.queries.getMyBidsOverview, {
    bidding: overrides.bidding ?? [
      makeBidRow(NOW),
      makeBidRow(NOW, {
        _id: fixtureLotId("case4240"),
        title: "Case 4240",
        status: "under_consideration",
        isLeadingConsideration: true,
        considerationDeadline: NOW + 24 * 3_600_000,
        auctionEndTime: NOW - 3_600_000,
      }),
    ],
    lost: overrides.lost ?? [
      makeBidRow(NOW, {
        _id: fixtureLotId("ford"),
        title: "Ford 5000",
        status: "sold",
        auctionEndTime: NOW - 20 * 3_600_000,
      }),
    ],
    counts: overrides.counts ?? COUNTS,
  });
  setQuery(
    api.watchlist.getWatchedCount,
    (overrides.counts ?? COUNTS).watching
  );
  setQuery(api.registration.getMyBidEligibility, { kind: "ok" });
  setQuery(api.lotPayments.getMyPaymentSummary, {
    unpaidCount: 0,
    awaitingCount: 0,
    claimedCount: 0,
    nextPayBy: null,
    nextAmountDue: null,
    awaiting: [],
    nextLotId: null,
  });
  setQuery(api.admin.getVatRate, { vatRatePct: 15 });
  setQuery(api.registration.getMyRegistration, makeRegistration());
  setQuery(api.userPreferences.getMyPreferences, null);
}

describe("MyBids", () => {
  beforeEach(() => {
    resetConvexState();
    pages.value = {};
  });

  it("has no accessibility violations: every tab and the bid sheet", async () => {
    seed();
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [makeWonRow(NOW)],
      status: "Exhausted",
    };
    pages.value[getFunctionName(api.watchlist.getWatchedLots)] = {
      results: [makeWatchedLot(NOW)],
      status: "Exhausted",
    };
    renderPage();
    await expectNoA11yViolations({ page: true });
    for (const tab of [/^Won/, /^Lost/, /^Watching/]) {
      fireEvent.click(screen.getByRole("tab", { name: tab }));
      await expectNoA11yViolations({ page: true });
    }
    fireEvent.click(screen.getByRole("tab", { name: /^Bidding/ }));
    fireEvent.click(screen.getByRole("button", { name: /Bid R/ }));
    await screen.findByRole("dialog");
    await expectNoA11yViolations({ page: true });
  });

  it("shows a loading state until the overview arrives", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { name: "My bids", level: 1 })
    ).toBeVisible();
    expect(
      screen.getByRole("status", { name: "Loading my bids" })
    ).toBeVisible();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("opens on Bidding with counts, a live group and a with-the-seller group", () => {
    seed();
    renderPage();
    expect(screen.getByRole("tab", { name: /^Bidding/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByRole("tab", { name: /^Won/ }).textContent).toContain(
      "1"
    );
    expect(screen.getByRole("heading", { name: "Live" })).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "With the seller" })
    ).toBeVisible();
    expect(screen.getByText("New Holland T6070")).toBeVisible();
    expect(screen.getByText("Case 4240")).toBeVisible();
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "my-bids-tab-bidding"
    );
    expect(screen.getByRole("button", { name: /Bid R/ })).toBeVisible();
  });

  it("keeps the tab in the URL and shows the Lost tab", () => {
    seed();
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: /^Lost/ }));
    expect(screen.getByTestId("where")).toHaveTextContent(
      "/dashboard/bids?tab=lost"
    );
    expect(screen.getByText("Ford 5000")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "See current sales" })
    ).toHaveAttribute("href", "/auctions");
  });

  it("reads the tab from the URL and ignores an unknown one", () => {
    seed();
    renderPage("/dashboard/bids?tab=nonsense");
    expect(screen.getByRole("tab", { name: /^Bidding/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  });

  it("opens Won from a payment notice while bidding is live and puts the linked lot first", () => {
    seed();
    const recent = makeWonRow(NOW);
    const linked = makeWonRow(NOW, {
      lotId: fixtureLotId("older"),
      title: "Older win",
      paymentId: `${recent.paymentId}_older` as typeof recent.paymentId,
    });
    const key = getFunctionName(api.lotPayments.getMyWonLots);
    pages.value = { [key]: { results: [recent], status: "CanLoadMore" } };
    setQuery(api.lotPayments.getMyWonLot, linked);
    const refresh = renderPage(`/dashboard/bids?tab=won&lot=${linked.lotId}`);

    expect(screen.getByRole("tab", { name: /^Won/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.queryByRole("heading", { name: "Live" })).toBeNull();
    expect(screen.getAllByRole("article")[0]).toHaveAccessibleName("Older win");
    pages.value = { [key]: { results: [recent, linked], status: "Exhausted" } };
    refresh();
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(screen.getAllByRole("article")[0]).toHaveAccessibleName("Older win");
    fireEvent.click(screen.getByRole("tab", { name: /^Bidding/ }));
    expect(screen.getByTestId("where")).toHaveTextContent(
      /^\/dashboard\/bids\?tab=bidding$/
    );
    fireEvent.click(screen.getByRole("tab", { name: /^Won/ }));
    expect(screen.getAllByRole("article")[0]).toHaveAccessibleName(
      recent.title
    );
  });

  it("keeps the rest of Won available when the linked payment cannot be loaded", () => {
    seed();
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [makeWonRow(NOW)],
      status: "Exhausted",
    };
    setQuery(api.lotPayments.getMyWonLot, null);
    renderPage("/dashboard/bids?tab=won&lot=invalid");

    expect(screen.getByText("This payment is unavailable.")).toBeVisible();
    expect(screen.getByRole("article")).toHaveAccessibleName("JCB 3CX 4x4 TLB");
  });

  it("still flags another overdue payment when a confirmed win is linked", () => {
    seed();
    const linked = makeWonRow(NOW, { status: "confirmed", confirmedAt: NOW });
    const payBy = NOW - 2 * 24 * 3_600_000;
    const amountDue = 20_000;
    setQuery(api.lotPayments.getMyWonLot, linked);
    setQuery(api.lotPayments.getMyPaymentSummary, {
      unpaidCount: 1,
      awaitingCount: 1,
      claimedCount: 0,
      nextPayBy: payBy,
      nextAmountDue: amountDue,
      awaiting: [{ payBy, amountDue }],
      nextLotId: fixtureLotId("overdue"),
    });
    renderPage(`/dashboard/bids?tab=won&lot=${linked.lotId}`);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Payment overdue\. Pay R.20.000 now/
    );
    expect(screen.getByRole("article")).toHaveAccessibleName(linked.title);
  });

  it("honors a legacy Won link when the buyer has no bids or payments", () => {
    seed({ counts: { bidding: 0, won: 0, lost: 0, watching: 0 } });
    renderPage("/dashboard/bids?tab=won");
    expect(screen.getByRole("tab", { name: /^Won/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByText("No won lots yet")).toBeVisible();
  });

  it("shows the Watching tab", () => {
    seed();
    pages.value[getFunctionName(api.watchlist.getWatchedLots)] = {
      results: [makeWatchedLot(NOW)],
      status: "Exhausted",
    };
    renderPage("/dashboard/bids?tab=watching");
    expect(screen.getByText("John Deere 8370RT")).toBeVisible();
    expect(screen.getByText("Lots you bid on are added here.")).toBeVisible();
  });

  it("shows the Won tab with the payment banner above the tabs", () => {
    seed();
    setQuery(api.lotPayments.getMyPaymentSummary, {
      unpaidCount: 1,
      awaitingCount: 1,
      claimedCount: 0,
      nextPayBy: NOW + 3_600_000,
      nextAmountDue: 113_496,
      awaiting: [{ payBy: NOW + 3_600_000, amountDue: 113_496 }],
      nextLotId: fixtureLotId("jcb3cx"),
    });
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [makeWonRow(NOW)],
      status: "Exhausted",
    };
    renderPage("/dashboard/bids?tab=won");
    expect(screen.getByText(/^Pay R.113.496 by /)).toBeVisible();
    expect(screen.getByRole("button", { name: "Pay by EFT" })).toBeVisible();
  });

  it("shows loading rows, then an empty Won tab", () => {
    seed();
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [],
      status: "LoadingFirstPage",
    };
    const { unmount } = render(
      <MemoryRouter initialEntries={["/dashboard/bids?tab=won"]}>
        <MyBids />
      </MemoryRouter>
    );
    expect(screen.queryByText("No won lots yet")).toBeNull();
    unmount();
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [],
      status: "Exhausted",
    };
    renderPage("/dashboard/bids?tab=won");
    expect(screen.getByText("No won lots yet")).toBeVisible();
  });

  it("opens on Won when nothing is being bid on and a lot awaits payment", () => {
    seed({ bidding: [], counts: { ...COUNTS, bidding: 0 } });
    setQuery(api.lotPayments.getMyPaymentSummary, {
      unpaidCount: 1,
      awaitingCount: 1,
      claimedCount: 0,
      nextPayBy: NOW,
      nextAmountDue: 113_496,
      awaiting: [{ payBy: NOW, amountDue: 113_496 }],
      nextLotId: fixtureLotId("jcb3cx"),
    });
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [makeWonRow(NOW)],
      status: "Exhausted",
    };
    renderPage();
    expect(screen.getByRole("tab", { name: /^Won/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  });

  it("stays on Bidding when nothing is being bid on and nothing awaits payment", () => {
    seed({ bidding: [], counts: { ...COUNTS, bidding: 0 } });
    renderPage();
    expect(screen.getByRole("tab", { name: /^Bidding/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByText("Nothing to bid on")).toBeVisible();
  });

  it("waits for the payment summary before choosing a default tab", () => {
    seed({ bidding: [], counts: { ...COUNTS, bidding: 0 } });
    setQuery(api.lotPayments.getMyPaymentSummary, undefined);
    renderPage();
    expect(
      screen.getByRole("status", { name: "Loading my bids" })
    ).toBeVisible();
  });

  it("does not move the buyer to another tab when the payment summary changes", () => {
    seed({ bidding: [], counts: { ...COUNTS, bidding: 0 } });
    const awaiting = {
      unpaidCount: 1,
      awaitingCount: 1,
      claimedCount: 0,
      nextPayBy: NOW,
      nextAmountDue: 113_496,
      awaiting: [{ payBy: NOW, amountDue: 113_496 }],
      nextLotId: fixtureLotId("jcb3cx"),
    };
    setQuery(api.lotPayments.getMyPaymentSummary, awaiting);
    const view = render(
      <MemoryRouter initialEntries={["/dashboard/bids"]}>
        <MyBids />
      </MemoryRouter>
    );
    expect(screen.getByRole("tab", { name: /^Won/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    setQuery(api.lotPayments.getMyPaymentSummary, {
      ...awaiting,
      awaitingCount: 0,
      awaiting: [],
      claimedCount: 1,
    });
    view.rerender(
      <MemoryRouter initialEntries={["/dashboard/bids"]}>
        <MyBids />
      </MemoryRouter>
    );
    expect(screen.getByRole("tab", { name: /^Won/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  });

  it("takes the Won banner from the payment summary, not only the loaded page", () => {
    seed();
    setQuery(api.lotPayments.getMyPaymentSummary, {
      unpaidCount: 3,
      awaitingCount: 3,
      claimedCount: 0,
      nextPayBy: NOW + 86_400_000,
      nextAmountDue: 1000,
      awaiting: Array.from({ length: 3 }, () => ({
        payBy: NOW + 86_400_000,
        amountDue: 1000,
      })),
      nextLotId: fixtureLotId("jcb3cx"),
    });
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [],
      status: "Exhausted",
    };
    renderPage("/dashboard/bids?tab=won");
    expect(
      screen.getByText(
        `3 lots to pay. First due ${formatSastWeekday(NOW + 86_400_000)}`
      )
    ).toBeVisible();
  });

  it("shows no payment banner until the summary has loaded", () => {
    seed();
    setQuery(api.lotPayments.getMyPaymentSummary, undefined);
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [makeWonRow(NOW)],
      status: "CanLoadMore",
    };
    renderPage("/dashboard/bids?tab=won");
    expect(screen.queryByText(/^Pay R/)).toBeNull();
    expect(screen.getByRole("button", { name: "Pay by EFT" })).toBeVisible();
  });

  it("uses the loaded rows when the summary has no awaiting list", () => {
    seed();
    setQuery(api.lotPayments.getMyPaymentSummary, {
      unpaidCount: 1,
      awaitingCount: 1,
      claimedCount: 0,
      nextPayBy: NOW + 3_600_000,
      nextAmountDue: 99_696,
      nextLotId: fixtureLotId("jcb3cx"),
    });
    pages.value[getFunctionName(api.lotPayments.getMyWonLots)] = {
      results: [makeWonRow(NOW)],
      status: "Exhausted",
    };
    renderPage("/dashboard/bids?tab=won");
    expect(screen.getByText(/^Pay R.99.696 by /)).toBeVisible();
  });

  it("says how many lost lots are shown when there are more", () => {
    seed({ counts: { ...COUNTS, lost: 60 } });
    renderPage("/dashboard/bids?tab=lost");
    expect(screen.getByText("Showing your latest 1.")).toBeVisible();
  });

  it("shows an empty Lost tab", () => {
    seed({ lost: [], counts: { ...COUNTS, lost: 0 } });
    renderPage("/dashboard/bids?tab=lost");
    expect(screen.getByText("No lost lots")).toBeVisible();
  });

  it("shows one empty state, not the tabs, to a new buyer", () => {
    seed({
      bidding: [],
      lost: [],
      counts: { bidding: 0, won: 0, lost: 0, watching: 0 },
    });
    renderPage();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByText("No bids yet")).toBeVisible();
    expect(screen.getByText("Lots you bid on show here.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Browse sales" })).toBeVisible();
  });

  it("tells an unfinished buyer they can still watch lots", () => {
    seed({
      bidding: [],
      lost: [],
      counts: { bidding: 0, won: 0, lost: 0, watching: 0 },
    });
    setQuery(api.registration.getMyBidEligibility, {
      kind: "incomplete",
      step: 2,
      totalSteps: 4,
    });
    renderPage();
    expect(
      screen.getByText("Finish registration to bid. Step 2 of 4.")
    ).toBeVisible();
    expect(screen.getByText("You can watch lots now.")).toBeVisible();
  });

  it("hides the bid button while the buyer cannot bid and shows the banner", () => {
    seed();
    setQuery(api.registration.getMyBidEligibility, {
      kind: "deposit_due",
      amount: 5000,
    });
    renderPage();
    expect(screen.getByText(/Pay your R.5.000 deposit to bid\./)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Bid R/ })).toBeNull();
  });

  it("shows nothing about registration while eligibility loads", () => {
    seed();
    setQuery(api.registration.getMyBidEligibility, undefined);
    renderPage();
    expect(screen.queryByRole("region", { name: "Registration" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Bid R/ })).toBeNull();
  });

  it("notes a soft close and the shared closing time of live lots", () => {
    seed({
      bidding: [
        makeBidRow(NOW, {
          isExtended: true,
          extendedEndTime: NOW + 100_000,
        }),
      ],
    });
    renderPage();
    expect(screen.getByText("Soft close")).toBeVisible();
  });

  it("notes the shared closing time when no lot is extended", () => {
    seed({
      bidding: [makeBidRow(NOW), makeBidRow(NOW, { _id: fixtureLotId("b") })],
    });
    renderPage();
    expect(
      screen.getByText(/^Closes (Mon|Tue|Wed|Thu|Fri|Sat|Sun) /)
    ).toBeVisible();
  });
});

describe("MyBids bidding order and alerts", () => {
  const offer = "Your bid is placed. Want an alert if you're outbid?";
  const lotA = (winning: boolean) =>
    makeBidRow(NOW, {
      _id: fixtureLotId("a"),
      title: "Lot Alpha",
      isWinning: winning,
      auctionEndTime: NOW + 3_600_000,
    });
  const lotB = (winning: boolean) =>
    makeBidRow(NOW, {
      _id: fixtureLotId("b"),
      title: "Lot Bravo",
      isWinning: winning,
      auctionEndTime: NOW + 7_200_000,
    });
  const titles = () =>
    screen.getAllByRole("article").map((a) => a.getAttribute("aria-label"));
  const bidButton = (title: string) =>
    within(screen.getByRole("article", { name: title })).getByRole("button", {
      name: /^Bid R/,
    });
  const tree = () => (
    <MemoryRouter initialEntries={["/dashboard/bids?tab=bidding"]}>
      <MyBids />
    </MemoryRouter>
  );

  beforeEach(() => {
    resetConvexState();
    pages.value = {};
    localStorage.clear();
    vi.stubGlobal("Notification", { permission: "default" });
    vi.stubGlobal("PushManager", {});
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: () => Promise.resolve(undefined),
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  function seedOrder(a: boolean, b: boolean) {
    seed({ bidding: [lotA(a), lotB(b)] });
    setQuery(api.admin.platformSettings.getPlatformSettings, {
      watchAlertsEnabled: true,
    });
    setQuery(api.push.getVapidPublicKey, "key");
    setQuery(api.push.hasMySubscription, false);
  }

  it("lists the outbid lot first", () => {
    seedOrder(true, false);
    render(tree());
    expect(titles()).toEqual(["Lot Bravo", "Lot Alpha"]);
  });

  it("keeps the order while the list is focused and re-sorts after", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    seedOrder(false, false);
    const view = render(tree());
    act(() => {
      bidButton("Lot Bravo").focus();
    });
    seedOrder(true, false);
    view.rerender(tree());
    expect(titles()).toEqual(["Lot Alpha", "Lot Bravo"]);
    act(() => {
      bidButton("Lot Bravo").blur();
      vi.advanceTimersByTime(1_000);
    });
    expect(titles()).toEqual(["Lot Bravo", "Lot Alpha"]);
  });

  it.each(["touch", "mouse"])(
    "holds the order while a %s is down, and re-sorts after it lifts",
    (kind) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      seedOrder(false, false);
      const view = render(tree());
      const row = screen.getByRole("article", { name: "Lot Alpha" });
      if (kind === "touch") fireEvent.touchStart(row);
      else fireEvent.pointerDown(row, { pointerType: "mouse" });
      // Scrolling cancels a touch pointer while the finger stays down.
      fireEvent.pointerCancel(row, { pointerType: "touch" });
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      seedOrder(true, false);
      view.rerender(tree());
      expect(titles()).toEqual(["Lot Alpha", "Lot Bravo"]);
      if (kind === "touch") fireEvent.touchEnd(row);
      else fireEvent.pointerUp(row, { pointerType: "mouse" });
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(titles()).toEqual(["Lot Bravo", "Lot Alpha"]);
    }
  );

  it("ignores a Bid tap on a row that has just moved", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    seedOrder(false, false);
    const view = render(tree());
    seedOrder(true, false);
    view.rerender(tree());
    fireEvent.click(bidButton("Lot Bravo"));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    fireEvent.click(bidButton("Lot Bravo"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Lot Bravo");
  });

  it("holds the order under an open sheet and bids on the lot it names", async () => {
    seedOrder(false, false);
    const view = render(tree());
    fireEvent.click(bidButton("Lot Bravo"));
    const sheet = screen.getByRole("dialog");
    expect(sheet).toHaveTextContent("Lot Bravo");
    seedOrder(true, false);
    view.rerender(tree());
    expect(
      Array.from(document.querySelectorAll("article")).map((a) =>
        a.getAttribute("aria-label")
      )
    ).toEqual(["Lot Alpha", "Lot Bravo"]);
    fireEvent.click(within(sheet).getByRole("button", { name: /Confirm bid/ }));
    await waitFor(() => {
      expect(
        mutationMock(api.auctions.mutations.bidding.placeBid)
      ).toHaveBeenCalledWith({ lotId: fixtureLotId("b"), amount: 421_000 });
    });
  });

  it("offers alerts after a bid from a row, and focuses its title after", async () => {
    seedOrder(false, false);
    render(tree());
    fireEvent.click(bidButton("Lot Alpha"));
    fireEvent.click(screen.getByRole("button", { name: /Confirm bid/ }));
    expect(await screen.findByText(offer)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Lot Alpha" })).toHaveFocus();
    });
  });

  it("shows the alerts row on the Bidding tab", async () => {
    seedOrder(false, false);
    render(tree());
    const panel = screen.getByRole("tabpanel");
    expect(
      await within(panel).findByText("Alerts off on this phone")
    ).toBeVisible();
  });

  it("says once, in the row, what an iPhone needs after a bid", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
    seedOrder(false, false);
    render(tree());
    fireEvent.click(bidButton("Lot Alpha"));
    fireEvent.click(screen.getByRole("button", { name: /Confirm bid/ }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    const panel = screen.getByRole("tabpanel");
    expect(
      within(panel).getAllByText(/add AgriBid to your Home Screen/)
    ).toHaveLength(1);
    vi.restoreAllMocks();
  });
});
