import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from "vitest";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { expectNoA11yViolations } from "@/test/axe";
import { showToast } from "@/components/ds/showToast";
import { GUEST_HOLD_LIMIT_MS } from "@/hooks/useGuestHold";

import Home from "./Home";

/** What each mocked query returns; tests change these. */
interface MockData {
  sales: unknown[];
  salesStatus: string;
  settings: unknown;
  featuredAcross: unknown;
  home: unknown;
  facets: unknown;
  /** The sales the server picked for the request without ids. */
  guessIds: string[];
  /** Replaces the answer to the request with ids, when set. */
  own: unknown;
  /** One object per distinct answer, as Convex keeps an unchanged result. */
  answers: Map<string, unknown>;
  watched: string[];
  signedIn: boolean;
  authLoading: boolean;
  loadMore: Mock;
  businessInfo: unknown;
  navigationType: string;
  toggle: Mock;
  showcaseArgs: Mock;
  navigate: Mock;
}

const data = vi.hoisted<MockData>(() => ({
  sales: [],
  salesStatus: "Exhausted",
  settings: undefined,
  featuredAcross: null,
  home: undefined,
  facets: undefined,
  guessIds: ["a"],
  own: null,
  answers: new Map(),
  watched: [],
  signedIn: false,
  authLoading: false,
  loadMore: vi.fn(),
  businessInfo: undefined,
  navigationType: "PUSH",
  toggle: vi.fn(),
  showcaseArgs: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("convex/react", () => ({
  usePaginatedQuery: (_ref: unknown, args: unknown) => ({
    results: args === "skip" ? [] : data.sales,
    status: data.salesStatus,
    loadMore: data.loadMore,
  }),
  useQuery: (ref: string, args: unknown) => {
    if (args === "skip") return undefined;
    if (ref === "settings") return data.settings;
    if (ref === "showcase") {
      data.showcaseArgs(args);
      const asked = (args as { auctionIds?: string[] }).auctionIds;
      if (asked && data.own !== null) return data.own;
      if (data.home === undefined) return undefined;
      const answer = {
        saleIds: asked ?? data.guessIds,
        lots: (data.home as { lots: unknown[] }).lots,
        categories: (data.facets as { categories: unknown[] }).categories,
        featured: data.featuredAcross,
      };
      const key = JSON.stringify(answer);
      if (!data.answers.has(key)) data.answers.set(key, answer);
      return data.answers.get(key);
    }
    if (ref === "watched") return data.watched;
    return undefined;
  },
  useMutation: () => data.toggle,
  useConvexAuth: () => ({
    isAuthenticated: data.signedIn,
    isLoading: data.authLoading,
  }),
}));
const displayedCalls = vi.hoisted(() => vi.fn());
vi.mock("@/contexts/watchIdentityContext", () => ({
  useWatchIdentity: () => "user1",
}));
vi.mock("@/hooks/useDisplayedWatches", () => ({
  useDisplayedWatches: (ids: string[], authenticated: boolean) => (
    displayedCalls(ids),
    {
      watchedIds: new Set(authenticated ? data.watched : []),
      loadingIds: new Set(),
    }
  ),
}));

vi.mock("convex/_generated/api", () => ({
  api: {
    auctions: {
      getPublishedAuctions: "pub",
      getHomeShowcase: "showcase",
    },
    admin: { platformSettings: { getPlatformSettings: "settings" } },
    watchlist: { getWatchedLotIds: "watched", toggleWatchlist: "toggle" },
    transport: { requestQuote: "requestQuote" },
    users: { getMyKYCDetails: "kyc" },
  },
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useSearchParams: vi.fn(() => [new URLSearchParams(), vi.fn()]),
    useNavigate: () => data.navigate,
    useNavigationType: () => data.navigationType,
  };
});

vi.mock("@/hooks/useBranding", () => ({
  useBranding: () => ({ appName: "AgriBid", businessInfo: data.businessInfo }),
}));

vi.mock("@/components/LotBrowser", () => ({
  LotBrowser: () => (
    <div data-testid="lot-browser">
      <h1 tabIndex={-1}>Results</h1>
    </div>
  ),
}));

vi.mock("@/components/ds/showToast", () => ({ showToast: vi.fn() }));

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

vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
}));

