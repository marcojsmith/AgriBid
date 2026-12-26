import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { api } from "convex/_generated/api";
import type { FunctionReference } from "convex/server";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import {
  mutationMock,
  resetConvexState,
  setQuery,
} from "@/pages/register/testing";

import SellerPage from "./SellerPage";

const state = vi.hoisted(
  (): {
    authed: boolean;
    loading: boolean;
    reviews: unknown[];
    reviewStatus: string;
    loadMore: ReturnType<typeof vi.fn>;
    toastError: Mock<(message: string) => void>;
    toastInfo: Mock<(message: string) => void>;
    afterWatch: ReturnType<typeof vi.fn>;
    watchIds: Mock<(ids: string[]) => void>;
  } => ({
    authed: true,
    loading: false,
    reviews: [],
    reviewStatus: "Exhausted",
    loadMore: vi.fn(),
    toastError: vi.fn<(message: string) => void>(),
    toastInfo: vi.fn<(message: string) => void>(),
    afterWatch: vi.fn(),
    watchIds: vi.fn<(ids: string[]) => void>(),
  })
);

vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  return {
    useQuery: t.mockUseQuery,
    useMutation: t.mockUseMutation,
    useConvexAuth: () => ({
      isAuthenticated: state.authed,
      isLoading: state.loading,
    }),
    usePaginatedQuery: (_ref: FunctionReference<"query">, args: unknown) => ({
      results: args === "skip" ? [] : state.reviews,
      status: state.reviewStatus,
      loadMore: state.loadMore,
    }),
  };
});
vi.mock("@/contexts/watchIdentityContext", () => ({
  useWatchIdentity: () => "user1",
}));
vi.mock("@/hooks/useDisplayedWatches", async () => {
  const t = await import("@/pages/register/testing");
  const { getFunctionName } = await import("convex/server");
  const { api: convexApi } = await import("convex/_generated/api");
  return {
    useDisplayedWatches: (ids: string[], authenticated: boolean) => (
      state.watchIds(ids),
      {
        watchedIds: new Set(
          authenticated
            ? ((t.convexState.queries[
                getFunctionName(convexApi.watchlist.getWatchedLotIds)
              ] as string[] | undefined) ?? [])
            : []
        ),
        loadingIds: new Set(),
      }
    ),
  };
});
vi.mock("sonner", () => ({
  toast: {
    error: (message: string) => {
      state.toastError(message);
    },
    info: (message: string) => {
      state.toastInfo(message);
    },
    success: vi.fn(),
    custom: vi.fn(),
  },
}));
vi.mock("@/hooks/useWatchAlerts", () => ({
  useWatchAlerts: () => ({
    afterWatch: state.afterWatch,
    promptProps: {
      open: false,
      onOpenChange: vi.fn(),
      onAllow: vi.fn(),
      description: "",
      allowLabel: "",
    },
  }),
}));

const NOW = Date.now();
const HOUR = 3_600_000;

const seller = {
  publicName: "Wolmaransstad Boerdery",
  slug: "wolmaransstad-boerdery",
  location: "Wolmaransstad",
  province: "north_west",
  sellerLabel: "Dealer",
  soldCount: 12,
  soldCountCapped: false,
  memberSince: Date.UTC(2025, 10, 5),
  bio: "Tractors and implements from our own farm.",
  isOwn: false,
  reviews: null,
};

/**
 * A current lot as the public summary returns it.
 *
 * @param n - Lot number
 * @param auctionId - Its sale
 * @returns The lot
 */
function lot(n: number, auctionId = "sale1") {
  return {
    _id: `lot${String(n)}`,
    make: "John Deere",
    model: `Model ${String(n)}`,
    title: `Lot ${String(n)}`,
    year: 2016,
    operatingHours: 0,
    location: "Wolmaransstad",
    lotNumber: n,
    startingPrice: 100_000,
    currentPrice: 100_000,
    reserveState: "applies",
    status: "assigned",
    auctionId,
    auctionEndTime: NOW + 51 * HOUR,
    images: { front: `https://img/${String(n)}.jpg`, additional: [] },
  };
}

