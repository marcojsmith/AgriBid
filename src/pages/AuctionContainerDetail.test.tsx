import type { ReactNode } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HelmetProvider } from "react-helmet-async";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

import { expectNoA11yViolations } from "@/test/axe";

import AuctionContainerDetail from "./AuctionContainerDetail";

const SPACES = /[\u202f\u00a0]/g;
const NOW = Date.UTC(2025, 10, 23, 8, 0);
const HOUR = 3_600_000;

interface MockState {
  results: Record<string, unknown>;
  calls: { name: string; args: unknown }[];
  authed: boolean;
  authLoading: boolean;
  pastCta: boolean;
  toggle: ReturnType<typeof vi.fn>;
  push: {
    reminded: boolean;
    availability: string;
    step: string;
    result: string;
    enable: ReturnType<typeof vi.fn>;
    disable: ReturnType<typeof vi.fn>;
  };
}

const h = vi.hoisted(() => {
  const state: MockState = {
    results: {},
    calls: [],
    authed: false,
    authLoading: false,
    pastCta: false,
    toggle: vi.fn(),
    push: {
      reminded: false,
      availability: "ready",
      step: "permission",
      result: "granted",
      enable: vi.fn(),
      disable: vi.fn(),
    },
  };
  return state;
});

vi.mock("convex/react", () => ({
  useQuery: (ref: { name: string }, args: unknown) => {
    if (args === "skip") return undefined;
    h.calls.push({ name: ref.name, args });
    return h.results[ref.name];
  },
  useMutation: () => h.toggle,
  useConvexAuth: () => ({
    isAuthenticated: h.authed,
    isLoading: h.authLoading,
  }),
}));
vi.mock("@/contexts/watchIdentityContext", () => ({
  useWatchIdentity: () => "user1",
}));
vi.mock("@/hooks/useDisplayedWatches", () => ({
  useDisplayedWatches: (ids: string[], authenticated: boolean) => (
    h.calls.push({ name: "displayedWatches", args: ids }),
    {
      watchedIds: new Set(
        authenticated
          ? ((h.results.getWatchedLotIds as string[] | undefined) ?? [])
          : []
      ),
      loadingIds: new Set(),
    }
  ),
}));
vi.mock("convex/_generated/api", () => {
  const ref = (name: string) => ({ name });
  return {
    api: {
      auctions: {
        getPublishedAuction: ref("getPublishedAuction"),
        getEventFacets: ref("getEventFacets"),
        getEventLots: ref("getEventLots"),
      },
      admin: {
        platformSettings: { getPlatformSettings: ref("getPlatformSettings") },
        getVatRate: ref("getVatRate"),
      },
      engagement: { getMostEngagedLots: ref("getMostEngagedLots") },
      watchlist: {
        getWatchedLotIds: ref("getWatchedLotIds"),
        toggleWatchlist: ref("toggleWatchlist"),
      },
      transport: { requestQuote: ref("requestQuote") },
      users: { getMyKYCDetails: ref("getMyKYCDetails") },
    },
  };
});
vi.mock("@/hooks/useNow", () => ({ useNow: () => NOW }));
vi.mock("@/hooks/useScrolledPast", () => ({
  useScrolledPast: () => [() => undefined, h.pastCta],
}));
vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("@/hooks/useBranding", () => ({
  useBranding: () => ({ businessInfo: { whatsapp: "+27 83 700 0000" } }),
}));
vi.mock("@/hooks/usePushReminders", () => ({
  usePushReminders: () => ({
    reminded: h.push.reminded,
    availability: h.push.availability,
    nextStep: () => h.push.step,
    enable: h.push.enable,
    disable: h.push.disable,
  }),
}));
const toast = vi.hoisted(() => ({
  info: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
const showToast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ds/showToast", () => ({ showToast }));

const wa = vi.hoisted(() => ({
  message: "Watching. Find this lot in your watchlist.",
  open: false,
  onAllow: vi.fn(),
}));
vi.mock("@/hooks/useWatchAlerts", () => ({
  useWatchAlerts: () => ({
    afterWatch: () => Promise.resolve(wa.message),
    promptProps: {
      open: wa.open,
      onOpenChange: vi.fn(),
      onAllow: wa.onAllow,
      description: "Get an alert 1 hour before close and if you're outbid?",
      allowLabel: "Allow alerts",
    },
  }),
}));

const settings = {
  buyerPremiumPct: 12,
  deposit: { enabled: true, amount: 5000, refundDays: 3 },
  sellerCosts: { commissionPct: 8, payoutDays: 7 },
  financeContact: { name: "Lee-Anne", company: null, phone: "083 277 0178" },
  pushRemindersEnabled: false,
  minPhotosPerLot: 8,
};

const liveAuction = {
  _id: "a1",
  title: "Year End Auction",
  startTime: NOW - HOUR,
  endTime: NOW + 50 * HOUR,
  effectiveEndTime: NOW + 50 * HOUR,
  status: "published",
};

const lot = (over: Record<string, unknown> = {}) => ({
  _id: "l1",
  title: "T",
  make: "New Holland",
  model: "T6070",
  year: 2016,
  operatingHours: 4850,
  location: "Malmesbury",
  lotNumber: 3,
  auctionId: "a1",
  startingPrice: 400_000,
  currentPrice: 400_000,
  reserveState: "applies",
  watchers: 8,
  bids: 0,
  effectiveEndTime: NOW + 50 * HOUR,
  status: "assigned",
  ...over,
});

const facets = (over: Record<string, unknown> = {}) => ({
  total: 85,
  capped: false,
  categories: [{ categoryId: "c1", name: "Tractors", count: 48 }],
  makes: [{ make: "Ford", count: 8 }],
  priceRange: { min: 1000, max: 900_000 },
  outcomes: { sold: 0, notSold: 0, underConsideration: 0, soldTotal: 0 },
  ...over,
});

function setup(over: Record<string, unknown> = {}) {
  h.results = {
    getPublishedAuction: liveAuction,
    getPlatformSettings: settings,
    getEventFacets: facets(),
    getEventLots: { matched: 85, lots: [lot()] },
    getMostEngagedLots: [
      {
        lot: {
          make: "New Holland",
          model: "T6070",
          year: 2016,
          currentPrice: 450_000,
          startingPrice: 400_000,
        },
        bids: 2,
      },
    ],
    getWatchedLotIds: [],
    getVatRate: { vatRatePct: 15 },
    ...over,
  };
}

function pageTree(path = "/auctions/a1", extra: ReactNode = null) {
  return (
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        {extra}
        <Routes>
          <Route path="/auctions/:id" element={<AuctionContainerDetail />} />
          <Route path="/login" element={<LoginEcho />} />
          <Route path="/sign-up" element={<LoginEcho page="sign-up page" />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>
  );
}

/**
 * The sign-in page stand-in: shows the query string it was opened with.
 *
 * @param props - Component props
 * @param props.page - Which page it stands for
 * @returns The page text and the query string in a hidden output element
 */
function LoginEcho({ page = "login page" }: { page?: string }) {
  const { search } = useLocation();
  return (
    <>
      <p>{page}</p>
      <output data-testid="login-search">{search}</output>
    </>
  );
}

function renderPage(path = "/auctions/a1") {
  return render(pageTree(path));
}

/**
 * The last element of a non-empty list.
 *
 * @param items - The list
 * @returns Its last element
 */
function lastOf<T>(items: T[]): T {
  const item = items[items.length - 1];
  if (item === undefined) throw new Error("Expected at least one element");
  return item;
}

const lastLotsArgs = () =>
  [...h.calls].reverse().find((c) => c.name === "getEventLots")?.args as Record<
    string,
    unknown
  >;

const searchBox = () =>
  screen.getByRole("searchbox", { name: "Search make or model" });

const typeSearch = (value: string) => {
  fireEvent.change(searchBox(), { target: { value } });
};

const pause = (ms = 300) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

/**
 * The distinct searches sent to `getEventLots`, in order.
 *
 * @returns Each search value once
 */
const sentSearches = () => [
  ...new Set(
    h.calls
      .filter((c) => c.name === "getEventLots")
      .map((c) => (c.args as { search?: string }).search)
  ),
];

describe("AuctionContainerDetail", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    h.calls = [];
    h.authed = false;
    h.authLoading = false;
    h.pastCta = false;
    h.push.reminded = false;
    h.push.availability = "ready";
    h.push.step = "permission";
    h.push.enable.mockImplementation(() => Promise.resolve(h.push.result));
    h.push.result = "granted";
    h.push.disable.mockResolvedValue(undefined);
    setup();
  });

  it("has no accessibility violations: sale page, fees and transport sheets", async () => {
    const view = renderPage();
    await expectNoA11yViolations({ page: true });
    fireEvent.click(screen.getAllByRole("button", { name: "Fees & rules" })[0]);
    await expectNoA11yViolations({ page: true });
    view.unmount();
    renderPage();
    fireEvent.click(
      screen.getAllByRole("button", { name: /Request a transport quote/ })[0]
    );
    await expectNoA11yViolations({ page: true });
  });

  it("shows a loading state, then not-found for a missing sale", () => {
    h.results = { getPublishedAuction: undefined };
    const { unmount } = renderPage();
    // A screen high at every width, so the footer is not seen and then moved.
    expect(screen.getByText(/Loading sale/i)).toHaveClass("min-h-dvh");
    unmount();
    h.results = {
      getPublishedAuction: null,
      getPlatformSettings: settings,
      getVatRate: { vatRatePct: 15 },
    };
    renderPage();
    expect(screen.getByText("Sale not found")).toBeInTheDocument();
  });

  it("renders a live sale: header, cost box on the most engaged lot, lots and footer blocks", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: "Year End Auction" })
    ).toBeVisible();
    expect(screen.getByText("Closes in 2d 2h")).toBeVisible();
    expect(screen.getAllByText("e.g. 2016 New Holland T6070")).toHaveLength(2);
    expect(screen.getByText("85 lots")).toBeVisible();
    expect(screen.getByText("Lot 3")).toBeVisible();
    expect(screen.getByText("Before you bid")).toBeVisible();
    expect(
      screen.getByRole("link", { name: /free valuation/ })
    ).toHaveAttribute("href", "https://wa.me/27837000000");
    expect(screen.getByRole("link", { name: /Sales/ })).toHaveAttribute(
      "href",
      "/auctions"
    );
  });

  it("falls back to the first lot for the cost box when nothing is engaged yet", () => {
    setup({ getMostEngagedLots: [] });
    renderPage();
    expect(screen.getAllByText("e.g. New Holland T6070")).toHaveLength(2);
  });

  it("falls back to the first lot's current bid, and hides the cost box with no lots", () => {
    setup({
      getMostEngagedLots: [],
      getEventLots: {
        matched: 1,
        lots: [lot({ bids: 2, currentPrice: 500_000 })],
      },
    });
    const { unmount } = renderPage();
    expect(screen.getAllByText("e.g. New Holland T6070")).toHaveLength(2);
    unmount();
    setup({
      getMostEngagedLots: [],
      getEventFacets: facets({ total: 0 }),
      getEventLots: { matched: 0, lots: [] },
    });
    renderPage();
    expect(screen.queryByText(/^e\.g\./)).toBeNull();
    expect(screen.getByText("No lots in this sale yet.")).toBeVisible();
  });

  it("keeps a live empty sale's direct link and share but gives no live bidding prompt while data loads", () => {
    setup({
      getPublishedAuction: { ...liveAuction, empty: true },
      getMostEngagedLots: undefined,
      getEventFacets: undefined,
      getEventLots: undefined,
    });
    h.pastCta = true;
    renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: liveAuction.title })
    ).toBeVisible();
    expect(screen.getByText("No lots in this sale yet.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Share" })).toBeVisible();
    expect(screen.queryByText("Live")).toBeNull();
    expect(screen.queryByRole("link", { name: "Register to bid" })).toBeNull();
    expect(screen.queryByText("Before you bid")).toBeNull();
  });

  it("opens the Fees & rules sheet with both example totals", () => {
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: "Fees & rules" })[0]);
    expect(screen.getByRole("dialog", { name: "Fees & rules" })).toBeVisible();
    expect(screen.getByText("Example")).toBeVisible();
  });

  it("opens the transport quote sheet from the header and Before you bid", () => {
    renderPage();
    const buttons = screen.getAllByRole("button", {
      name: /Request a transport quote/,
    });
    expect(buttons.length).toBeGreaterThan(0);
    fireEvent.click(buttons[0]);
    expect(
      screen.getByRole("dialog", { name: "Request a transport quote" })
    ).toBeVisible();
  });

  it("filters by category, make, price and search and sorts", () => {
    vi.useFakeTimers();
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Tractors 48" }));
    expect(lastLotsArgs()).toMatchObject({ categoryId: "c1" });
    fireEvent.click(screen.getByRole("button", { name: "Ford 8" }));
    expect(lastLotsArgs()).toMatchObject({ make: "Ford" });
    fireEvent.click(screen.getByRole("button", { name: /^Price/ }));
    fireEvent.change(screen.getByLabelText("From (R)"), {
      target: { value: "5000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show lots" }));
    expect(lastLotsArgs()).toMatchObject({ minPrice: 5000 });
    typeSearch(" jx45 ");
    pause();
    expect(lastLotsArgs()).toMatchObject({ search: "jx45" });
    fireEvent.click(screen.getByRole("button", { name: /Sort: Lot number/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Price low–high" }));
    expect(lastLotsArgs()).toMatchObject({ sort: "price_asc" });
    // The count line follows the filters.
    expect(screen.getByText("85 lots")).toBeVisible();
    typeSearch("");
    expect(lastLotsArgs().search).toBeUndefined();
  });

  it("starts from the ?q= search the header sent", () => {
    renderPage("/auctions/a1?q=case");
    expect(lastLotsArgs()).toMatchObject({ search: "case" });
  });

  it("uses the sale's own premium (a fraction) over the platform setting", () => {
    setup({
      getPublishedAuction: { ...liveAuction, defaultBuyerPremiumPct: 0.1 },
    });
    renderPage();
    expect(
      screen.getAllByText(/^10% premium \+ 15% VAT on the premium/).length
    ).toBeGreaterThan(0);
    // 12% platform premium would read 12%.
    expect(
      screen.queryByText(/^12% premium \+ 15% VAT on the premium/)
    ).toBeNull();
  });

  it("keeps the cost box example when a filter changes the first lot", () => {
    setup({ getMostEngagedLots: [] });
    const view = renderPage();
    expect(screen.getAllByText("e.g. New Holland T6070")).toHaveLength(2);
    h.results.getEventLots = {
      matched: 1,
      lots: [lot({ make: "Ford", model: "5000", currentPrice: 42_000 })],
    };
    view.rerender(pageTree());
    expect(screen.getAllByText("e.g. New Holland T6070")).toHaveLength(2);
  });

  it("uses the platform premium when the sale has none", () => {
    renderPage();
    expect(
      screen.getAllByText(/^12% premium \+ 15% VAT on the premium/).length
    ).toBeGreaterThan(0);
  });

  it("keeps the previous lots on screen while the next page loads", () => {
    const view = renderPage();
    expect(screen.getByText("Lot 3")).toBeVisible();
    // The next result is not loaded yet.
    h.results.getEventLots = undefined;
    view.rerender(pageTree());
    expect(screen.getByText("Lot 3")).toBeVisible();
    expect(screen.queryByText("Loading lots")).toBeNull();
  });

  it("holds the page height while the first lots load", () => {
    setup({ getEventLots: undefined });
    renderPage();
    expect(screen.getByText("Loading lots")).toHaveClass("min-h-dvh");
  });

  it("shows more lots 24 at a time", () => {
    setup({ getEventLots: { matched: 85, lots: [lot()] } });
    renderPage();
    expect(lastLotsArgs()).toMatchObject({ limit: 24 });
    fireEvent.click(
      screen.getByRole("button", { name: "Show 24 more · 1 of 85" })
    );
    expect(lastLotsArgs()).toMatchObject({ limit: 48 });
  });

  it("clears the filters from the empty state", () => {
    setup({ getEventLots: { matched: 0, lots: [] } });
    renderPage();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tractors 48" }));
    expect(lastLotsArgs()).toMatchObject({ categoryId: "c1" });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(lastLotsArgs().categoryId).toBeUndefined();
  });

  it("also clears a ?q= search sent from the header", () => {
    setup({ getEventLots: { matched: 0, lots: [] } });
    renderPage("/auctions/a1?q=zzz");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(lastLotsArgs().search).toBeUndefined();
    expect(
      screen.getByRole("searchbox", { name: "Search make or model" })
    ).toHaveValue("");
  });

  it("shows typed text at once and searches once typing pauses", () => {
    vi.useFakeTimers();
    renderPage();
    for (const value of ["t", "tr", "tra", "trac", "tract", "tracto"]) {
      typeSearch(value);
      pause(100);
    }
    typeSearch("tractor");
    expect(searchBox()).toHaveValue("tractor");
    pause(299);
    expect(sentSearches()).toEqual([undefined]);
    pause(1);
    expect(sentSearches()).toEqual([undefined, "tractor"]);
  });

  it("applies a ?q= search arriving while the page is open at once", () => {
    vi.useFakeTimers();
    render(
      pageTree("/auctions/a1", <Link to="/auctions/a1?q=case">header</Link>)
    );
    typeSearch("fo");
    fireEvent.click(screen.getByRole("link", { name: "header" }));
    expect(lastLotsArgs()).toMatchObject({ search: "case" });
    expect(searchBox()).toHaveValue("case");
    pause();
    expect(lastLotsArgs()).toMatchObject({ search: "case" });
  });

  it("keeps the empty state matching the list until the search is sent", () => {
    vi.useFakeTimers();
    setup({ getEventLots: { matched: 0, lots: [] } });
    renderPage();
    typeSearch("zzz");
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    pause();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(lastLotsArgs().search).toBeUndefined();
    expect(searchBox()).toHaveValue("");
  });

  it("drops category, make and price filters when the sale closes while open", () => {
    setup({
      getPublishedAuction: {
        ...liveAuction,
        endTime: NOW + 1000,
        effectiveEndTime: NOW + 1000,
      },
    });
    const { unmount } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Tractors 48" }));
    expect(lastLotsArgs()).toMatchObject({ categoryId: "c1" });
    unmount();
    setup({
      getPublishedAuction: {
        ...liveAuction,
        status: "closed",
        endTime: NOW - HOUR,
        effectiveEndTime: NOW - HOUR,
      },
    });
    renderPage();
    expect(lastLotsArgs().categoryId).toBeUndefined();
  });

  it("says when no lot matches", () => {
    setup({ getEventLots: { matched: 0, lots: [] } });
    renderPage();
    expect(screen.getByText("No lots match these filters.")).toBeVisible();
  });

  it("shows a lower-bound count when the sale was capped", () => {
    setup({ getEventFacets: facets({ total: 100, capped: true }) });
    renderPage();
    expect(screen.getByText("100+ lots")).toBeVisible();
  });

  it("asks guests to sign in to watch, and toggles for signed-in viewers", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Watch/i }));
    expect(toast.info).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByText("login page")).toBeInTheDocument()
    );

    h.authed = true;
    h.toggle.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Watch/i }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalled();
    });
    fireEvent.click(screen.getByRole("button", { name: /Watch|Watching/i }));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Removed from watchlist");
    });
    h.toggle.mockRejectedValueOnce(new Error("x"));
    fireEvent.click(screen.getByRole("button", { name: /Watch|Watching/i }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to update watchlist");
    });
  });

  it("requests hearts only for cards that can display them", () => {
    setup({
      getEventLots: {
        matched: 3,
        lots: [
          lot({ _id: "open" }),
          lot({ _id: "sold", status: "sold" }),
          lot({ _id: "closed", effectiveEndTime: NOW - 1 }),
        ],
      },
    });
    renderPage();
    expect(h.calls).toContainEqual({
      name: "displayedWatches",
      args: ["open"],
    });
  });

  it("shows My bids to signed-in viewers", () => {
    h.authed = true;
    renderPage();
    expect(screen.getAllByRole("link", { name: "My bids" })[0]).toHaveAttribute(
      "href",
      "/dashboard/bids"
    );
  });

  it("shows the sticky bar once the header scrolls away", () => {
    h.pastCta = true;
    renderPage();
    const bar = screen.getByRole("region", { name: "Register to bid" });
    expect(bar).toBeVisible();
    fireEvent.click(
      lastOf(screen.getAllByRole("button", { name: "Register to bid" }))
    );
    expect(screen.getByText("sign-up page")).toBeInTheDocument();
    expect(screen.getByTestId("login-search").textContent).toBe(
      "?callbackUrl=%2Fauctions%2Fa1"
    );
  });

  it("sends a guest from the header to sign up and back to this sale", () => {
    renderPage();
    const links = screen.getAllByRole("link", { name: "Register to bid" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute(
        "href",
        "/sign-up?callbackUrl=%2Fauctions%2Fa1"
      );
    }
  });

  it("works the cost box and Fees & rules through the admin VAT rate", () => {
    h.results.getVatRate = { vatRatePct: 17 };
    renderPage();
    expect(
      screen.getAllByText(/^12% premium \+ 17% VAT on the premium/).length
    ).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Fees & rules" })[0]);
    expect(
      screen.getByText("17% on the premium only. No VAT is added to the bid")
    ).toBeInTheDocument();
  });

  it("shows My bids in the sticky bar when signed in", () => {
    h.pastCta = true;
    h.authed = true;
    renderPage();
    fireEvent.click(lastOf(screen.getAllByRole("button", { name: "My bids" })));
    expect(screen.queryByText("login page")).toBeNull();
  });

  it("shares and reports the outcome", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Link copied");
    });
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("x")) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Couldn't share this link");
    });
    vi.unstubAllGlobals();
  });

  describe("upcoming sale", () => {
    const upcoming = {
      ...liveAuction,
      startTime: NOW + 3 * 24 * HOUR,
      endTime: NOW + 9 * 24 * HOUR,
      effectiveEndTime: NOW + 9 * 24 * HOUR,
    };

    it("shows the opening and hides Remind me while the feature is off", () => {
      setup({ getPublishedAuction: upcoming });
      renderPage();
      expect(screen.getByText("Opens in 3d 0h")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Remind me" })).toBeNull();
    });

    const remindOn = () => {
      setup({
        getPublishedAuction: upcoming,
        getPlatformSettings: { ...settings, pushRemindersEnabled: true },
      });
    };

    it("asks for permission on Remind me, then reports each outcome", async () => {
      remindOn();
      renderPage();
      const outcomes = [
        [
          "granted",
          "success",
          "Reminder set. We'll notify you when this sale opens.",
        ],
        [
          "denied",
          "error",
          "Notifications are blocked in your browser settings.",
        ],
        ["unsupported", "error", "This browser can't show notifications."],
        ["failed", "error", "Couldn't set the reminder. Try again."],
      ] as const;
      for (const [result, kind, message] of outcomes) {
        h.push.result = result;
        fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
        expect(screen.getByText("Allow notifications?")).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: "Allow" }));
        await waitFor(() => {
          expect(toast[kind]).toHaveBeenCalledWith(message);
        });
        expect(screen.queryByText("Allow notifications?")).toBeNull();
      }
    });

    it("skips the prompt when notifications are already allowed", async () => {
      h.push.step = "subscribe";
      remindOn();
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
      expect(screen.queryByText("Allow notifications?")).toBeNull();
      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith(
          "Reminder set. We'll notify you when this sale opens."
        );
      });
      expect(h.push.enable).toHaveBeenCalledTimes(1);
    });

    it("shows the Add to Home Screen guide first on iPhone Safari", () => {
      h.push.step = "home-screen";
      remindOn();
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
      expect(screen.getByText("Get reminders on iPhone")).toBeVisible();
      expect(screen.queryByText("Allow notifications?")).toBeNull();
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(screen.queryByText("Get reminders on iPhone")).toBeNull();
    });

    it("sends a guest to sign in, then back to the sale", async () => {
      h.push.step = "sign-in";
      remindOn();
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
      expect(toast.info).toHaveBeenCalledWith(
        "Please sign in to get reminders"
      );
      expect(await screen.findByText("login page")).toBeVisible();
    });

    it("says so when the browser can't show notifications", () => {
      h.push.step = "unsupported";
      remindOn();
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
      expect(toast.error).toHaveBeenCalledWith(
        "This browser can't show notifications."
      );
    });

    it("removes an existing reminder", async () => {
      h.push.reminded = true;
      h.push.step = "remove";
      remindOn();
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Reminder set" }));
      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith("Reminder removed.");
      });
      expect(h.push.disable).toHaveBeenCalled();
    });

    it("hides Remind me when the server has no push keys", () => {
      h.push.availability = "unavailable";
      remindOn();
      renderPage();
      expect(screen.queryByRole("button", { name: "Remind me" })).toBeNull();
    });

    it("disables Remind me while push is loading", () => {
      h.push.availability = "loading";
      remindOn();
      renderPage();
      expect(screen.getByRole("button", { name: "Remind me" })).toBeDisabled();
    });

    it("reports a failed removal", async () => {
      h.push.reminded = true;
      h.push.step = "remove";
      h.push.disable.mockRejectedValue(new Error("offline"));
      remindOn();
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Reminder set" }));
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Couldn't remove the reminder. Try again."
        );
      });
    });

    it("dismisses the permission prompt with Not now", () => {
      remindOn();
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      expect(screen.queryByText("Allow notifications?")).toBeNull();
    });

    it("shows the opening time in the sticky bar", () => {
      h.pastCta = true;
      setup({ getPublishedAuction: upcoming });
      renderPage();
      expect(screen.getAllByText("Opens in 3d 0h").length).toBeGreaterThan(0);
    });
  });

  describe("closed sale", () => {
    const closedSale = {
      ...liveAuction,
      status: "closed",
      endTime: NOW - HOUR,
      effectiveEndTime: NOW - HOUR,
    };
    const closedFacets = facets({
      total: 6,
      outcomes: {
        sold: 5,
        notSold: 1,
        underConsideration: 0,
        soldTotal: 982_000,
      },
    });

    it("shows the totals, outcome chips, sold cards and no sale furniture", () => {
      h.pastCta = true;
      setup({
        getPublishedAuction: closedSale,
        getEventFacets: closedFacets,
        getEventLots: {
          matched: 6,
          lots: [
            lot({ _id: "s", status: "sold", bids: 9, currentPrice: 52_000 }),
            lot({ _id: "n", status: "unsold", bids: 4, currentPrice: 24_000 }),
          ],
        },
      });
      renderPage();
      expect(screen.getByText("Closed")).toBeVisible();
      expect(
        screen.getByText(
          (t) => t.replace(SPACES, " ") === "5 of 6 lots sold · R 982 000"
        )
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Sold 5" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Not sold 1" })).toBeVisible();
      expect(screen.queryByRole("button", { name: /Price/ })).toBeNull();
      expect(screen.queryByRole("group", { name: "Makes" })).toBeNull();
      expect(screen.getByText("Sold for")).toBeVisible();
      expect(screen.getByText("Highest bid")).toBeVisible();
      expect(
        screen.getAllByRole("link", { name: /See current sales/ })
      ).toHaveLength(2);
      expect(
        screen.queryByRole("region", { name: "Register to bid" })
      ).toBeNull();
      expect(screen.queryByRole("link", { name: /free valuation/ })).toBeNull();
      expect(screen.queryByText("Before you bid")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Sold 5" }));
      expect(lastLotsArgs()).toMatchObject({ outcome: "sold" });
      fireEvent.click(screen.getByRole("button", { name: "Not sold 1" }));
      expect(lastLotsArgs()).toMatchObject({ outcome: "not_sold" });
    });

    it("lists under consideration only when a lot is in that state", () => {
      setup({
        getPublishedAuction: closedSale,
        getEventFacets: facets({
          total: 6,
          outcomes: {
            sold: 4,
            notSold: 0,
            underConsideration: 1,
            soldTotal: 841_000,
          },
        }),
        getEventLots: { matched: 6, lots: [] },
      });
      renderPage();
      fireEvent.click(
        screen.getByRole("button", { name: "Under consideration 1" })
      );
      expect(lastLotsArgs()).toMatchObject({ outcome: "under_consideration" });
      expect(screen.getByText(/1 under consideration/)).toBeVisible();
    });
  });

  describe("a browser that was signed in, while sign-in loads", () => {
    beforeEach(() => {
      document.cookie = "__client_uat=1700000000; path=/";
      h.authLoading = true;
      h.pastCta = true;
    });

    afterEach(() => {
      document.cookie = "__client_uat=; path=/; max-age=0";
      // Later suites in this file do not reset these.
      h.authLoading = false;
      h.authed = false;
      h.pastCta = false;
    });

    const guestControls = () => [
      ...screen.queryAllByRole("link", { name: "Register to bid" }),
      ...screen.queryAllByRole("button", { name: "Register to bid" }),
    ];

    it("holds the header button, deposit lines and sticky bar", () => {
      const { container } = renderPage();
      expect(guestControls()).toHaveLength(0);
      expect(document.querySelector('[data-slot^="deposit-lines"]')).toBeNull();
      expect(
        container.querySelector('[data-slot="sticky-action-bar"]')
      ).toBeNull();
      // The header keeps the button's place.
      expect(
        container.querySelector('[data-slot="event-header"] .invisible')
      ).not.toBeNull();
    });

    it("disables Remind me, so a tap cannot send them to sign in", () => {
      setup({
        getPublishedAuction: { ...liveAuction, startTime: NOW + HOUR },
        getPlatformSettings: { ...settings, pushRemindersEnabled: true },
      });
      renderPage();
      expect(screen.getByRole("button", { name: "Remind me" })).toBeDisabled();
    });

    it("never redirects from Remind me while sign-in still loads after the wait", () => {
      setup({
        getPublishedAuction: { ...liveAuction, startTime: NOW + HOUR },
        getPlatformSettings: { ...settings, pushRemindersEnabled: true },
      });
      h.push.step = "sign-in";
      vi.useFakeTimers();
      try {
        renderPage();
        act(() => {
          vi.advanceTimersByTime(10_000);
        });
        fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
        expect(screen.queryByText("login page")).toBeNull();
        expect(toast.info).toHaveBeenCalledWith(
          "Still checking your sign-in. Try again in a moment."
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("shows My bids once sign-in resolves", () => {
      const view = renderPage();
      h.authLoading = false;
      h.authed = true;
      view.rerender(pageTree());
      expect(screen.getByRole("link", { name: "My bids" })).toBeInTheDocument();
      expect(guestControls()).toHaveLength(0);
    });

    it("shows the guest prompts if sign-in resolves signed out", () => {
      const view = renderPage();
      h.authLoading = false;
      view.rerender(pageTree());
      expect(guestControls().length).toBeGreaterThan(1);
    });

    it("shows the guest prompts after a wait when Clerk never loads", () => {
      vi.useFakeTimers();
      try {
        renderPage();
        act(() => {
          vi.advanceTimersByTime(10_000);
        });
        expect(guestControls().length).toBeGreaterThan(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not make a guest wait", () => {
      document.cookie = "__client_uat=0; path=/";
      renderPage();
      expect(guestControls().length).toBeGreaterThan(1);
    });
  });
});

describe("watched-lot alerts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.calls = [];
    h.authed = false;
    h.pastCta = false;
    setup();
    wa.message = "Watching. Find this lot in your watchlist.";
    wa.open = false;
  });

  it("promises alerts in the toast only when the hook says they will arrive", async () => {
    wa.message =
      "Watching. We'll notify you 1 hour before close and if you're outbid.";
    h.authed = true;
    h.toggle.mockResolvedValueOnce(true);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Watch/i }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(wa.message);
    });
  });

  it("shows the alerts permission prompt and allows from it", () => {
    wa.open = true;
    renderPage();
    expect(
      screen.getByText("Get an alert 1 hour before close and if you're outbid?")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Allow alerts" }));
    expect(wa.onAllow).toHaveBeenCalled();
  });
});