const NOW = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// 51.5 h: the countdown reads "2d 3h" even a little after NOW was taken.
const CLOSE = NOW + 51.5 * HOUR;

/**
 * A sale as `getPublishedAuctions` returns it.
 *
 * @param id - Sale id
 * @param over - Fields to override
 * @returns The sale
 */
const sale = (id: string, over: Record<string, unknown> = {}) => ({
  _id: id,
  title: `Sale ${id}`,
  status: "published",
  startTime: NOW - HOUR,
  endTime: CLOSE,
  effectiveEndTime: CLOSE,
  lotCount: 85,
  lotCountCapped: false,
  openLotCount: (over.lotCount as number | undefined) ?? 85,
  openLotCountCapped: (over.lotCountCapped as boolean | undefined) ?? false,
  leadImageUrls: ["https://img/sale.jpg"],
  ...over,
});

/**
 * A sale that has not opened yet.
 *
 * @param id - Sale id
 * @param over - Fields to override
 * @returns The sale
 */
const upcoming = (id: string, over: Record<string, unknown> = {}) =>
  sale(id, {
    startTime: NOW + DAY,
    endTime: NOW + 2 * DAY,
    effectiveEndTime: NOW + 2 * DAY,
    ...over,
  });

const lot = (id: string, over: Record<string, unknown> = {}) => ({
  _id: id,
  title: "New Holland T6070",
  make: "New Holland",
  model: "T6070",
  year: 2016,
  operatingHours: 4850,
  location: "Malmesbury",
  lotNumber: 3,
  startingPrice: 400000,
  currentPrice: 400000,
  reserveState: "applies",
  watchers: 8,
  bids: 0,
  effectiveEndTime: NOW + 51 * HOUR,
  leadImageUrl: "https://img/nh.jpg",
  ...over,
});

const featured = lot("l9", {
  title: "x",
  make: "John Deere",
  model: "8370RT",
  location: "Wolmaranstad",
  startingPrice: 2000000,
  currentPrice: 2100000,
  bids: 3,
  leadImageUrl: "https://img/jd.jpg",
});

const settings = {
  buyerPremiumPct: 12,
  deposit: { enabled: true, amount: 5000, refundDays: 3 },
  sellerCosts: { commissionPct: 8, payoutDays: 7 },
  financeContact: { name: "Lee-Anne", company: null, phone: "083 277 0178" },
  pushRemindersEnabled: false,
  minPhotosPerLot: 8,
};

const facets = {
  total: 85,
  capped: false,
  categories: [
    { categoryId: "c1", name: "Tractors", count: 48 },
    { categoryId: "c2", name: "Ploughs", count: 3 },
  ],
  makes: [{ make: "Ford", count: 8 }],
  priceRange: { min: 1000, max: 900000 },
};

const tree = () => (
  <HelmetProvider>
    <MemoryRouter>
      <Home />
    </MemoryRouter>
  </HelmetProvider>
);
const renderHome = () => render(tree());

const h1 = () => screen.getByRole("heading", { level: 1 });
const search = (query: string) => {
  (useSearchParams as Mock).mockReturnValue([
    new URLSearchParams(query),
    vi.fn(),
  ]);
};

beforeEach(() => {
  vi.clearAllMocks();
  data.sales = [sale("a")];
  data.salesStatus = "Exhausted";
  data.settings = settings;
  data.featuredAcross = featured;
  data.home = { matched: 85, lots: [lot("l1")] };
  data.facets = facets;
  data.guessIds = ["a"];
  data.own = null;
  data.answers.clear();
  data.watched = [];
  data.signedIn = false;
  data.authLoading = false;
  data.businessInfo = { whatsapp: "+27 82 555 0100" };
  data.navigationType = "PUSH";
  wa.message = "Watching. Find this lot in your watchlist.";
  wa.open = false;
  search("");
});