const sale = {
  auctionId: "sale1",
  title: "Year End Auction",
  endTime: NOW + 51 * HOUR,
  lotCount: 3,
  capped: false,
};
const soldRows = Array.from({ length: 5 }, (_, i) => ({
  lotId: `sold${String(i)}`,
  title: `Sold machine ${String(i)}`,
  image: null,
  soldPrice: 50_000 + i,
  soldAt: Date.UTC(2026, 9, 27, 9),
}));

/**
 * Registers what the page's queries answer.
 *
 * @param over - Overrides
 * @param over.seller - Seller fields to replace
 * @param over.lots - The lots answer to replace
 */
function seed(over: { seller?: Record<string, unknown>; lots?: unknown } = {}) {
  setQuery(api.sellers.getSellerPage, {
    kind: "ok",
    seller: { ...seller, ...over.seller },
  });
  setQuery(
    api.sellers.getSellerPageLots,
    over.lots ?? {
      current: [lot(1), lot(2), lot(3)],
      currentSales: [sale],
      sold: soldRows,
      soldTotal: 12,
      soldTotalCapped: false,
    }
  );
  setQuery(api.watchlist.getWatchedLotIds, ["lot2"]);
}

/**
 * Shows the current URL.
 *
 * @returns A test id with the path
 */
function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

/**
 * Renders the page at its route.
 *
 * @param slug - The slug in the URL
 * @returns The render result
 */
function renderPage(slug = "wolmaransstad-boerdery") {
  return render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[`/sellers/${slug}`]}>
        <Routes>
          <Route path="/sellers/:slug" element={<SellerPage />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </HelmetProvider>
  );
}

beforeEach(() => {
  resetConvexState();
  state.authed = true;
  state.loading = false;
  state.reviews = [];
  state.reviewStatus = "Exhausted";
  state.loadMore.mockReset();
  state.toastError.mockReset();
  state.toastInfo.mockReset();
  state.afterWatch.mockReset().mockResolvedValue("Saved");
});

describe("SellerPage states", () => {
  it("shows a skeleton while the seller loads", () => {
    renderPage();
    expect(
      screen.getByRole("status", { name: "Loading seller" })
    ).toBeInTheDocument();
  });

  it("shows Not Found for an unknown slug", () => {
    setQuery(api.sellers.getSellerPage, { kind: "not_found" });
    renderPage("nobody");
    expect(screen.getByText("Page Not Found")).toBeInTheDocument();
  });

  it("replaces the URL when the slug has been renamed", async () => {
    setQuery(api.sellers.getSellerPage, {
      kind: "redirect",
      slug: "new-name",
    });
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={["/sellers/old-name"]}>
          <Routes>
            <Route path="/sellers/:slug" element={<SellerPage />} />
          </Routes>
          <Where />
        </MemoryRouter>
      </HelmetProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/sellers/new-name"
      );
    });
  });
});