/** A rand amount anywhere in a text. */
const RAND = /R[\s\u00a0\u202f]?\d/;
/** A worked total, with its figure. The empty space has the words only. */
const PAY = /→ pay R\s*\d/;

describe.each([
  ["platform settings", { getPlatformSettings: undefined }],
  ["the VAT rate", { getVatRate: undefined }],
])("sale page before %s arrive", (_name, missing) => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.calls = [];
    h.authed = false;
    h.pastCta = true;
    wa.open = false;
    setup(missing);
  });

  it("shows the sale title and its lots", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: "Year End Auction" })
    ).toBeVisible();
    expect(screen.getByText("Lot 3")).toBeVisible();
    expect(screen.queryByText(/Loading sale/)).toBeNull();
  });

  it("shows no fee or deposit figure, and no way to bid", () => {
    const { container } = renderPage();
    const header = container.querySelector('[data-slot="event-header"]');
    expect(header?.textContent).not.toMatch(RAND);
    expect(header?.textContent).not.toMatch(/\d+% (premium|VAT)/);
    expect(screen.queryByText(PAY)).toBeNull();
    expect(screen.queryByRole("link", { name: /Register to bid/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Register to bid|My bids/ })
    ).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    for (const button of screen.getAllByRole("button", {
      name: "Fees & rules",
    })) {
      expect(button).toBeDisabled();
    }
  });

  it("offers a signed-in buyer no bid action either", () => {
    h.authed = true;
    renderPage();
    expect(screen.queryByRole("link", { name: "My bids" })).toBeNull();
    expect(screen.queryByRole("button", { name: "My bids" })).toBeNull();
  });

  it("holds the cost box's place without any figure in it", () => {
    const { container } = renderPage();
    const spaces = container.querySelectorAll('[data-slot="cost-box-space"]');
    expect(spaces).toHaveLength(2);
    for (const space of spaces) {
      expect(space).toHaveAttribute("aria-hidden", "true");
      expect(space).toHaveClass("invisible");
      expect(space.textContent).not.toMatch(/\d/);
    }
  });

  it("shows the figures once they arrive", () => {
    const view = renderPage();
    setup();
    view.rerender(pageTree());
    expect(screen.getAllByText(PAY)).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Register to bid" })).toBeVisible();
    expect(
      view.container.querySelector('[data-slot="cost-box-space"]')
    ).toBeNull();
  });
});

describe("sale page while its lots load", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.calls = [];
    h.authed = false;
    h.pastCta = false;
    wa.open = false;
  });

  it("holds the cost box's place until the example lot is known", () => {
    setup({ getMostEngagedLots: undefined, getEventLots: undefined });
    const { container } = renderPage();
    expect(
      container.querySelectorAll('[data-slot="cost-box-space"]')
    ).toHaveLength(2);
    expect(screen.queryByText(PAY)).toBeNull();
  });

  it("shows the filters with the lots, not before them", () => {
    setup({ getEventLots: undefined });
    renderPage();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByText("Loading lots")).toBeVisible();
  });
});