describe("Home for a visitor", () => {
  it("requests hearts for open displayed cards only", () => {
    data.home = {
      matched: 3,
      lots: [
        lot("open"),
        lot("sold", { status: "sold" }),
        lot("closed", { effectiveEndTime: NOW - 1 }),
      ],
    };
    renderHome();
    expect(displayedCalls).toHaveBeenLastCalledWith(["open"]);
  });
  it("has no accessibility violations", async () => {
    renderHome();
    await expectNoA11yViolations({ page: true });
  });

  it("says what AgriBid is, how many lots are open and how to start", () => {
    data.sales = [
      sale("a", { lotCount: 500 }),
      sale("b", { lotCount: 97 }),
      upcoming("c", { lotCount: 12 }),
    ];
    renderHome();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(h1()).toHaveTextContent("Buy farm machinery by online auction");
    expect(
      screen.getByText("597 lots open now, across South Africa.")
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Register to bid" })
    ).toHaveAttribute("href", "/sign-up");
    for (const step of ["Register", "Bid", "Pay, collect"]) {
      expect(
        within(screen.getByRole("list", { name: "Three steps" })).getByText(
          step
        )
      ).toBeVisible();
    }
    // The cost example lives on the lot page only.
    expect(screen.queryByText(/→ pay/)).toBeNull();
  });

  it.each([
    ["a sale's count is capped", { lotCountCapped: true }, "Exhausted"],
    ["not every sale is loaded", {}, "CanLoadMore"],
    ["more sales are loading", {}, "LoadingMore"],
  ])("marks the counts as lower bounds when %s", (_name, over, status) => {
    data.sales = [sale("a", { lotCount: 20, ...over })];
    data.salesStatus = status;
    renderHome();
    expect(
      screen.getByText("20+ lots open now, across South Africa.")
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "See all 20+ lots" })
    ).toBeVisible();
  });

  it("says 1 lot for a single lot", () => {
    data.sales = [sale("a", { lotCount: 1 })];
    renderHome();
    expect(
      screen.getByText("1 lot open now, across South Africa.")
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "See all 1 lot" })).toBeVisible();
  });

  it("shows the most engaged lot as the photo, linked, with its price", () => {
    renderHome();
    const photo = screen.getByRole("link", {
      name: /2016 John Deere 8370RT/,
    });
    expect(photo).toHaveAttribute("href", "/auction/l9");
    expect(photo).toHaveTextContent("Current bid R 2 100 000");
    expect(photo.querySelector("img")).toHaveAttribute(
      "src",
      "https://img/jd.jpg"
    );
  });

  it("uses the first pictured grid lot when nothing is ranked yet", () => {
    data.featuredAcross = null;
    const { container } = renderHome();
    const photo = container.querySelector('a[data-slot="hero-photo"]');
    expect(photo).toHaveAttribute("href", "/auction/l1");
    expect(photo).toHaveTextContent("New Holland T6070");
    expect(photo).toHaveTextContent("Opening bid R 400 000");
  });

  it("falls back to the plain band when the photos fail or are missing", () => {
    data.home = { matched: 1, lots: [lot("l1", { leadImageUrl: undefined })] };
    const { container } = renderHome();
    const image = container.querySelector('[data-slot="hero-photo"] img');
    if (!image) throw new Error("no hero image");
    fireEvent.error(image);
    // The band keeps its height, so nothing below it jumps.
    const band = container.querySelector('[data-slot="hero-photo"]');
    expect(band?.tagName).toBe("DIV");
    expect(band?.querySelector("img")).toBeNull();
    expect(h1()).toBeVisible();
  });

  it("shows the deposit by the button and in How it works when it is on", () => {
    renderHome();
    expect(screen.getByText(/R 5 000 deposit\./)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "How it works" }));
    const sheet = screen.getByRole("dialog", { name: "How it works" });
    expect(sheet).toHaveTextContent(
      "Add your ID and address. We check them within 2 business days."
    );
    expect(sheet).toHaveTextContent(
      "To bid you also pay a R 5 000 deposit. It counts towards payment if you win."
    );
    expect(sheet).toHaveTextContent(
      "You see the full cost before you confirm."
    );
    expect(sheet).toHaveTextContent(
      "Pay by EFT within 2 business days. Collect within 7 days of confirmed payment."
    );
  });

  it("mentions no deposit when it is off", () => {
    data.settings = {
      ...settings,
      deposit: { ...settings.deposit, enabled: false },
    };
    renderHome();
    expect(screen.queryByText(/deposit/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "How it works" }));
    expect(
      screen.getByRole("dialog", { name: "How it works" })
    ).not.toHaveTextContent(/deposit/i);
  });

  it("searches from the box", () => {
    renderHome();
    const box = screen.getByRole("searchbox", { name: "Search make or model" });
    fireEvent.change(box, { target: { value: " ford " } });
    fireEvent.submit(box);
    expect(data.navigate).toHaveBeenCalledWith("/?q=ford");
  });

  it("links each category with open lots to its results", () => {
    renderHome();
    const chips = screen.getByRole("list", { name: "Categories" });
    expect(
      within(chips).getByRole("link", { name: "Tractors" })
    ).toHaveAttribute("href", "/?lots=all&category=c1");
    expect(within(chips).getByRole("link", { name: "Ploughs" })).toBeVisible();
  });

  it("shows lots open for bids and leads to all of them", () => {
    renderHome();
    expect(
      screen.getByRole("heading", { level: 2, name: "Open for bids" })
    ).toBeVisible();
    expect(screen.getByText("New Holland T6070")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "See all 85 lots" })
    ).toHaveAttribute("href", "/?lots=all");
  });

  it("drops lots that have closed since the query ran", () => {
    data.home = {
      matched: 2,
      lots: [lot("l1"), lot("l2", { make: "Old", effectiveEndTime: NOW - 1 })],
    };
    renderHome();
    expect(screen.queryByText("Old T6070")).toBeNull();
  });

  it("lists at most three sales, soonest first, then all of them", () => {
    data.sales = [
      sale("later", { effectiveEndTime: NOW + 90 * DAY }),
      upcoming("next"),
      sale("first", { lotCount: 22 }),
      sale("second", { effectiveEndTime: NOW + 4 * DAY }),
      sale("empty", { lotCount: 0, effectiveEndTime: NOW + HOUR }),
    ];
    renderHome();
    const rows = within(
      screen.getByRole("list", { name: "Sales" })
    ).getAllByRole("link");
    expect(rows.map((row) => row.getAttribute("href"))).toEqual([
      "/auctions/first",
      "/auctions/second",
      "/auctions/later",
    ]);
    expect(rows[0]).toHaveTextContent("Closes in 2d 3h · 22 lots");
    expect(rows[2]).toHaveTextContent(/Closes \d+ \w{3}( \d{4})? · 85 lots/);
    // The empty sale is neither shown nor counted.
    expect(
      screen.getByRole("link", { name: "See all 4 sales" })
    ).toHaveAttribute("href", "/auctions");
  });

  it("offers one selling line, on WhatsApp", () => {
    renderHome();
    expect(screen.getByText("Selling a machine?")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Get a free valuation" })
    ).toHaveAttribute("href", "https://wa.me/27825550100");
  });

  it("sends a seller to /sell when no WhatsApp number is set", () => {
    data.businessInfo = undefined;
    renderHome();
    expect(
      screen.getByRole("link", { name: "Sell equipment" })
    ).toHaveAttribute("href", "/sell");
  });

  it("has no sticky bar", () => {
    const { container } = renderHome();
    expect(
      container.querySelector('[data-slot="sticky-action-bar"]')
    ).toBeNull();
  });

  it("opens the transport quote sheet from Before you bid", () => {
    renderHome();
    fireEvent.click(
      screen.getByRole("button", { name: /Request a transport quote/ })
    );
    expect(
      screen.getByRole("dialog", { name: "Request a transport quote" })
    ).toBeVisible();
  });
});