describe("SellerPage content", () => {
  it("shows the header, current sale, sold, and About in order", () => {
    seed();
    renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: "Wolmaransstad Boerdery" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Wolmaransstad, North West", { exact: false })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Wolmaransstad, North West · Dealer")
    ).toBeInTheDocument();
    expect(screen.queryByText(/VAT/)).toBeNull();
    expect(screen.getByText("12 sold · since Nov 2025")).toBeInTheDocument();

    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual(["In the current sale", "Sold", "About"]);
    expect(
      screen.getByText(/Year End Auction · Closes in 2d/)
    ).toBeInTheDocument();
    expect(
      screen.getByText("Tractors and implements from our own farm.")
    ).toBeInTheDocument();
  });

  it("links 'View all' to the sale when every lot is in it", () => {
    seed();
    renderPage();
    expect(
      screen.getByRole("link", { name: /View all 3 lots/ })
    ).toHaveAttribute("href", "/auctions/sale1");
  });

  it("groups lots by sale, each with its own line and link, soonest first", () => {
    const second = {
      auctionId: "sale2",
      title: "Autumn Auction",
      endTime: NOW + 75 * HOUR,
      lotCount: 5,
      capped: false,
    };
    seed({
      lots: {
        current: [lot(1), lot(2), lot(3), lot(7, "sale2"), lot(8, "sale2")],
        currentSales: [sale, second],
        sold: [],
        soldTotal: 0,
      },
    });
    renderPage();
    expect(
      screen.getByRole("heading", { level: 2, name: "In current sales" })
    ).toBeInTheDocument();
    const lines = screen.getAllByText(/Auction · Closes in/);
    expect(lines.map((l) => l.textContent)).toEqual([
      expect.stringContaining("Year End Auction · Closes in 2d"),
      expect.stringContaining("Autumn Auction · Closes in 3d"),
    ]);
    expect(
      screen.getByRole("link", { name: "View all 3 lots" })
    ).toHaveAttribute("href", "/auctions/sale1");
    expect(
      screen.getByRole("link", { name: "View all 5 lots" })
    ).toHaveAttribute("href", "/auctions/sale2");
    // Each sale shows its own cards: 3 + 2.
    expect(screen.getAllByRole("article")).toHaveLength(5);
  });

  it("uses 'In the current sale' for one sale", () => {
    seed();
    renderPage();
    expect(
      screen.getByRole("heading", { level: 2, name: "In the current sale" })
    ).toBeInTheDocument();
  });

  it("says 'See the sale' with no count when a sale was capped", () => {
    seed({
      lots: {
        current: [lot(1), lot(2)],
        currentSales: [{ ...sale, lotCount: 24, capped: true }],
        sold: [],
        soldTotal: 0,
      },
    });
    renderPage();
    expect(screen.getByRole("link", { name: "See the sale" })).toHaveAttribute(
      "href",
      "/auctions/sale1"
    );
    expect(screen.queryByText(/View all/)).toBeNull();
  });

  it("puts Sold first when nothing is in a sale", () => {
    seed({
      seller: {
        sellerLabel: "Private seller",
        publicName: "Hennie V.",
        bio: null,
      },
      lots: { current: [], currentSales: [], sold: soldRows, soldTotal: 5 },
    });
    renderPage();
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual(["Sold"]);
    expect(screen.getByText("No lots in a sale right now")).toBeInTheDocument();
    expect(screen.getByText(/Private seller/)).toBeInTheDocument();
    expect(screen.queryByText(/VAT/)).toBeNull();
  });

  it("shows no Sold section or count when the server sends no sold lots", () => {
    seed({
      seller: { soldCount: 0 },
      lots: {
        current: [lot(1)],
        currentSales: [{ ...sale, lotCount: 1 }],
        sold: [],
        soldTotal: 0,
      },
    });
    renderPage();
    expect(screen.queryByRole("heading", { name: "Sold" })).toBeNull();
    expect(screen.queryByText(/\d+ sold/)).toBeNull();
    expect(screen.queryByText("No lots in a sale right now")).toBeNull();
    expect(screen.queryByText("See current auctions")).toBeNull();
  });

  it("points to the auctions when there are no lots to list", () => {
    seed({
      seller: { soldCount: 0 },
      lots: { current: [], currentSales: [], sold: [], soldTotal: 0 },
    });
    renderPage();
    expect(screen.getByText("No lots in a sale right now")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "See current auctions" })
    ).toHaveAttribute("href", "/auctions");
    expect(screen.queryByRole("heading", { name: "Sold" })).toBeNull();
  });

  it("shows three sold lots, then all on 'Show all'", () => {
    seed();
    renderPage();
    const links = () =>
      screen
        .getAllByRole("link")
        .filter((a) => a.getAttribute("href")?.startsWith("/auction/sold"));
    expect(links()).toHaveLength(3);
    expect(screen.getByText(/Sold R 50 000 · Tue 27 Oct/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all 5" }));
    expect(links()).toHaveLength(5);
  });

  it("keeps the user id out of the DOM and every link", () => {
    seed();
    const { container } = renderPage();
    expect(container.innerHTML).not.toMatch(/user_|clerk/i);
    for (const a of container.querySelectorAll("a")) {
      expect(a.getAttribute("href")).toMatch(/^\/(auction|auctions)\//);
    }
  });

  it("does not offer 'View all' for a single lot", () => {
    seed({
      lots: {
        current: [lot(1)],
        currentSales: [{ ...sale, lotCount: 1 }],
        sold: [],
        soldTotal: 0,
      },
    });
    renderPage();
    expect(screen.queryByText(/View all/)).toBeNull();
  });

  it("acknowledges a heart tap while sign-in is still loading", () => {
    document.cookie = "__client_uat=123; path=/";
    state.authed = false;
    state.loading = true;
    seed();
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /^Watch lot 1/ })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Report this seller" }));
    expect(state.toastInfo).toHaveBeenCalledWith("Checking sign-in...");
    expect(screen.getByTestId("where")).toHaveTextContent(
      "/sellers/wolmaransstad-boerdery"
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    document.cookie = "__client_uat=; path=/; max-age=0";
  });

  it("hides About when there is no approved bio", () => {
    seed({ seller: { bio: null } });
    renderPage();
    expect(screen.queryByRole("heading", { name: "About" })).toBeNull();
  });

  it("closes the header box on desktop when there is no About below it", () => {
    seed({ seller: { bio: null } });
    renderPage();
    const box = screen.getByRole("banner").parentElement;
    expect(box).toHaveClass("lg:rounded-md", "lg:border");
    expect(box).not.toHaveClass("lg:border-b-0");
  });

  it("shows no private data: no message button, no verification, no seller type", () => {
    seed();
    renderPage();
    expect(screen.queryByText(/message/i)).toBeNull();
    expect(screen.queryByText(/verified/i)).toBeNull();
    expect(screen.queryByText(/inspected/i)).toBeNull();
  });
});

