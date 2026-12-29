import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { expectNoA11yViolations } from "@/test/axe";
import { holdClosingSheets } from "@/test/holdClosingSheets";
import { formatSastDate } from "@/lib/dates";

import AuctionDetail from "./AuctionDetail";

const HOUR = 3_600_000;
const NOW = Date.now();
const clean = (s: string | null) => (s ?? "").replace(/[\u202f\u00a0]/g, " ");

interface Mock {
  results: Record<string, unknown>;
  authed: boolean;
  authLoading: boolean;
  pastCta: boolean;
  /** The VAT rate; undefined while it loads. */
  vat: number | undefined;
  mutations: Record<string, ReturnType<typeof vi.fn>>;
  calls: { name: string; args: unknown }[];
}

const h = vi.hoisted(() => {
  const state: Mock = {
    results: {},
    authed: false,
    authLoading: false,
    pastCta: false,
    vat: 15,
    mutations: {},
    calls: [],
  };
  return state;
});

/** A fake `api` whose every leaf stringifies to its last path segment. */
vi.mock("convex/_generated/api", () => {
  const make = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      get: (_t, key) =>
        key === Symbol.toPrimitive
          ? () => path[path.length - 1]
          : make([...path, String(key)]),
    });
  return { api: make([]) };
});
vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const name = String(ref);
    h.calls.push({ name, args });
    const result = h.results[name];
    // A function answers by its arguments.
    return typeof result === "function"
      ? (result as (args: unknown) => unknown)(args)
      : result;
  },
  useMutation: (ref: unknown) => {
    const name = String(ref);
    h.mutations[name] ??= vi.fn().mockResolvedValue(undefined);
    return h.mutations[name];
  },
  useConvexAuth: () => ({
    isAuthenticated: h.authed,
    isLoading: h.authLoading,
  }),
}));
vi.mock("@/hooks/useDisplayedWatches", () => ({
  useDisplayedWatches: (ids: string[], authenticated: boolean) => {
    h.calls.push({ name: "relatedWatch", args: { ids, authenticated } });
    return {
      watchedIds: new Set(
        (h.results.getWatchedLotIdsForLots as string[] | undefined) ?? []
      ),
      loadingIds: new Set(),
    };
  },
}));
vi.mock("@/contexts/watchIdentityContext", () => ({
  useWatchIdentity: () => "user1",
}));
vi.mock("@/hooks/useNow", () => ({ useNow: () => NOW }));
vi.mock("@/hooks/useScrolledPast", () => ({
  useScrolledPast: () => [() => undefined, h.pastCta],
}));
vi.mock("@/hooks/useBranding", () => ({
  useBranding: () => ({
    businessInfo: { telephone: "083 7 000 000", whatsapp: "+27 83 700 0000" },
  }),
}));
vi.mock("@/hooks/useVatRate", () => ({ useVatRate: () => h.vat }));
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
  afterBid: vi.fn(),
  installHint: false,
}));
vi.mock("@/hooks/useWatchAlerts", () => ({
  useWatchAlerts: () => ({
    afterWatch: () => Promise.resolve(wa.message),
    afterBid: wa.afterBid,
    installHint: wa.installHint,
    promptProps: {
      open: wa.open,
      onOpenChange: vi.fn(),
      onAllow: wa.onAllow,
      description: "Get an alert 1 hour before close and if you're outbid?",
      allowLabel: "Allow alerts",
    },
  }),
}));
vi.mock("@/lib/viewSession", () => ({
  getViewSessionId: () => "session12345",
}));
vi.mock("@/components/auction/FeeBreakdown", () => ({
  FeeBreakdown: (props: { isWinner: boolean; hammerPrice?: number }) => (
    <p>
      fee breakdown {props.isWinner ? "winner" : "seller"} {props.hammerPrice}
    </p>
  ),
}));

const settings = {
  buyerPremiumPct: 12,
  deposit: { enabled: true, amount: 5000, refundDays: 3 },
  sellerCosts: { commissionPct: 8, payoutDays: 7 },
  financeContact: {
    name: "Lee-Anne Vermeulen",
    company: null,
    phone: "083 277 0178",
  },
  pushRemindersEnabled: false,
  minPhotosPerLot: 8,
};

const lot = (over: Record<string, unknown> = {}) => ({
  _id: "l1",
  title: "2016 New Holland T6070",
  make: "New Holland",
  model: "T6070",
  year: 2016,
  operatingHours: 4850,
  location: "Malmesbury, ZA",
  province: "western_cape",
  lotNumber: 3,
  auctionId: "a1",
  status: "assigned",
  auctionStatus: "published",
  auctionStartTime: NOW - HOUR,
  auctionEndTime: NOW + 51 * HOUR,
  startingPrice: 400_000,
  currentPrice: 400_000,
  minIncrement: 3500,
  bidCount: 0,
  watcherCount: 8,
  reserveState: "applies",
  buyerPremiumFraction: 0.12,
  sellerLabel: "Private seller",
  isSeller: false,
  isWinner: false,
  powerKw: 104,
  drive: "4wd",
  transmission: "Semi-powershift",
  frontTyrePct: 70,
  rearTyrePct: 65,
  serialNumber: "ZBJC12345",
  conditionChecklist: {
    engine: true,
    hydraulics: true,
    tires: true,
    serviceHistory: true,
    notes: "starts, runs and drives.",
  },
  photos: [
    { url: "front.jpg", angle: "front" },
    { url: "meter.jpg", angle: "hour_meter" },
  ],
  coldStartVideoUrl: "cold.mp4",
  ...over,
});

const moreLot = (id: string, n: number) => ({
  _id: id,
  make: "John Deere",
  model: `83${String(n)}`,
  year: 2013,
  operatingHours: 9500,
  location: "Wolmaransstad",
  lotNumber: n,
  startingPrice: 600_000,
  currentPrice: 600_000,
  reserveState: "applies",
  watchers: 11,
  bids: 0,
  effectiveEndTime: NOW + 51 * HOUR,
  status: "assigned",
});

function setup(
  lotOver: Record<string, unknown> = {},
  extra: Record<string, unknown> = {}
) {
  h.results = {
    getLotById: lot(lotOver),
    getPlatformSettings: settings,
    getLotSaleSummary: {
      _id: "a1",
      title: "Year End Auction",
      total: 85,
      capped: false,
    },
    getLotNeighbours: {
      prev: { _id: "l2", lotNumber: 2 },
      next: { _id: "l4", lotNumber: 4 },
    },
    getMoreInSale: [
      moreLot("l1", 3),
      moreLot("l2", 2),
      moreLot("l4", 4),
      moreLot("l5", 5),
      moreLot("l6", 6),
    ],
    getLotBidHistory: { bids: [], total: 0 },
    getMyLotBidState: { state: "none", myHighest: null },
    getMyBidEligibility: { kind: "ok" },
    isWatched: false,
    getWatchedLotIdsForLots: [],
    ...extra,
  };
}