describe("Home without open lots", () => {
  it("never says lots are open when only upcoming sales exist", () => {
    data.sales = [upcoming("a", { lotCount: 4 })];
    renderHome();
    expect(screen.getByText(/^4 lots, bidding opens \w{3} \d+/)).toBeVisible();
    expect(screen.queryByText(/open now|Open for bids/)).toBeNull();
    expect(screen.queryByRole("link", { name: /See all \d+ lot/ })).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: "Opening soon" })
    ).toBeVisible();
    expect(screen.getByRole("list", { name: "Sales" })).toHaveTextContent(
      /Opens \w{3} \d+ \w{3}, \d{2}:\d{2} · 4 lots/
    );
  });

  it.each([
    ["no sale", []],
    ["only empty sales", [sale("a", { lotCount: 0 })]],
  ])("says so when there is %s", (_name, sales) => {
    data.sales = sales;
    data.featuredAcross = null;
    data.home = undefined;
    renderHome();
    expect(h1()).toHaveTextContent("Buy farm machinery by online auction");
    expect(screen.getByText("No sales are open right now.")).toBeVisible();
    expect(screen.queryByRole("list", { name: "Sales" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "See past sales" })
    ).toHaveAttribute("href", "/auctions");
    expect(screen.getByRole("link", { name: "Register to bid" })).toBeVisible();
  });

  it("keeps the heading and button in place while loading", () => {
    data.sales = [];
    data.salesStatus = "LoadingFirstPage";
    const { container } = renderHome();
    expect(h1()).toBeVisible();
    expect(screen.getByRole("link", { name: "Register to bid" })).toBeVisible();
    expect(container.querySelector('[data-slot="hero-photo"]')).not.toBeNull();
    expect(screen.getByRole("status")).toHaveClass("min-h-dvh");
    expect(screen.queryByText("No sales are open right now.")).toBeNull();
  });
});