describe("SellerPage reviews", () => {
  it("shows reviews between Sold and About when the server returns them", () => {
    seed({ seller: { reviews: { avgRating: 4.8, count: 5 } } });
    state.reviews = [
      {
        rating: 5,
        comment: "Machine as described.",
        createdAt: Date.UTC(2026, 9, 10),
        reviewerFirstName: "Pieter",
      },
    ];
    state.reviewStatus = "CanLoadMore";
    renderPage();
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual([
      "In the current sale",
      "Sold",
      "Reviews",
      "About",
    ]);
    expect(screen.getByText("4.8")).toBeInTheDocument();
    expect(screen.getByText(/5 reviews/)).toBeInTheDocument();
    expect(screen.getByText("Pieter")).toBeInTheDocument();
    expect(screen.getByText("Oct 2026")).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole("region", { name: "Reviews" })).getByRole(
        "button",
        { name: "Show all 5" }
      )
    );
    expect(state.loadMore).toHaveBeenCalledWith(50);
  });

  it("hides 'Show all' once everything is loaded", () => {
    seed({ seller: { reviews: { avgRating: 4.8, count: 3 } } });
    state.reviews = [
      { rating: 5, createdAt: 1, reviewerFirstName: "A" },
      { rating: 5, createdAt: 2, reviewerFirstName: "B" },
      {
        rating: 4,
        createdAt: 3,
        reviewerFirstName: "C",
        response: { text: "Thanks!", createdAt: 4 },
      },
    ];
    renderPage();
    expect(screen.queryByRole("button", { name: "Show all 3" })).toBeNull();
    const rows = within(
      screen.getByRole("region", { name: "Reviews" })
    ).getAllByRole("listitem");
    expect(rows.at(-1)).toHaveClass("last:border-b-0");
    expect(screen.getByText("Seller replied: Thanks!")).toBeInTheDocument();
  });
});