/**
 * Shows the page's current query string, so a test can read the URL.
 *
 * @returns The query string in a hidden output element
 */
function SearchProbe() {
  const { search } = useLocation();
  return <output data-testid="search-probe">{search}</output>;
}

/**
 * The page tree at a path, so a test can render it again after the data changes.
 *
 * @param path - The starting URL
 * @returns The element tree
 */
function pageTree(path = "/auction/l1") {
  return (
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/auction/:id"
            element={
              <>
                <AuctionDetail />
                <SearchProbe />
              </>
            }
          />
          <Route path="/login" element={<p>login page</p>} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>
  );
}

function renderPage(path = "/auction/l1") {
  return render(pageTree(path));
}

describe("AuctionDetail (lot page)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.mutations = {};
    h.calls = [];
    h.authed = false;
    h.authLoading = false;
    h.pastCta = false;
    h.vat = 15;
    setup();
  });

  it("has no accessibility violations: lot page and bid sheet", async () => {
    h.authed = true;
    renderPage();
    await expectNoA11yViolations({ page: true });
    fireEvent.click(
      screen.getByRole("button", { name: /^Bid R\s403|^Bid R\s400/ })
    );
    await screen.findByRole("dialog", { name: "Confirm your bid" });
    await expectNoA11yViolations({ page: true });
  });

  it("has no accessibility violations: lot page fees and transport sheets", async () => {
    const view = renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /Fees & rules/ })[0]);
    await expectNoA11yViolations({ page: true });
    view.unmount();
    renderPage();
    fireEvent.click(
      screen.getAllByRole("button", { name: /Request a transport quote/ })[0]
    );
    await expectNoA11yViolations({ page: true });
  });

  it("shows loading, then not found for a missing lot", () => {
    h.results = { getLotById: undefined };
    const { unmount } = renderPage();
    // A screen high at every width, so the footer is not seen and then moved.
    expect(screen.getByText(/Loading lot/i)).toHaveClass("min-h-dvh");
    unmount();
    h.results = { getLotById: null, getPlatformSettings: settings };
    renderPage();
    expect(screen.getByText("Lot not found")).toBeInTheDocument();
  });

  // jsdom does no layout, so this pins the classes a browser measurement
  // showed are needed: without a column template the grid's column grows to
  // the thumbnail strip and the page scrolls sideways on phones.
  it("lets the phone grid column shrink and adds no second side gutter", () => {
    const { container } = renderPage();
    const column = "grid-cols-[minmax(0,1fr)]";
    expect(
      [...container.querySelectorAll(".grid")].some((element) =>
        element.classList.contains(column)
      )
    ).toBe(true);
    const page = container.querySelector(".max-w-page");
    expect(page).toHaveClass("md:px-4");
    expect(page).not.toHaveClass("px-4");
  });

  it("guest: title block, key facts, panel, sections and 'More in this sale'", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: "New Holland T6070" })
    ).toBeInTheDocument();
    expect(screen.getByText("Lot 3")).toBeInTheDocument();
    expect(screen.getAllByText("Reserve applies").length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "2016 · 4 850 hrs · 4WD · 104 kW · Malmesbury, Western Cape".replace(
          / /g,
          " "
        )
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Year End Auction · 85 lots/ })
    ).toHaveAttribute("href", "/auctions/a1");
    expect(
      screen.getByRole("link", { name: /Previous lot, lot 2/ })
    ).toHaveAttribute("href", "/auction/l2");
    expect(
      screen.getByRole("link", { name: /Next lot, lot 4/ })
    ).toHaveAttribute("href", "/auction/l4");
    const panel = screen.getByRole("region", { name: "Bidding" });
    expect(clean(panel.textContent)).toContain("Bid R 400 000 → pay R 455 200");
    expect(
      within(panel).getByRole("link", { name: "Register to bid" })
    ).toHaveAttribute("href", "/sign-up?callbackUrl=%2Fauction%2Fl1");
    expect(clean(panel.textContent)).toContain("R 5 000 deposit");
    expect(screen.getByText("No bids yet.")).toBeInTheDocument();
    expect(screen.getByText("Seller ID checked (FICA)")).toBeInTheDocument();
    expect(screen.getByText("If you win")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Specs" })).toBeInTheDocument();
    expect(
      screen.getAllByText(/Request a transport quote/).length
    ).toBeGreaterThan(0);
    const more = screen.getByRole("region", { name: "More in this sale" });
    expect(within(more).getAllByRole("article")).toHaveLength(4);
    expect(within(more).queryByText("Lot 3")).toBeNull();
    expect(screen.queryByText(/More New Holland/)).toBeNull();
    expect(screen.queryByText(/Message Seller/i)).toBeNull();
  });

  it("records one view per page view with an anonymous session id", () => {
    renderPage();
    expect(h.mutations.recordLotView).toHaveBeenCalledOnce();
    expect(h.mutations.recordLotView).toHaveBeenCalledWith({
      lotId: "l1",
      sessionId: "session12345",
    });
  });

  it("does not break the page when recording the view fails", () => {
    h.mutations.recordLotView = vi.fn().mockRejectedValue(new Error("x"));
    renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
  });

  it("a dealer's lot shows the Dealer label and the same total (no VAT on the bid)", () => {
    setup({ sellerLabel: "Dealer" });
    renderPage();
    expect(
      clean(screen.getByRole("region", { name: "Bidding" }).textContent)
    ).toContain("Bid R 400 000 → pay R 455 200");
    expect(screen.getByText("Seller: Dealer")).toBeInTheDocument();
    expect(screen.queryByText(/No VAT on the bid/)).toBeNull();
    expect(screen.queryByText(/VAT registered/)).toBeNull();
  });

  it("links the seller row to the seller's page", () => {
    setup({
      sellerSlug: "we-buy-tractors",
      sellerPublicName: "Highveld Implements",
    });
    renderPage();
    expect(
      screen.getByRole("link", {
        name: "Sold by Highveld Implements, view seller's page",
      })
    ).toHaveAttribute("href", "/sellers/we-buy-tractors");
    expect(screen.getByText("Private seller")).toBeInTheDocument();
  });

  it("opens Fees & rules from the cost box", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Fees & rules" }));
    expect(screen.getByRole("dialog", { name: /Fees/ })).toBeInTheDocument();
  });

  it("opens the transport quote sheet for this lot", () => {
    renderPage();
    fireEvent.click(
      screen.getAllByRole("button", { name: /Request a transport quote/ })[0]
    );
    const sheet = screen.getByRole("dialog", {
      name: "Request a transport quote",
    });
    expect(sheet).toBeVisible();
    expect(screen.queryByLabelText("Collect from")).toBeNull();
    expect(within(sheet).getByText(/^Collect from /)).toBeInTheDocument();
  });

  it("labels the transport sheet with the lot title and number, with no replacement character", () => {
    renderPage();
    fireEvent.click(
      screen.getAllByRole("button", { name: /Request a transport quote/ })[0]
    );
    const sheet = screen.getByRole("dialog", {
      name: "Request a transport quote",
    });
    const label = clean(sheet.textContent);
    expect(label).toContain("New Holland T6070 · Lot 3");
    expect(sheet.textContent).not.toContain("�");
  });

  it("shares a sentence with the closing time, then the link", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", {
      value: share,
      configurable: true,
    });
    try {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Share" }));
      await waitFor(() => {
        expect(share).toHaveBeenCalledTimes(1);
      });
      const payload = share.mock.calls[0]?.[0] as { text: string; url: string };
      expect(payload.text).toMatch(/^New Holland T6070 on AgriBid, closes /);
      expect(payload.text.endsWith(formatSastDate(NOW + 51 * HOUR))).toBe(true);
      expect(payload.text).not.toMatch(/ · /);
    } finally {
      Reflect.deleteProperty(navigator, "share");
    }
  });

  it("drops the closing time from the share sentence once the lot has ended", async () => {
    setup({ auctionEndTime: NOW - HOUR });
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", {
      value: share,
      configurable: true,
    });
    try {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Share" }));
      await waitFor(() => {
        expect(share).toHaveBeenCalledTimes(1);
      });
      const payload = share.mock.calls[0]?.[0] as { text: string };
      expect(payload.text).toMatch(/ on AgriBid$/);
      expect(payload.text).not.toContain("closes");
    } finally {
      Reflect.deleteProperty(navigator, "share");
    }
  });

  it("registered: every bid goes through the confirm sheet, then the server", async () => {
    h.authed = true;
    renderPage();
    const field = screen.getByLabelText("Your bid");
    expect(clean((field as HTMLInputElement).value)).toBe("R 400 000");
    fireEvent.click(screen.getByRole("button", { name: /R\s403\s?500/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Bid R\s403/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "Confirm your bid",
    });
    const body = clean(sheet.textContent);
    expect(body).toContain("New Holland T6070 · Lot 3");
    expect(body).toContain("R 403 500");
    expect(body).toContain("Buyer's premium 12%");
    expect(body).toContain("R 48 420");
    expect(body).toContain("VAT 15% on the premium");
    expect(body).toContain("R 7 263");
    expect(body).toContain("R 459 183");
    expect(h.mutations.placeBid).not.toHaveBeenCalled();
    fireEvent.click(
      within(sheet).getByRole("button", { name: /Confirm bid R\s403/ })
    );
    await waitFor(() => {
      expect(h.mutations.placeBid).toHaveBeenCalledWith({
        lotId: "l1",
        amount: 403_500,
      });
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Confirm your bid" })
      ).toBeNull();
    });
  });

  it("keeps the accepted amount, disabled, while the confirm sheet closes", async () => {
    h.authed = true;
    const held = holdClosingSheets();
    const view = renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Bid R\s400/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "Confirm your bid",
    });
    fireEvent.click(within(sheet).getByRole("button", { name: /Confirm bid/ }));
    await waitFor(() => {
      expect(sheet).toHaveAttribute("data-state", "closed");
    });
    setup({ currentPrice: 400_000, bidCount: 1 });
    view.rerender(pageTree());
    const confirm = within(sheet).getByText(/^Confirm bid/);
    expect(clean(confirm.textContent)).toBe("Confirm bid R 400 000");
    expect(confirm).toBeDisabled();
    expect(clean(sheet.textContent)).not.toContain("R 403 500");
    held.mockRestore();
  });

  it("offers alerts only after an accepted bid", async () => {
    h.authed = true;
    wa.afterBid.mockClear();
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Bid R\s400/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "Confirm your bid",
    });
    expect(wa.afterBid).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole("button", { name: /Confirm bid/ }));
    await waitFor(() => {
      expect(wa.afterBid).toHaveBeenCalledTimes(1);
    });
  });

  it("offers no alerts when the bid fails", async () => {
    h.authed = true;
    wa.afterBid.mockClear();
    h.mutations.placeBid = vi.fn().mockRejectedValue(new Error("boom"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Bid R\s400/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "Confirm your bid",
    });
    fireEvent.click(within(sheet).getByRole("button", { name: /Confirm bid/ }));
    expect(await within(sheet).findByText("boom")).toBeInTheDocument();
    expect(wa.afterBid).not.toHaveBeenCalled();
  });

  it("shows the quiet iPhone line under the leading banner", () => {
    h.authed = true;
    wa.installHint = true;
    setup(
      { bidCount: 1 },
      { getMyLotBidState: { state: "leading", myHighest: 400_000 } }
    );
    renderPage();
    expect(
      screen.getByText(
        "For outbid alerts on iPhone, add AgriBid to your Home Screen."
      )
    ).toBeInTheDocument();
    wa.installHint = false;
  });

  it("a Bid again link opens the confirm sheet at the minimum and places no bid", async () => {
    h.authed = true;
    renderPage("/auction/l1?bid=next");
    const sheet = await screen.findByRole("dialog", {
      name: "Confirm your bid",
    });
    expect(clean(sheet.textContent)).toContain("R 400 000");
    expect(h.mutations.placeBid).not.toHaveBeenCalled();
  });

  it("a Bid again link does not open the sheet for a signed-out visitor", () => {
    h.authed = false;
    renderPage("/auction/l1?bid=next");
    expect(
      screen.queryByRole("dialog", { name: "Confirm your bid" })
    ).toBeNull();
    expect(h.mutations.placeBid).not.toHaveBeenCalled();
    expect(screen.getByTestId("search-probe").textContent).toBe("?bid=next");
  });

  it("a Bid again link drops its marker from the URL once the sheet opens", async () => {
    h.authed = true;
    renderPage("/auction/l1?bid=next");
    await screen.findByRole("dialog", { name: "Confirm your bid" });
    expect(screen.getByTestId("search-probe").textContent).toBe("");
  });

  it("a Bid again link is spent once the page knows the viewer leads, so a later outbid opens nothing", () => {
    h.authed = true;
    setup(
      { bidCount: 2, currentPrice: 410_500 },
      { getMyLotBidState: { state: "leading", myHighest: 410_500 } }
    );
    const { rerender } = renderPage("/auction/l1?bid=next");
    expect(
      screen.queryByRole("dialog", { name: "Confirm your bid" })
    ).toBeNull();
    expect(screen.getByTestId("search-probe").textContent).toBe("");

    // Another bidder goes higher while the page stays open.
    setup(
      { bidCount: 3, currentPrice: 414_000 },
      { getMyLotBidState: { state: "outbid", myHighest: 410_500 } }
    );
    rerender(pageTree());
    expect(screen.getByText("You've been outbid")).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Confirm your bid" })
    ).toBeNull();
  });

  it("a Bid again link on an ended lot opens nothing", () => {
    h.authed = true;
    setup({ auctionEndTime: NOW - HOUR, extendedEndTime: undefined });
    renderPage("/auction/l1?bid=next");
    expect(
      screen.queryByRole("dialog", { name: "Confirm your bid" })
    ).toBeNull();
    expect(h.mutations.placeBid).not.toHaveBeenCalled();
  });

  it("a Bid again link on a sold lot opens nothing", () => {
    h.authed = true;
    setup({ status: "sold", isWinner: false, bidCount: 3 });
    renderPage("/auction/l1?bid=next");
    expect(
      screen.queryByRole("dialog", { name: "Confirm your bid" })
    ).toBeNull();
  });

  it("a Bid again link on the seller's own lot opens nothing", () => {
    h.authed = true;
    setup({ isSeller: true });
    renderPage("/auction/l1?bid=next");
    expect(
      screen.queryByRole("dialog", { name: "Confirm your bid" })
    ).toBeNull();
  });

  it("a Bid again link for a buyer already leading opens nothing", () => {
    h.authed = true;
    setup(
      { bidCount: 2, currentPrice: 410_500 },
      { getMyLotBidState: { state: "leading", myHighest: 410_500 } }
    );
    renderPage("/auction/l1?bid=next");
    expect(
      screen.queryByRole("dialog", { name: "Confirm your bid" })
    ).toBeNull();
  });

  it("a Bid again link for a buyer who is not yet eligible opens nothing", () => {
    h.authed = true;
    setup({}, { getMyBidEligibility: { kind: "deposit_due", amount: 5000 } });
    renderPage("/auction/l1?bid=next");
    expect(
      screen.queryByRole("dialog", { name: "Confirm your bid" })
    ).toBeNull();
    expect(h.mutations.placeBid).not.toHaveBeenCalled();
  });

  it("the confirm sheet works R 400 000 through to R 455 200", async () => {
    h.authed = true;
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Bid R\s400/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "Confirm your bid",
    });
    const body = clean(sheet.textContent);
    expect(body).toContain("VAT 15% on the premium");
    expect(body).toContain("R 455 200");
  });

  it("someone bid before you: the sheet says so and re-prices at the new minimum", async () => {
    h.authed = true;
    h.mutations.placeBid = vi.fn().mockRejectedValue(
      Object.assign(new Error("x"), {}) // replaced below
    );
    const { ConvexError } = await import("convex/values");
    h.mutations.placeBid.mockRejectedValue(
      new ConvexError("Bid amount must be at least R403500")
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Bid R\s400/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "Confirm your bid",
    });
    fireEvent.click(within(sheet).getByRole("button", { name: /Confirm bid/ }));
    expect(
      await within(sheet).findByText(/Someone bid before you/)
    ).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: /^Bid R\s403/ }));
    expect(clean(sheet.textContent)).toContain("R 459 183");
    expect(within(sheet).queryByText(/Someone bid before you/)).toBeNull();
  });

  it("the seller sees no bid form or sticky bid action on their own lot", () => {
    h.authed = true;
    setup({ isSeller: true });
    renderPage();
    expect(screen.queryByLabelText("Your bid")).toBeNull();
    expect(screen.getByText(/This is your lot/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Bid R/ })).toBeNull();
  });

  it("asks the server for bid eligibility only when signed in", () => {
    renderPage();
    expect(h.calls.map((c) => c.name)).not.toContain("getMyBidEligibility");
    h.authed = true;
    renderPage();
    expect(h.calls.map((c) => c.name)).toContain("getMyBidEligibility");
  });

  it("an incomplete registration continues it, with the lot as the way back", () => {
    h.authed = true;
    h.pastCta = true;
    setup(
      {},
      {
        getMyBidEligibility: { kind: "incomplete", step: 2, totalSteps: 4 },
      }
    );
    renderPage();
    const [panel, bar] = screen.getAllByRole("region", { name: "Bidding" });
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      "Finish registration to bid. Step 2 of 4."
    );
    expect(
      within(panel).getByRole("link", { name: "Continue registration" })
    ).toHaveAttribute("href", "/register?callbackUrl=%2Fauction%2Fl1");
    expect(screen.queryByLabelText("Your bid")).toBeNull();
    expect(bar).toHaveTextContent("Step 2 of 4");
    expect(within(bar).getByRole("link", { name: "Continue" })).toHaveAttribute(
      "href",
      "/register?callbackUrl=%2Fauction%2Fl1"
    );
  });

  it("documents under review show no bid action anywhere", () => {
    h.authed = true;
    h.pastCta = true;
    setup(
      {},
      {
        getMyBidEligibility: { kind: "under_review", depositReceived: false },
      }
    );
    renderPage();
    expect(screen.getByText(/Documents under review/)).toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: /See my registration|Details/ })
    ).toHaveLength(2);
    expect(screen.queryByLabelText("Your bid")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Bid R/ })).toBeNull();
  });

  it("a deposit due sends the buyer to the status page", () => {
    h.authed = true;
    setup({}, { getMyBidEligibility: { kind: "deposit_due", amount: 5000 } });
    renderPage();
    expect(screen.getByRole("link", { name: "Pay deposit" })).toHaveAttribute(
      "href",
      "/register/status?callbackUrl=%2Fauction%2Fl1"
    );
  });

  it("a signed-in account with no profile yet starts registration", () => {
    h.authed = true;
    setup({}, { getMyBidEligibility: null });
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Finish registration to bid. Step 1 of 4."
    );
    expect(
      screen.getByRole("link", { name: "Continue registration" })
    ).toHaveAttribute("href", "/register?callbackUrl=%2Fauction%2Fl1");
  });

  it("shows a skeleton, not the bid controls, while eligibility loads", () => {
    h.authed = true;
    h.pastCta = true;
    setup({}, { getMyBidEligibility: undefined });
    renderPage();
    expect(screen.queryByLabelText("Your bid")).toBeNull();
    expect(screen.queryByRole("link", { name: "Continue" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Bid R/ })).toBeNull();
  });

  it("leading: banner, Raise my bid, history with 'You'", () => {
    h.authed = true;
    setup(
      { bidCount: 4, currentPrice: 410_500, reserveState: "not_met" },
      {
        getMyLotBidState: { state: "leading", myHighest: 410_500 },
        getLotBidHistory: {
          bids: [
            {
              _id: "b1",
              amount: 410_500,
              timestamp: NOW - 120_000,
              label: "You",
              isMine: true,
            },
            {
              _id: "b2",
              amount: 407_000,
              timestamp: NOW - 840_000,
              label: "Bidder 7••41",
              isMine: false,
            },
          ],
          total: 4,
        },
      }
    );
    renderPage();
    expect(screen.getByText("You're leading")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Raise my bid" })
    ).toBeInTheDocument();
    expect(screen.getByText("Reserve not met")).toBeInTheDocument();
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(screen.getByText("Bidder 7••41")).toBeInTheDocument();
    expect(
      clean(screen.getByRole("region", { name: "Bidding" }).textContent)
    ).toContain("Bid R 414 000 → pay R 471 132");
  });

  describe("bid history", () => {
    const bidRows = Array.from({ length: 5 }, (_, i) => ({
      _id: `b${String(i)}`,
      amount: 420_000 - i * 3500,
      timestamp: NOW - (i + 1) * 60_000,
      label: `Bidder ${String(i + 1)}`,
      isMine: false,
    }));
    const short = { bids: bidRows.slice(0, 3), total: 5, hasMore: true };
    const full = { bids: bidRows, total: 5, hasMore: false };
    const historyCalls = () =>
      h.calls
        .filter((call) => call.name === "getLotBidHistory")
        .map((call) => call.args);
    const listed = () => screen.queryAllByText(/^Bidder \d$/).length;
    const showAll = () =>
      screen.getByRole("button", { name: "Show all 5 bids" });

    it("asks for the short list only, until 'Show all'", () => {
      let loaded = false;
      setup(
        { bidCount: 5 },
        {
          getLotBidHistory: (args: { preview?: boolean }) =>
            args.preview ? short : loaded ? full : undefined,
        }
      );
      const view = renderPage();
      expect(listed()).toBe(3);
      expect(historyCalls()).not.toContainEqual({ lotId: "l1" });
      expect(historyCalls()).toContainEqual({ lotId: "l1", preview: true });

      fireEvent.click(showAll());
      // The rows stay while the rest is on its way.
      expect(listed()).toBe(3);
      expect(showAll()).toHaveAttribute("aria-busy", "true");
      expect(historyCalls()).toContainEqual({ lotId: "l1" });

      loaded = true;
      view.rerender(pageTree());
      expect(listed()).toBe(5);

      h.calls = [];
      fireEvent.click(screen.getByRole("button", { name: "Show fewer bids" }));
      expect(listed()).toBe(3);
      expect(historyCalls()).not.toContainEqual({ lotId: "l1" });
      expect(showAll()).toHaveAttribute("aria-expanded", "false");
    });

    it("does not say there are no bids while the history loads", () => {
      setup({ bidCount: 5 }, { getLotBidHistory: () => undefined });
      renderPage();
      expect(screen.queryByText("No bids yet.")).toBeNull();
      expect(screen.getByText("Loading bids")).toBeInTheDocument();
    });

    it.each([
      ["an imported sold lot", { status: "sold", listedBidCount: 1 }, 1, false],
      ["a lot sold here", { status: "sold" }, 3, true],
      ["a lot unsold here", { status: "unsold" }, 3, true],
      ["a live lot", { status: "assigned" }, 3, true],
      [
        "an imported unsold lot",
        { status: "unsold", listedBidCount: 0 },
        0,
        false,
      ],
    ])(
      "holds the height of the history that will arrive for %s",
      (_name, lot, held, button) => {
        setup({ bidCount: 8, ...lot }, { getLotBidHistory: () => undefined });
        renderPage();
        const loading = screen.getByText("Loading bids").parentElement;
        expect(loading?.querySelectorAll("li")).toHaveLength(held);
        expect(
          loading?.querySelector("[data-slot=button-space]") !== null
        ).toBe(button);
        expect(screen.queryByText("No bids yet.")).toBeNull();
      }
    );

    it("has no button when the short list is the whole history", () => {
      setup(
        { bidCount: 3 },
        { getLotBidHistory: { ...short, total: 3, hasMore: false } }
      );
      renderPage();
      expect(listed()).toBe(3);
      expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
    });
  });

  it("outbid: warning banner", () => {
    h.authed = true;
    setup(
      { bidCount: 5 },
      { getMyLotBidState: { state: "outbid", myHighest: 400_000 } }
    );
    renderPage();
    expect(screen.getByText("You've been outbid")).toBeInTheDocument();
  });

  it("extended: urgent banner and seconds countdown", () => {
    h.authed = true;
    setup({
      bidCount: 9,
      isExtended: true,
      extendedEndTime: Date.now() + 112_000,
      auctionEndTime: Date.now() - 1000,
    });
    renderPage();
    expect(
      screen.getByText("Extended: a late bid restarted the 2-minute countdown")
    ).toBeInTheDocument();
  });

  it("the sticky bar appears once the panel's button has scrolled away", () => {
    const { unmount } = renderPage();
    expect(screen.getAllByRole("region", { name: "Bidding" })).toHaveLength(1);
    unmount();
    h.pastCta = true;
    renderPage();
    expect(screen.getAllByRole("region", { name: "Bidding" })).toHaveLength(2);
    expect(
      screen.getAllByRole("link", { name: "Register to bid" }).length
    ).toBeGreaterThan(1);
  });

  it("sticky bar for a registered user bids at the minimum through the sheet", async () => {
    h.authed = true;
    h.pastCta = true;
    renderPage();
    const bars = screen.getAllByRole("region", { name: "Bidding" });
    const bar = bars[bars.length - 1];
    expect(bar).toBeDefined();
    fireEvent.click(within(bar).getByRole("button", { name: /^Bid R\s400/ }));
    expect(
      await screen.findByRole("dialog", { name: "Confirm your bid" })
    ).toBeInTheDocument();
  });

  it("sticky bar for the leader scrolls to the panel", () => {
    h.authed = true;
    h.pastCta = true;
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    setup(
      { bidCount: 2 },
      { getMyLotBidState: { state: "leading", myHighest: 400_000 } }
    );
    renderPage();
    const bars = screen.getAllByRole("region", { name: "Bidding" });
    fireEvent.click(
      within(bars[bars.length - 1]).getByRole("button", {
        name: "Raise my bid",
      })
    );
    expect(scroll).toHaveBeenCalled();
  });

  it.each([
    ["the top bidder", true],
    ["everyone else", false],
  ])(
    "closed but not settled: no win and no outcome for %s",
    (_who, isWinner) => {
      h.authed = true;
      setup({
        auctionEndTime: NOW - HOUR,
        extendedEndTime: undefined,
        bidCount: 3,
        isWinner,
      });
      renderPage();
      expect(
        screen.getByText("Bidding closed. Result coming.")
      ).toBeInTheDocument();
      expect(screen.queryByText("You won this lot")).toBeNull();
      expect(screen.queryByText("Not sold")).toBeNull();
      expect(screen.queryByText("Sold")).toBeNull();
    }
  );

  it("unsold: says Not sold and never that the top bidder won", () => {
    h.authed = true;
    setup({ status: "unsold", bidCount: 3, isWinner: true });
    renderPage();
    expect(screen.getByText("Not sold")).toBeInTheDocument();
    expect(screen.queryByText("You won this lot")).toBeNull();
    expect(screen.queryByText("Bidding closed. Result coming.")).toBeNull();
  });

  it("shows no urgent Extended banner while the buyer's position loads", () => {
    h.authed = true;
    setup(
      { isExtended: true, extendedEndTime: Date.now() + 112_000 },
      { getMyLotBidState: undefined }
    );
    renderPage();
    expect(
      screen.queryByText(
        "Extended: a late bid restarted the 2-minute countdown"
      )
    ).toBeNull();
    expect(
      screen.getByText("Extended: a late bid restarted the 2-minute countdown.")
    ).toBeInTheDocument();
  });

  it("sold: one Sold pill, sold price, no sticky bar, no View & collect, seller strip", () => {
    h.pastCta = true;
    setup({
      status: "sold",
      bidCount: 9,
      currentPrice: 428_000,
      isWinner: true,
      watcherCount: 12,
    });
    renderPage();
    expect(screen.getAllByText("Sold")).toHaveLength(1);
    expect(screen.getByText("Sold for")).toBeInTheDocument();
    expect(clean(screen.getByText(/9 bids/).textContent)).toContain(
      "12 watching"
    );
    expect(screen.getByText("You won this lot")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View payment" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "See current sales" })
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("region", { name: "Bidding" })).toHaveLength(
      0
    );
    expect(screen.queryByText("View & collect")).toBeNull();
    expect(screen.queryByText(/Request a transport quote/)).toBeNull();
    expect(screen.queryByText(/Need finance/)).toBeNull();
    expect(screen.queryByText("If you win")).toBeNull();
    expect(screen.getByText(/Selling a machine\?/)).toBeInTheDocument();
    expect(screen.getByText(/fee breakdown winner/)).toBeInTheDocument();
  });

  it("unsold with no bids says so without a price", () => {
    setup({ status: "unsold", bidCount: 0 });
    renderPage();
    expect(screen.getByText("Not sold")).toBeInTheDocument();
    expect(screen.getByText("No bids were placed.")).toBeInTheDocument();
  });

  it("unsold with bids shows the highest bid", () => {
    setup({ status: "unsold", bidCount: 2, currentPrice: 300_000 });
    renderPage();
    expect(screen.getByText("Highest bid")).toBeInTheDocument();
  });

  describe("under consideration", () => {
    // The seeded decision deadline is 26 Nov 2026; keep "now" before it.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.UTC(2026, 10, 25, 9, 0));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const considering = (over: Record<string, unknown> = {}) => {
      setup({
        status: "under_consideration",
        bidCount: 6,
        currentPrice: 395_000,
        reserveState: "not_met",
        considerationDeadline: Date.UTC(2026, 10, 26, 9, 0),
        ...over,
      });
    };

    it("shows the pill and the top bid line, with no bid form or sticky bar", () => {
      h.pastCta = true;
      considering();
      renderPage();
      expect(screen.getAllByText("Under consideration").length).toBeGreaterThan(
        0
      );
      expect(screen.getByText("Top bid")).toBeInTheDocument();
      expect(clean(screen.getByText(/6 bids/).textContent)).toContain(
        "Under consideration"
      );
      expect(screen.queryByRole("region", { name: "Bidding" })).toBeNull();
      expect(screen.queryByRole("button", { name: /Accept/ })).toBeNull();
      expect(screen.queryByText(/Your bid is with the seller/)).toBeNull();
      expect(screen.queryByText("View & collect")).toBeNull();
    });

    it("tells the top bidder their bid is with the seller, with the deadline", () => {
      h.authed = true;
      considering({ isWinner: true });
      renderPage();
      expect(
        clean(screen.getByText(/Your bid is with the seller/).textContent)
      ).toBe(
        "Your bid is with the seller. They have until Thu 26 Nov, 11:00 to accept. We'll notify you either way."
      );
      expect(screen.queryByRole("button", { name: /Accept/ })).toBeNull();
    });

    it("gives the seller Accept and Decline with the deadline", () => {
      h.authed = true;
      considering({ isSeller: true, reservePrice: 420_000 });
      renderPage();
      expect(
        screen.getByText(/Decide by Thu 26 Nov, 11:00/)
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Accept R/ })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Decline" })
      ).toBeInTheDocument();
    });

    it("gives an admin the same actions", () => {
      h.authed = true;
      considering({ reservePrice: 420_000 });
      renderPage();
      expect(
        screen.getByRole("button", { name: /Accept R/ })
      ).toBeInTheDocument();
    });

    it("accepting asks first, then calls the server", async () => {
      h.authed = true;
      considering({ isSeller: true, reservePrice: 420_000 });
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: /Accept R/ }));
      expect(h.mutations.acceptTopBid).not.toHaveBeenCalled();
      fireEvent.click(
        await screen.findByRole("button", { name: "Yes, accept" })
      );
      await waitFor(() => {
        expect(h.mutations.acceptTopBid).toHaveBeenCalledWith({
          lotId: "l1",
          expectedAmount: 395_000,
        });
      });
    });
  });

  it("an upcoming lot shows when it opens and no bid form", () => {
    setup({
      auctionStartTime: NOW + 5 * HOUR,
      auctionEndTime: NOW + 50 * HOUR,
    });
    renderPage();
    expect(screen.getByText(/^Opens /)).toBeInTheDocument();
    const bidding = screen.getByRole("region", { name: "Bidding" });
    expect(bidding).toHaveTextContent("Opening bid");
    expect(bidding).toHaveTextContent(
      "The reserve is the seller's minimum for an automatic sale."
    );
    expect(screen.queryByLabelText("Your bid")).toBeNull();
  });

  it("a lot that is not open yet is explained", () => {
    setup({ status: "approved", auctionStatus: undefined });
    renderPage();
    expect(screen.getByText(/isn't open for bidding yet/)).toBeInTheDocument();
  });

  it("the heart sends a guest to sign in", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Watch lot 3/ }));
    expect(toast.info).toHaveBeenCalledWith("Please sign in to watch a lot");
    expect(screen.getByText("login page")).toBeInTheDocument();
  });

  it("acknowledges a tap while sign-in loads and applies it once", async () => {
    h.authLoading = true;
    h.mutations.toggleWatchlist = vi.fn().mockResolvedValue(false);
    const view = renderPage();
    const heart = screen.getByRole("button", { name: /Watch lot 3/ });
    expect(heart).toBeEnabled();
    fireEvent.click(heart);
    expect(heart).toHaveAttribute("aria-disabled", "true");
    expect(heart).toHaveAttribute("aria-busy", "true");
    expect(h.mutations.toggleWatchlist).not.toHaveBeenCalled();
    h.authLoading = false;
    h.authed = true;
    view.rerender(pageTree());
    await waitFor(() => {
      expect(h.mutations.toggleWatchlist).toHaveBeenCalledWith({
        lotId: "l1",
        viewerId: "user1",
        watching: true,
      });
    });
    expect(h.mutations.toggleWatchlist).toHaveBeenCalledTimes(1);
  });

  it("watching shows the honest message; unwatching confirms", async () => {
    h.authed = true;
    h.mutations.toggleWatchlist = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Watch lot 3/ }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Watching. Find this lot in your watchlist."
      );
    });
    fireEvent.click(screen.getByRole("button", { name: /Watch lot 3/ }));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Removed from watchlist");
    });
  });

  it("a failed watch toggle shows an error", async () => {
    h.authed = true;
    h.mutations.toggleWatchlist = vi.fn().mockRejectedValue(new Error("x"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Watch lot 3/ }));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to update watchlist");
    });
  });

  it("offers Report this lot to signed-in buyers but not to the seller or guests", () => {
    const { unmount } = renderPage();
    expect(
      screen.queryByRole("button", { name: /Report this lot/ })
    ).toBeNull();
    unmount();
    h.authed = true;
    const second = renderPage();
    expect(
      screen.getByRole("button", { name: /Report this lot/ })
    ).toBeInTheDocument();
    second.unmount();
    setup({ isSeller: true });
    renderPage();
    expect(
      screen.queryByRole("button", { name: /Report this lot/ })
    ).toBeNull();
  });

  it("falls back to a plain back link when the lot has no sale", () => {
    setup({ auctionId: undefined, lotNumber: undefined });
    h.results.getLotSaleSummary = undefined;
    renderPage();
    expect(screen.getByRole("link", { name: "Sales" })).toHaveAttribute(
      "href",
      "/auctions"
    );
  });

  it("the meter-photo link opens the viewer at the hour-meter photo", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "See meter photo" }));
    const viewer = screen.getByRole("dialog");
    expect(viewer).toHaveTextContent("3 / 3 · Hour meter");
  });

  it("hides empty sections: no transport row for a sold lot and no more-lots strip when alone", () => {
    setup({}, { getMoreInSale: [moreLot("l1", 3)] });
    renderPage();
    expect(
      screen.queryByRole("region", { name: "More in this sale" })
    ).toBeNull();
  });

  it("reads only the sale's summary until 'More in this sale' is near", () => {
    let approach: () => void = () => undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        constructor(
          callback: (entries: { isIntersecting: boolean }[]) => void
        ) {
          approach = () => {
            callback([{ isIntersecting: true }]);
          };
        }
      }
    );
    const read = () => new Set(h.calls.map((call) => call.name));
    h.calls.length = 0;
    renderPage();

    expect(read()).toContain("getLotSaleSummary");
    for (const name of [
      "getMoreInSale",
      "getPublishedAuction",
      "getEventFacets",
      "getEventLots",
    ]) {
      expect(read()).not.toContain(name);
    }

    act(() => {
      approach();
    });

    expect(h.calls).toContainEqual({
      name: "getMoreInSale",
      args: { auctionId: "a1" },
    });
    expect(
      screen.getByRole("region", { name: "More in this sale" })
    ).toBeInTheDocument();
    vi.unstubAllGlobals();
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

    const guestLinks = () =>
      screen.queryAllByRole("link", { name: "Register to bid" });

    it("holds the panel button, the deposit lines and the sticky bar", () => {
      renderPage();
      expect(guestLinks()).toHaveLength(0);
      expect(document.querySelector('[data-slot^="deposit-lines"]')).toBeNull();
      expect(screen.getAllByRole("region", { name: "Bidding" })).toHaveLength(
        1
      );
      // The panel's space is kept.
      expect(
        screen.getByText("Checking your sign-in\u2026").parentElement
      ).toHaveAttribute("aria-busy", "true");
    });

    it("holds the deposit lines of a sale that has not opened", () => {
      setup({ auctionStartTime: NOW + HOUR });
      renderPage();
      expect(screen.getByText(/^Opens /)).toBeInTheDocument();
      expect(document.querySelector('[data-slot^="deposit-lines"]')).toBeNull();
    });

    it("shows the bid form once sign-in resolves", () => {
      const view = renderPage();
      h.authLoading = false;
      h.authed = true;
      view.rerender(pageTree());
      expect(screen.getByLabelText("Your bid")).toBeInTheDocument();
      expect(guestLinks()).toHaveLength(0);
    });

    it("shows the guest prompts if sign-in resolves signed out", () => {
      const view = renderPage();
      h.authLoading = false;
      view.rerender(pageTree());
      expect(guestLinks().length).toBeGreaterThan(1);
    });

    it("shows the guest prompts after a wait when Clerk never loads", () => {
      vi.useFakeTimers();
      try {
        renderPage();
        act(() => {
          vi.advanceTimersByTime(10_000);
        });
        expect(guestLinks().length).toBeGreaterThan(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("offers a retry after the pending heart times out", async () => {
      vi.useFakeTimers();
      try {
        renderPage();
        fireEvent.click(screen.getByRole("button", { name: /^Watch lot 3/ }));
        await act(async () => {
          vi.advanceTimersByTime(10_000);
          await Promise.resolve();
        });
        expect(toast.error).toHaveBeenCalledWith(
          "Couldn't finish checking your watch. Please try again.",
          expect.objectContaining({
            action: expect.objectContaining({ label: "Sign in" }),
          })
        );
        expect(
          screen.getByRole("button", { name: /^Watch lot 3/ })
        ).toBeEnabled();
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([["no cookie"], ["a signed-out cookie"]])(
      "does not make a guest with %s wait",
      (which) => {
        document.cookie =
          which === "no cookie"
            ? "__client_uat=; path=/; max-age=0"
            : "__client_uat=0; path=/";
        renderPage();
        expect(guestLinks().length).toBeGreaterThan(1);
      }
    );

    it("waits for a guest's authentication result before sign-in", () => {
      document.cookie = "__client_uat=; path=/; max-age=0";
      const view = renderPage();
      fireEvent.click(screen.getByRole("button", { name: /^Watch lot 3/ }));
      expect(screen.queryByText("login page")).toBeNull();
      h.authLoading = false;
      view.rerender(pageTree());
      expect(screen.getByText("login page")).toBeInTheDocument();
    });
  });
});

describe("watched-lot alerts", () => {
  it("skips heart lookups while an authenticated account is changing", () => {
    h.authed = true;
    h.authLoading = true;
    setup();
    render(pageTree());
    expect(h.calls).not.toContainEqual({
      name: "isWatched",
      args: { lotId: "l1" },
    });
    expect(h.calls).toContainEqual({
      name: "relatedWatch",
      args: { ids: ["l2", "l4", "l5", "l6"], authenticated: false },
    });
  });
  it("omits related cards that have closed or sold from watch lookups", () => {
    h.authed = true;
    setup(
      {},
      {
        getMoreInSale: [
          moreLot("l1", 3),
          moreLot("l2", 2),
          { ...moreLot("l4", 4), effectiveEndTime: NOW - 1 },
          { ...moreLot("l5", 5), status: "sold" },
        ],
      }
    );
    render(pageTree());
    expect(h.calls).toContainEqual({
      name: "relatedWatch",
      args: { ids: ["l2"], authenticated: true },
    });
  });
  it("queries the primary heart separately from the displayed related lots", () => {
    h.authed = true;
    setup({}, { isWatched: true, getWatchedLotIdsForLots: ["l2"] });
    render(pageTree());
    expect(h.calls).toContainEqual({
      name: "relatedWatch",
      args: { ids: ["l1"], authenticated: true },
    });
    expect(h.calls).toContainEqual({
      name: "relatedWatch",
      args: { ids: ["l2", "l4", "l5", "l6"], authenticated: true },
    });
    expect(h.calls).not.toContainEqual({ name: "getWatchedLotIds", args: {} });
  });
  beforeEach(() => {
    wa.message = "Watching. Find this lot in your watchlist.";
    wa.open = false;
    h.authLoading = false;
    h.authed = false;
    setup();
    h.calls = [];
  });

  it("ignores a second toggle while the first is pending", async () => {
    h.authed = true;
    let finish: (value: boolean) => void = () => undefined;
    h.mutations.toggleWatchlist = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    renderPage();
    const button = screen.getByRole("button", { name: /Watch lot 3/ });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(h.mutations.toggleWatchlist).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish(false);
      await Promise.resolve();
    });
  });

  it("promises alerts in the toast only when the hook says they will arrive", async () => {
    wa.message =
      "Watching. We'll notify you 1 hour before close and if you're outbid.";
    h.authed = true;
    h.mutations.toggleWatchlist = vi.fn().mockResolvedValueOnce(true);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Watch lot 3/ }));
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

describe.each([
  [
    "platform settings",
    () => {
      h.results.getPlatformSettings = undefined;
    },
  ],
  [
    "the VAT rate",
    () => {
      h.vat = undefined;
    },
  ],
])("lot page before %s arrive", (_name, withhold) => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.mutations = {};
    h.calls = [];
    h.authed = true;
    h.pastCta = true;
    h.vat = 15;
    setup();
    withhold();
  });

  it("shows the title and photos", () => {
    const { container } = renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: /New Holland T6070/ })
    ).toBeVisible();
    expect(container.querySelector("img")).not.toBeNull();
    expect(screen.queryByText(/Loading lot/)).toBeNull();
  });

  it("shows no price, fee or deposit, and no way to bid", () => {
    const { container } = renderPage();
    expect(container.textContent).not.toMatch(RAND);
    expect(container.textContent).not.toMatch(/VAT|premium|deposit/i);
    expect(screen.queryByRole("button", { name: /bid/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /bid|register/i })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /bid/i })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("holds the screen below the title, so nothing there can jump", () => {
    renderPage();
    expect(screen.getByText("Loading price and bidding")).toHaveClass(
      "min-h-dvh"
    );
    expect(screen.queryByText("Bid history")).toBeNull();
    expect(screen.queryByText("If you win")).toBeNull();
    expect(screen.queryByText("More in this sale")).toBeNull();
  });

  it("opens a Bid again link only once they have arrived", async () => {
    const view = renderPage("/auction/l1?bid=next");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("search-probe")).toHaveTextContent("?bid=next");

    h.results.getPlatformSettings = settings;
    h.vat = 15;
    view.rerender(pageTree("/auction/l1?bid=next"));
    expect(
      await screen.findByRole("dialog", { name: "Confirm your bid" })
    ).toBeVisible();
  });
});

describe("lot page while its parts load", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.mutations = {};
    h.calls = [];
    h.authed = false;
    h.pastCta = false;
    h.vat = 15;
  });

  it("holds the place of the previous and next lot links", () => {
    setup({}, { getLotNeighbours: undefined });
    const { container } = renderPage();
    expect(container.querySelector('[data-slot="lot-nav-space"]')).toHaveClass(
      "min-h-11"
    );
  });

  it("holds no place for them on a lot outside a sale", () => {
    setup({ auctionId: undefined }, { getLotNeighbours: undefined });
    const { container } = renderPage();
    expect(container.querySelector('[data-slot="lot-nav-space"]')).toBeNull();
  });
});