describe("Home signed in", () => {
  it("leads with My bids, without the register button or steps", () => {
    data.signedIn = true;
    renderHome();
    expect(screen.getByRole("link", { name: "My bids" })).toHaveAttribute(
      "href",
      "/dashboard/bids"
    );
    expect(screen.queryByRole("link", { name: "Register to bid" })).toBeNull();
    expect(screen.queryByRole("button", { name: "How it works" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Three steps" })).toBeNull();
    expect(screen.queryByText(/deposit\./)).toBeNull();
    expect(screen.getByText("Open for bids")).toBeVisible();
  });
});

describe("Home results views", () => {
  it.each(["q=tractor", "lots=all", "lots=all&category=c1"])(
    "shows the lot browser for ?%s",
    (query) => {
      search(query);
      renderHome();
      expect(screen.getByTestId("lot-browser")).toBeVisible();
      expect(screen.queryByText(/Buy farm machinery/)).toBeNull();
    }
  );

  it("titles the all-lots view and gives it its own canonical URL", async () => {
    search("lots=all");
    renderHome();
    await waitFor(() => {
      expect(document.title).toMatch(/^All lots/);
    });
    expect(
      document.querySelector('link[rel="canonical"]')?.getAttribute("href")
    ).toMatch(/\/\?lots=all$/);
  });
});

describe("watching from Home", () => {
  const heart = () => screen.getByRole("button", { name: /Watch lot 3/ });

  it("sends a guest to sign in when they tap the heart", () => {
    renderHome();
    fireEvent.click(heart());
    expect(toast.info).toHaveBeenCalled();
    expect(data.navigate).toHaveBeenCalledWith("/login?callbackUrl=%2F");
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("watching a lot shows the watching toast, unwatching a plain one", async () => {
    data.signedIn = true;
    data.toggle.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    renderHome();
    fireEvent.click(heart());
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Watching. Find this lot in your watchlist."
      );
    });
    fireEvent.click(heart());
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Removed from watchlist");
    });
  });

  it("reports a failed watch", async () => {
    data.signedIn = true;
    data.toggle.mockRejectedValueOnce(new Error("x"));
    renderHome();
    fireEvent.click(heart());
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to update watchlist");
    });
  });

  it("shows the alerts permission prompt and allows from it", () => {
    wa.open = true;
    renderHome();
    fireEvent.click(screen.getByRole("button", { name: "Allow alerts" }));
    expect(wa.onAllow).toHaveBeenCalled();
  });
});