describe("SellerPage watching", () => {
  it("requests hearts only for current cards that remain open", () => {
    seed({
      lots: {
        current: [lot(1), { ...lot(2), auctionEndTime: NOW - 1 }],
        currentSales: [sale],
        sold: [],
        soldTotal: 0,
        soldTotalCapped: false,
      },
    });
    renderPage();
    expect(state.watchIds).toHaveBeenLastCalledWith(["lot1"]);
    expect(screen.queryByRole("button", { name: /^Watch lot 2/ })).toBeNull();
  });
  it("ignores a duplicate toggle until the first completes", async () => {
    seed();
    let finish: (value: boolean) => void = () => undefined;
    const toggle = mutationMock(api.watchlist.toggleWatchlist);
    toggle.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    renderPage();
    const button = screen.getByRole("button", { name: /^Watch lot 1/ });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledTimes(1);
    finish(false);
    await waitFor(() => {
      expect(toggle).toHaveBeenCalledTimes(1);
    });
  });
  it("fills the heart of a watched lot", () => {
    seed();
    renderPage();
    expect(
      screen.getByRole("button", { name: /^Watching lot 2/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Watch lot 1/ })
    ).toBeInTheDocument();
  });

  it("toggles a watch and confirms it", async () => {
    seed();
    mutationMock(api.watchlist.toggleWatchlist).mockResolvedValue(true);
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /^Watch lot 1/ })[0]);
    await waitFor(() => {
      expect(state.afterWatch).toHaveBeenCalled();
    });
    expect(mutationMock(api.watchlist.toggleWatchlist)).toHaveBeenCalledWith({
      lotId: "lot1",
      viewerId: "user1",
    });
  });

  it("sends a signed-out visitor to sign in, then back here", () => {
    state.authed = false;
    seed();
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /^Watch lot 1/ })[0]);
    expect(state.toastInfo).toHaveBeenCalled();
    expect(screen.getByTestId("where")).toHaveTextContent(
      `/login?callbackUrl=${encodeURIComponent("/sellers/wolmaransstad-boerdery")}`
    );
  });

  it("shows a toast when the watch fails", async () => {
    seed();
    mutationMock(api.watchlist.toggleWatchlist).mockRejectedValue(
      new Error("nope")
    );
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /^Watch lot 1/ })[0]);
    await waitFor(() => {
      expect(state.toastError).toHaveBeenCalledWith(
        "Failed to update watchlist"
      );
    });
  });
});

describe("SellerPage report", () => {
  it("hides the flag on your own page", () => {
    seed({ seller: { isOwn: true } });
    renderPage();
    expect(
      screen.queryByRole("button", { name: "Report this seller" })
    ).toBeNull();
  });

  it("sends a signed-out visitor to sign in", () => {
    state.authed = false;
    seed();
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Report this seller" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("where")).toHaveTextContent(
      `/login?callbackUrl=${encodeURIComponent("/sellers/wolmaransstad-boerdery")}`
    );
  });

  it("sends the report and closes the sheet", async () => {
    seed();
    mutationMock(api.profileFlags.reportSellerBySlug).mockResolvedValue({
      success: true,
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Report this seller" }));
    fireEvent.click(screen.getByRole("radio", { name: "Suspected fraud" }));
    fireEvent.change(screen.getByLabelText("Tell us more (optional)"), {
      target: { value: "Odd photos" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => {
      expect(
        mutationMock(api.profileFlags.reportSellerBySlug)
      ).toHaveBeenCalledWith({
        slug: "wolmaransstad-boerdery",
        reason: "suspected_fraud",
        details: "Odd photos",
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("shows the server error as a toast and keeps the sheet open", async () => {
    seed();
    mutationMock(api.profileFlags.reportSellerBySlug).mockRejectedValue(
      new Error("You already reported this seller.")
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Report this seller" }));
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => {
      expect(state.toastError).toHaveBeenCalledWith(
        "You already reported this seller."
      );
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("SellerPage sold count cap", () => {
  it("shows 1000+ when the sold count was capped", () => {
    seed({ seller: { soldCount: 1000, soldCountCapped: true } });
    renderPage();
    expect(screen.getByText("1000+ sold · since Nov 2025")).toBeInTheDocument();
  });
});