describe("Home open lot counts", () => {
  it("counts lots still open, and leaves out a sale with none left", () => {
    data.sales = [
      sale("a", { lotCount: 80, openLotCount: 75 }),
      sale("done", { lotCount: 9, openLotCount: 0 }),
    ];
    renderHome();
    expect(
      screen.getByText("75 lots open now, across South Africa.")
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "See all 75 lots" })).toBeVisible();
    const rows = within(
      screen.getByRole("list", { name: "Sales" })
    ).getAllByRole("link");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("75 lots");
    // The sale with none left is not one the server read either.
    expect(data.showcaseArgs).not.toHaveBeenCalledWith(
      expect.objectContaining({ auctionIds: expect.anything() })
    );
  });

  it("claims only one lot of a sale running in overtime", () => {
    data.sales = [
      sale("a", { openLotCount: 10 }),
      sale("over", {
        openLotCount: 40,
        endTime: NOW - 1000,
        effectiveEndTime: NOW + HOUR,
      }),
    ];
    renderHome();
    expect(
      screen.getByText("11+ lots open now, across South Africa.")
    ).toBeVisible();
  });

  it("counts a staggered sale's lots until its last scheduled close", () => {
    data.sales = [
      sale("staggered", {
        openLotCount: 40,
        endTime: NOW - 1000,
        effectiveEndTime: NOW + HOUR,
        lastLotCloseTime: NOW + HOUR,
      }),
    ];
    renderHome();
    expect(
      screen.getByText("40 lots open now, across South Africa.")
    ).toBeVisible();
  });
});

describe("Home with a server from before the open count", () => {
  it("falls back to the sale's lot count", () => {
    data.sales = [
      sale("a", {
        lotCount: 7,
        openLotCount: undefined,
        openLotCountCapped: undefined,
      }),
    ];
    renderHome();
    expect(
      screen.getByText("7 lots open now, across South Africa.")
    ).toBeVisible();
  });
});

describe("Home while it loads", () => {
  const register = () =>
    screen.queryByRole("link", { name: "Register to bid" });
  const cookie = (value: string) => {
    document.cookie = `__client_uat=${value}; path=/`;
  };

  afterEach(() => {
    vi.useRealTimers();
    document.cookie = "__client_uat=; path=/; max-age=0";
  });

  it.each([
    ["no sign-in cookie", null],
    ["a signed-out cookie", "0"],
  ])("offers a guest with %s registration at once", (_name, value) => {
    data.authLoading = true;
    if (value !== null) cookie(value);
    renderHome();
    expect(register()).toHaveAttribute("href", "/sign-up");
    expect(register()).toBeVisible();
  });

  it("shows neither hero action while a likely sign-in loads", () => {
    data.authLoading = true;
    cookie("1700000000");
    renderHome();
    expect(register()).toBeNull();
    expect(screen.queryByRole("link", { name: "My bids" })).toBeNull();
    // The space is held, hidden.
    expect(screen.getByText("Register to bid").closest(".invisible")).not.toBe(
      null
    );
  });

  it.each([
    [true, "My bids"],
    [false, "Register to bid"],
  ])(
    "shows the right action once sign-in resolves (signed in: %s)",
    (signedIn, name) => {
      data.authLoading = true;
      cookie("1700000000");
      const { rerender } = renderHome();
      data.authLoading = false;
      data.signedIn = signedIn;
      rerender(tree());
      expect(screen.getByRole("link", { name })).toBeVisible();
    }
  );

  it("offers registration after the limit when sign-in never loads", () => {
    vi.useFakeTimers();
    data.authLoading = true;
    cookie("1700000000");
    renderHome();
    act(() => {
      vi.advanceTimersByTime(GUEST_HOLD_LIMIT_MS);
    });
    expect(register()).toBeVisible();
  });

  it("holds the deposit lines' place until the setting is known", () => {
    data.settings = undefined;
    const { container } = renderHome();
    expect(
      container
        .querySelector('[data-slot="deposit-lines"]')
        ?.closest(".invisible")
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "How it works" })).toBeNull();
  });

  it("shows no lot in the photo's place until the lots arrive", () => {
    data.home = undefined;
    const { container } = renderHome();
    expect(container.querySelector('a[data-slot="hero-photo"]')).toBeNull();
    expect(container.querySelector('[data-slot="hero-photo"]')).not.toBeNull();
  });

  it("drops a ranked lot that has since closed", () => {
    data.featuredAcross = { ...featured, effectiveEndTime: NOW - 1 };
    const { container } = renderHome();
    expect(
      container.querySelector('a[data-slot="hero-photo"]')
    ).toHaveAttribute("href", "/auction/l1");
  });

  it.each([
    ["only upcoming sales so far", [upcoming("a")]],
    ["no open sale so far", []],
  ])("loads on with %s, and claims nothing yet", (_name, sales) => {
    data.sales = sales;
    data.salesStatus = "CanLoadMore";
    renderHome();
    expect(data.loadMore).toHaveBeenCalledWith(12);
    expect(screen.queryByText(/No sales are open|bidding opens/)).toBeNull();
    expect(screen.queryByRole("link", { name: "See past sales" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading sales");
  });

  it("stops loading once a live sale is found", () => {
    data.salesStatus = "CanLoadMore";
    renderHome();
    expect(data.loadMore).not.toHaveBeenCalled();
  });

  it("stops at a bound, still without saying there are none", () => {
    data.sales = Array.from({ length: 60 }, (_, i) =>
      sale(String(i), { status: "closed" })
    );
    data.salesStatus = "CanLoadMore";
    renderHome();
    expect(data.loadMore).not.toHaveBeenCalled();
    expect(screen.queryByText("No sales are open right now.")).toBeNull();
  });
});

describe("Home loading its lots", () => {
  const asked = (auctionIds: string[]) => {
    expect(data.showcaseArgs).toHaveBeenCalledWith({ auctionIds, limit: 4 });
  };

  it("asks for them with the sales, not after them", () => {
    data.sales = [];
    data.salesStatus = "LoadingFirstPage";
    renderHome();
    expect(data.showcaseArgs).toHaveBeenCalledWith({ limit: 4 });
  });

  it("asks once when the server picked this page's sales", () => {
    data.sales = [sale("a"), sale("b")];
    data.guessIds = ["b", "a"];
    renderHome();
    expect(data.showcaseArgs).not.toHaveBeenCalledWith(
      expect.objectContaining({ auctionIds: expect.anything() })
    );
  });

  it.each([
    ["more sales", ["a", "z"]],
    ["fewer sales", []],
    ["another sale", ["z"]],
  ])(
    "asks again with its own sales, and shows only that, when the server picked %s",
    (_name, guessIds) => {
      data.guessIds = guessIds;
      data.own = {
        saleIds: ["a"],
        lots: [lot("mine")],
        categories: [],
        featured: null,
      };
      const { container } = renderHome();
      asked(["a"]);
      expect(
        container.querySelector('a[data-slot="hero-photo"]')
      ).toHaveAttribute("href", "/auction/mine");
      expect(screen.queryByText("2016 John Deere 8370RT")).toBeNull();
    }
  );

  it("holds the photo's place while it asks again, rather than show another lot", () => {
    data.guessIds = ["z"];
    data.own = undefined;
    const { container } = renderHome();
    expect(container.querySelector('a[data-slot="hero-photo"]')).toBeNull();
    expect(container.querySelector('[data-slot="hero-photo"]')).not.toBeNull();
  });

  const hero = (container: HTMLElement) =>
    container.querySelector('[data-slot="hero-photo"]');
  const mine = () => ({
    saleIds: ["a"],
    lots: [lot("mine", { make: "Mine" })],
    categories: [],
    featured: null,
  });

  it("keeps what it shows while it asks again, when the pick stops matching", () => {
    const { container, rerender } = renderHome();
    expect(hero(container)).toHaveAttribute("href", "/auction/l9");

    data.guessIds = ["z"];
    data.own = undefined;
    rerender(tree());
    asked(["a"]);
    expect(hero(container)).toHaveAttribute("href", "/auction/l9");
    expect(screen.getByText("New Holland T6070")).toBeVisible();
    expect(screen.getByRole("list", { name: "Categories" })).toBeVisible();

    data.own = mine();
    rerender(tree());
    expect(hero(container)).toHaveAttribute("href", "/auction/mine");
    expect(screen.queryByText("New Holland T6070")).toBeNull();
  });

  it("does not go back to the server's pick once it has missed", () => {
    data.guessIds = ["z"];
    const { rerender } = renderHome();
    data.showcaseArgs.mockClear();
    data.guessIds = ["a"];
    rerender(tree());
    expect(data.showcaseArgs).toHaveBeenCalled();
    expect(data.showcaseArgs).not.toHaveBeenCalledWith({ limit: 4 });
  });

  it("keeps it too when the page's own sales change", () => {
    data.guessIds = ["z"];
    data.own = mine();
    const { container, rerender } = renderHome();

    data.sales = [sale("a"), sale("b")];
    data.own = undefined;
    rerender(tree());
    asked(["a", "b"]);
    expect(hero(container)).toHaveAttribute("href", "/auction/mine");
    expect(screen.getByText("Mine T6070")).toBeVisible();
  });

  it("keeps it even when none of the sales stay the same", () => {
    const { container, rerender } = renderHome();

    data.sales = [sale("b")];
    data.own = undefined;
    rerender(tree());
    asked(["b"]);
    expect(hero(container)).toHaveAttribute("href", "/auction/l9");
    expect(screen.getByText("New Holland T6070")).toBeVisible();
  });

  it("does not keep a lot that has closed", () => {
    data.guessIds = ["z"];
    data.own = {
      ...mine(),
      lots: [lot("over", { make: "Over", effectiveEndTime: NOW - 1 })],
    };
    const { container, rerender } = renderHome();

    data.sales = [sale("b")];
    data.own = undefined;
    rerender(tree());
    expect(screen.queryByText("Over T6070")).toBeNull();
    expect(container.querySelector('a[data-slot="hero-photo"]')).toBeNull();
  });
});

describe("Home category chips", () => {
  it("leaves out Other and fills its place", () => {
    data.facets = {
      ...facets,
      categories: ["Other", "A", "B", "C", "D", "E", "F", "G"].map((name) => ({
        categoryId: name,
        name,
        count: 1,
      })),
    };
    renderHome();
    expect(
      within(screen.getByRole("list", { name: "Categories" }))
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual(["A", "B", "C", "D", "E", "F"]);
  });
});

describe("Home and results switching", () => {
  it("leaves the place alone on Back", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {
      // jsdom does not scroll.
    });
    const { rerender } = renderHome();
    data.navigationType = "POP";
    search("q=ford");
    rerender(tree());
    expect(scrollTo).not.toHaveBeenCalled();
    scrollTo.mockRestore();
  });

  it("scrolls up and focuses the results heading", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {
      // jsdom does not scroll.
    });
    const { rerender } = renderHome();
    expect(scrollTo).not.toHaveBeenCalled();
    search("q=ford");
    rerender(tree());
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    expect(screen.getByRole("heading", { name: "Results" })).toHaveFocus();
    scrollTo.mockRestore();
  });

  it("titles a search as its heading does, also on the all-lots view", async () => {
    search("lots=all&q=ford");
    renderHome();
    await waitFor(() => {
      expect(document.title).toMatch(/^Results for "ford"/);
    });
    expect(
      document.querySelector('link[rel="canonical"]')?.getAttribute("href")
    ).not.toMatch(/lots=all/);
  });
});
