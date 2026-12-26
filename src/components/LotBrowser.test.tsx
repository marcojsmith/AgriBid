import { render, screen, fireEvent, act, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { BrowserRouter, useSearchParams } from "react-router-dom";
import { useQuery, usePaginatedQuery, useMutation } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";

import { useSession } from "@/lib/auth-client";

import { LotBrowser, type LotBrowserProps } from "./LotBrowser";

vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
  usePaginatedQuery: vi.fn(),
  useMutation: vi.fn(() => vi.fn()),
}));

vi.mock("@/lib/auth-client", () => ({
  useSession: vi.fn(),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useSearchParams: vi.fn(() => [new URLSearchParams(), vi.fn()]),
  };
});

// Mock FilterSidebar to keep it simple
vi.mock("@/components/FilterSidebar", () => ({
  FilterSidebar: ({
    onClose,
    "data-testid": testid = "filter-sidebar",
  }: {
    onClose?: () => void;
    "data-testid"?: string;
  }) => (
    <div data-testid={testid}>
      Filter Sidebar
      {onClose && <button onClick={onClose}>Close Sidebar</button>}
    </div>
  ),
}));

const watch = vi.hoisted(() => ({ toggle: vi.fn(), ids: vi.fn() }));

vi.mock("@/hooks/useCardWatch", () => ({
  useCardWatch: (signInHref: string, ids: string[]) => (
    watch.ids(ids),
    {
      watchedIds: new Set(["2"]),
      toggleWatch: (id: string) => {
        watch.toggle(id, signInHref);
      },
      promptProps: {
        open: false,
        onOpenChange: vi.fn(),
        onAllow: vi.fn(),
        description: "",
        allowLabel: "",
      },
    }
  ),
}));

const branding = vi.hoisted<{ value: unknown }>(() => ({ value: undefined }));
vi.mock("@/hooks/useBranding", () => ({
  useBranding: () => branding.value,
}));

// Mock LoadingIndicator
vi.mock("@/components/LoadingIndicator", () => ({
  LoadingPage: ({ message }: { message: string }) => <div>{message}</div>,
  LoadingIndicator: () => <div data-testid="loading-indicator">Spinner</div>,
}));

describe("LotBrowser", () => {
  const HOUR = 3_600_000;

  /**
   * A result row as `getActiveLots` returns it.
   *
   * @param id - Lot id
   * @param over - Fields to override
   * @returns The row
   */
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    _id: id,
    title: `Auction ${id}`,
    make: "Other",
    model: "",
    year: 2016,
    operatingHours: 4850,
    location: "Malmesbury",
    lotNumber: Number(id),
    startingPrice: 400_000,
    currentPrice: 400_000,
    reserveState: "applies",
    status: "assigned",
    bids: 0,
    watchers: 8,
    auctionStatus: "published",
    auctionStartTime: Date.now() - HOUR,
    auctionEndTime: Date.now() + 3 * HOUR,
    ...over,
  });

  const cards = () => screen.queryAllByRole("article");

  const mockAuctions = [row("1"), row("2")];

  beforeEach(() => {
    vi.clearAllMocks();
    branding.value = undefined;
    (useSession as Mock).mockReturnValue({ isPending: false });
    (useQuery as Mock).mockReturnValue(["1"]); // Watched ID 1
    (usePaginatedQuery as Mock).mockReturnValue({
      results: mockAuctions,
      status: "Exhausted",
      loadMore: vi.fn(),
    });

    // Default desktop matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    (useSearchParams as Mock).mockReturnValue([new URLSearchParams(), vi.fn()]);
  });

  const renderLotBrowser = (props: LotBrowserProps = {}) => {
    return render(
      <BrowserRouter>
        <LotBrowser {...props} />
      </BrowserRouter>
    );
  };

  it("renders active lots by default", () => {
    renderLotBrowser();
    expect(screen.getByText(/Active lots/i)).toBeInTheDocument();
    expect(cards()).toHaveLength(2);
  });

  it("subscribes only to cards with visible hearts", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("status=all"),
      vi.fn(),
    ]);
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [
        row("1"),
        row("2", { status: "sold" }),
        row("3", { auctionEndTime: Date.now() - HOUR }),
      ],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
    renderLotBrowser();
    expect(watch.ids).toHaveBeenLastCalledWith(["1"]);
  });

  it("includes newly loaded open cards without including closed cards", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("status=all"),
      vi.fn(),
    ]);
    const loadMore = vi.fn();
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [row("1")],
      status: "CanLoadMore",
      loadMore,
    });
    const view = renderLotBrowser();
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [row("1"), row("2"), row("3", { status: "sold" })],
      status: "Exhausted",
      loadMore,
    });
    view.rerender(
      <BrowserRouter>
        <LotBrowser />
      </BrowserRouter>
    );
    expect(watch.ids).toHaveBeenLastCalledWith(["1", "2"]);
  });

  it("renders loading state", () => {
    (useSession as Mock).mockReturnValue({ isPending: true });
    renderLotBrowser();
    expect(screen.getByText(/Loading/i)).toBeInTheDocument();
  });

  it("renders empty state when no auctions found", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [],
      status: "Exhausted",
      loadMore: vi.fn(),
    });

    renderLotBrowser();
    expect(screen.getByText(/No lots match/i)).toBeInTheDocument();
    expect(
      screen.getByText(/just opened can take a minute/)
    ).toBeInTheDocument();
  });

  it("leaves the just-opened hint off an empty search", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("q=tractor"),
      vi.fn(),
    ]);
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [],
      status: "Exhausted",
      loadMore: vi.fn(),
    });

    renderLotBrowser();
    expect(screen.getByText(/No lots found matching/)).toBeInTheDocument();
    expect(screen.queryByText(/just opened can take a minute/)).toBeNull();
  });

  it("toggles desktop sidebar", () => {
    renderLotBrowser();
    expect(screen.getByText(/Show Filters/i)).toBeInTheDocument();

    const showFiltersBtn = screen.getByText(/Show Filters/i);
    fireEvent.click(showFiltersBtn);

    const desktopSidebar = screen.getByTestId("desktop-sidebar");
    expect(within(desktopSidebar).getByTestId("filter-sidebar")).toBeVisible();
    expect(screen.getByText(/Hide Filters/i)).toBeInTheDocument();
  });

  it("renders search results header and clear link", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("q=tractor"),
      vi.fn(),
    ]);
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [row("3", { title: "Tractor X" })],
      status: "Exhausted",
      loadMore: vi.fn(),
    });

    renderLotBrowser();
    expect(screen.getByText(/Results for "tractor"/i)).toBeInTheDocument();
    expect(screen.getByText(/Clear search results/i)).toBeInTheDocument();
  });

  it("renders different status filters", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("status=closed"),
      vi.fn(),
    ]);
    renderLotBrowser();
    expect(screen.getByText(/Closed lots/i)).toBeInTheDocument();

    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("status=all"),
      vi.fn(),
    ]);
    renderLotBrowser();
    expect(screen.getByText(/All lots/i)).toBeInTheDocument();
  });

  it("renders removable filter chips when filters are active", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("make=John+Deere"),
      vi.fn(),
    ]);
    renderLotBrowser();
    expect(screen.getByTestId("active-filter-chips")).toBeInTheDocument();
    expect(screen.getByTestId("filter-chip-make")).toHaveTextContent(
      "Make: John Deere"
    );
  });

  it("does not render filter chips when no filters are active", () => {
    renderLotBrowser();
    expect(screen.queryByTestId("active-filter-chips")).not.toBeInTheDocument();
  });

  it("removes the make filter and preserves other params when its chip is dismissed", () => {
    const setSearchParams = vi.fn();
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("make=John+Deere&q=tractor"),
      setSearchParams,
    ]);
    renderLotBrowser();
    fireEvent.click(screen.getByTestId("filter-chip-make"));

    const calledWith = setSearchParams.mock.calls[0][0] as URLSearchParams;
    expect(calledWith.has("make")).toBe(false);
    expect(calledWith.get("q")).toBe("tractor");
  });

  it("renders a combined year chip and removes both year params on dismissal", () => {
    const setSearchParams = vi.fn();
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("minYear=2015&maxYear=2020&make=John+Deere"),
      setSearchParams,
    ]);
    renderLotBrowser();
    const chip = screen.getByTestId("filter-chip-year");
    expect(chip).toHaveTextContent("Year: 2015–2020");

    fireEvent.click(chip);
    const calledWith = setSearchParams.mock.calls[0][0] as URLSearchParams;
    expect(calledWith.has("minYear")).toBe(false);
    expect(calledWith.has("maxYear")).toBe(false);
    expect(calledWith.get("make")).toBe("John Deere");
  });

  it("renders a price chip and removes both price params on dismissal", () => {
    const setSearchParams = vi.fn();
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("minPrice=100000&maxPrice=500000"),
      setSearchParams,
    ]);
    renderLotBrowser();
    const chip = screen.getByTestId("filter-chip-price");
    expect(chip).toHaveTextContent(/100/);
    expect(chip).toHaveTextContent(/500/);

    fireEvent.click(chip);
    const calledWith = setSearchParams.mock.calls[0][0] as URLSearchParams;
    expect(calledWith.has("minPrice")).toBe(false);
    expect(calledWith.has("maxPrice")).toBe(false);
  });

  it("renders a max hours chip and removes it on dismissal", () => {
    const setSearchParams = vi.fn();
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("maxHours=1000"),
      setSearchParams,
    ]);
    renderLotBrowser();
    expect(screen.getByTestId("filter-chip-hours")).toHaveTextContent(
      "Max Hours: 1"
    );

    fireEvent.click(screen.getByTestId("filter-chip-hours"));
    const calledWith = setSearchParams.mock.calls[0][0] as URLSearchParams;
    expect(calledWith.has("maxHours")).toBe(false);
  });

  it("renders a min-only year chip with 'from' phrasing", () => {
    const setSearchParams = vi.fn();
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("minYear=2015"),
      setSearchParams,
    ]);
    renderLotBrowser();
    expect(screen.getByTestId("filter-chip-year")).toHaveTextContent(
      "Year: from 2015"
    );

    fireEvent.click(screen.getByTestId("filter-chip-year"));
    const calledWith = setSearchParams.mock.calls[0][0] as URLSearchParams;
    expect(calledWith.has("minYear")).toBe(false);
  });

  it("renders a max-only price chip with 'up to' phrasing", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("maxPrice=500000"),
      vi.fn(),
    ]);
    renderLotBrowser();
    expect(screen.getByTestId("filter-chip-price")).toHaveTextContent(
      "Price: up to"
    );
  });

  it("renders a status chip for non-active status and removes it on dismissal", () => {
    const setSearchParams = vi.fn();
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("status=closed"),
      setSearchParams,
    ]);
    renderLotBrowser();
    expect(screen.getByTestId("filter-chip-status")).toHaveTextContent(
      "Status: Closed"
    );

    fireEvent.click(screen.getByTestId("filter-chip-status"));
    const calledWith = setSearchParams.mock.calls[0][0] as URLSearchParams;
    expect(calledWith.has("status")).toBe(false);
  });

  it("does not render a status chip when status comes from saved preferences only", () => {
    (useSession as Mock).mockReturnValue({
      data: { user: { id: "u1" } },
      isPending: false,
    });
    // First useQuery call → preferences, second → watchedAuctionIds
    (useQuery as Mock)
      .mockReturnValueOnce({ defaultStatusFilter: "closed" })
      .mockReturnValueOnce(["1"]);
    (useSearchParams as Mock).mockReturnValue([new URLSearchParams(), vi.fn()]);

    renderLotBrowser();
    expect(screen.queryByTestId("filter-chip-status")).not.toBeInTheDocument();
    expect(screen.queryByTestId("active-filter-chips")).not.toBeInTheDocument();
  });

  it("shows mobile filter overlay", () => {
    // Mock mobile viewport
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(max-width: 768px)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    renderLotBrowser();
    const filterBtn = screen.getByLabelText(/Filters/i);
    fireEvent.click(filterBtn);

    const overlay = screen.getByTestId("mobile-filter-overlay");
    expect(within(overlay).getByTestId("filter-sidebar")).toBeVisible();

    // Click backdrop to close
    const backdrop = screen.getByLabelText(/Close filters/i);
    fireEvent.click(backdrop);
    expect(
      screen.queryByTestId("mobile-filter-overlay")
    ).not.toBeInTheDocument();
  });

  it("closes mobile filters via onClose prop", () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(max-width: 768px)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    renderLotBrowser();
    fireEvent.click(screen.getByLabelText(/Filters/i));

    const overlay = screen.getByTestId("mobile-filter-overlay");
    const closeBtn = within(overlay).getByText(/Close Sidebar/i);
    fireEvent.click(closeBtn);
    expect(
      screen.queryByTestId("mobile-filter-overlay")
    ).not.toBeInTheDocument();
  });

  it("renders load more button and status", () => {
    const mockLoadMore = vi.fn();
    (usePaginatedQuery as Mock).mockReturnValue({
      // A full first screen, so nothing loads by itself.
      results: Array.from({ length: 12 }, (_, i) => ({
        ...mockAuctions[0],
        _id: `full${String(i)}`,
      })),
      status: "CanLoadMore",
      loadMore: mockLoadMore,
    });

    renderLotBrowser();
    const loadMoreBtn = screen.getByText(/Load More Lots/i);
    fireEvent.click(loadMoreBtn);
    expect(mockLoadMore).toHaveBeenCalledWith(12);
  });

  it("renders loading more state", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: mockAuctions,
      status: "LoadingMore",
      loadMore: vi.fn(),
    });

    renderLotBrowser();
    expect(screen.getByTestId("loading-indicator")).toBeInTheDocument();
  });

  it("renders skeleton during first page load", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [],
      status: "LoadingFirstPage",
      loadMore: vi.fn(),
    });

    renderLotBrowser();
    expect(screen.getByTestId("lot-skeletons").children).toHaveLength(4);
  });

  it("renders clear search results link and clears it", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("q=tractor"),
      vi.fn(),
    ]);
    renderLotBrowser();

    const clearLink = screen.getByText(/Clear search results/i);
    expect(clearLink).toHaveAttribute("href", "/");
  });

  it("renders clear all filters link in empty state and clears it", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("make=John+Deere"),
      vi.fn(),
    ]);

    renderLotBrowser();
    const clearLink = screen.getByText(/Clear All Filters/i);
    expect(clearLink).toHaveAttribute("href", "/");
  });

  it("heads the all-lots view, and clearing its filters stays on it", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("lots=all&make=John+Deere"),
      vi.fn(),
    ]);
    renderLotBrowser();
    expect(
      screen.getByRole("heading", { level: 1, name: "All open lots" })
    ).toBeInTheDocument();
    expect(screen.getByText(/Clear All Filters/i)).toHaveAttribute(
      "href",
      "/?lots=all"
    );
  });

  it("filters by a category from the URL, with a chip to remove it", () => {
    const setSearchParams = vi.fn();
    (useQuery as Mock).mockImplementation(
      (ref: unknown, args: unknown): unknown => {
        if (args === "skip") return undefined;
        return getFunctionName(ref as FunctionReference<"query">).endsWith(
          "getCategories"
        )
          ? [{ _id: "c1", name: "Tractors" }]
          : [];
      }
    );
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("lots=all&category=c1"),
      setSearchParams,
    ]);
    renderLotBrowser();
    expect(usePaginatedQuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ categoryId: "c1" }) as unknown,
      expect.anything()
    );
    const chip = screen.getByTestId("filter-chip-category");
    expect(chip).toHaveTextContent("Category: Tractors");
    fireEvent.click(chip);
    const calledWith = setSearchParams.mock.calls[0][0] as URLSearchParams;
    expect(calledWith.toString()).toBe("lots=all");
  });

  it("offers selling only as a small link after the results", () => {
    renderLotBrowser();
    expect(screen.queryByRole("link", { name: "Sell" })).toBeNull();
    const link = screen.getByRole("link", { name: "Sell equipment" });
    expect(link).toHaveAttribute("href", "/sell");
    const list = screen.getAllByRole("article")[1];
    expect(
      list.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it.each(["lots=all", "lots=all&category=c1"])(
    "shows open lots on ?%s whatever status is saved",
    (query) => {
      (useSession as Mock).mockReturnValue({
        data: { user: { id: "u1" } },
        isPending: false,
      });
      (useQuery as Mock).mockImplementation(
        (ref: unknown, args: unknown): unknown => {
          if (args === "skip") return undefined;
          const name = getFunctionName(ref as FunctionReference<"query">);
          return name.endsWith("getMyPreferences")
            ? { defaultStatusFilter: "closed", defaultMake: "Case IH" }
            : [];
        }
      );
      (useSearchParams as Mock).mockReturnValue([
        new URLSearchParams(query),
        vi.fn(),
      ]);
      renderLotBrowser();
      expect(usePaginatedQuery).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ statusFilter: "active" }) as unknown,
        expect.anything()
      );
    }
  );

  it("treats an empty category as no filter", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("lots=all&category="),
      vi.fn(),
    ]);
    renderLotBrowser();
    expect(usePaginatedQuery).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ categoryId: undefined }) as unknown,
      expect.anything()
    );
    expect(screen.queryByTestId("filter-chip-category")).toBeNull();
  });

  it("asks for a valuation on WhatsApp when a number is set", () => {
    branding.value = { businessInfo: { whatsapp: "+27 82 555 0100" } };
    renderLotBrowser();
    expect(
      screen.getByRole("link", { name: "Get a free valuation" })
    ).toHaveAttribute("href", "https://wa.me/27825550100");
  });

  it("handles missing search query and filters gracefully", () => {
    (useSearchParams as Mock).mockReturnValue([new URLSearchParams(), vi.fn()]);
    renderLotBrowser();
    expect(screen.getByText(/Active lots/i)).toBeInTheDocument();
    expect(screen.queryByText(/Filters Applied/i)).not.toBeInTheDocument();
  });

  it("handles empty search and make strings as undefined", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("q=&make="),
      vi.fn(),
    ]);
    renderLotBrowser();
    expect(usePaginatedQuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        search: undefined,
        make: undefined,
      }),
      expect.anything()
    );
  });

  it("handles invalid numeric filter parameters", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("minYear=abc"),
      vi.fn(),
    ]);
    renderLotBrowser();
    expect(usePaginatedQuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        minYear: undefined,
      }),
      expect.anything()
    );
  });

  it("handles empty state with search query", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("q=tractor"),
      vi.fn(),
    ]);
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [],
      status: "Exhausted",
      loadMore: vi.fn(),
    });

    renderLotBrowser();
    expect(
      screen.getByText(/No lots found matching "tractor"/i)
    ).toBeInTheDocument();
  });

  it("marks only the lots present in the watched ids as watched", () => {
    renderLotBrowser();

    expect(
      screen.getByRole("button", { name: /^Watch lot 1/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Watching lot 2/ })
    ).toBeInTheDocument();
  });

  it("toggles the watch and returns a guest to these results", () => {
    window.history.pushState({}, "", "/?q=auction");
    renderLotBrowser();
    fireEvent.click(screen.getByRole("button", { name: /Watch lot 1/ }));
    expect(watch.toggle).toHaveBeenCalledWith(
      "1",
      "/login?callbackUrl=%2F%3Fq%3Dauction"
    );
    window.history.pushState({}, "", "/");
  });

  it("shows the shared lot card: link, facts, reserve, price and closing", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [
        row("1", { make: "John Deere", title: "Tractor" }),
        row("2", {
          title: "Tractor",
          year: 0,
          operatingHours: 0,
          bids: 3,
          currentPrice: 450_000,
          reserveState: "not_met",
          leadImageUrl: "https://img/lead.jpg",
        }),
      ],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
    renderLotBrowser();

    expect(
      screen.getByRole("link", { name: "John Deere Tractor" })
    ).toHaveAttribute("href", "/auction/1");
    expect(screen.getAllByText(/2016 · 4 850 hrs/)).toHaveLength(1);
    expect(screen.getByText("Opening bid")).toBeInTheDocument();
    expect(screen.getByText("8 watching")).toBeInTheDocument();
    expect(screen.getByText("Current bid")).toBeInTheDocument();
    expect(screen.getByText("R 450 000")).toBeInTheDocument();
    expect(screen.getByText("3 bids")).toBeInTheDocument();
    expect(screen.getByText("Reserve not met")).toBeInTheDocument();
    expect(screen.getAllByText(/Closes in/)).toHaveLength(2);
  });

  it("offers no way to bid from a result", () => {
    renderLotBrowser();
    expect(screen.queryByRole("button", { name: /Bid/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compact" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Detailed" })).toBeNull();
  });

  it("drops closed lots from Active results and shows the empty state", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [row("1", { auctionEndTime: Date.now() - 1 })],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
    renderLotBrowser();
    expect(cards()).toHaveLength(0);
    expect(screen.getByText(/No lots match/i)).toBeInTheDocument();
  });

  it.each([
    ["only closed lots", [row("1", { auctionEndTime: Date.now() - 1 })]],
    ["no lots at all", []],
    ["a short first screen", [row("1")]],
  ])("keeps loading past a page with %s", (_name, results) => {
    const loadMore = vi.fn();
    (usePaginatedQuery as Mock).mockReturnValue({
      results,
      status: "CanLoadMore",
      loadMore,
    });
    renderLotBrowser();
    expect(loadMore).toHaveBeenCalledWith(12);
    expect(screen.getByTestId("loading-indicator")).toBeInTheDocument();
    expect(screen.queryByText(/No lots match/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Load More Lots/i)).not.toBeInTheDocument();
  });

  it("leaves a full first screen to the Load more button", () => {
    const loadMore = vi.fn();
    (usePaginatedQuery as Mock).mockReturnValue({
      results: Array.from({ length: 12 }, (_, i) => row(String(i))),
      status: "CanLoadMore",
      loadMore,
    });
    renderLotBrowser();
    expect(loadMore).not.toHaveBeenCalled();
    expect(screen.getByText(/Load More Lots/i)).toBeInTheDocument();
  });

  it("shows a lot once when two pages both return it", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [row("1"), row("2"), row("1")],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
    renderLotBrowser();
    expect(cards()).toHaveLength(2);
  });

  it("keeps closed and upcoming lots in All results", () => {
    (useSearchParams as Mock).mockReturnValue([
      new URLSearchParams("status=all"),
      vi.fn(),
    ]);
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [
        row("1", { auctionEndTime: Date.now() - 1 }),
        row("2", { auctionStatus: "closed", extendedEndTime: undefined }),
        row("3", { auctionStartTime: Date.now() + HOUR }),
        row("4", { status: "sold", bids: 2 }),
      ],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
    renderLotBrowser();
    expect(cards()).toHaveLength(4);
    expect(screen.getAllByText("Closed")).toHaveLength(2);
    expect(screen.getByText("Sold for")).toBeInTheDocument();
    expect(screen.queryByText(/Closes in/)).toBeNull();
  });

  it("applies saved sidebarOpen preference on load", async () => {
    (useSession as Mock).mockReturnValue({
      data: { user: { id: "u1" } },
      isPending: false,
    });
    (useQuery as Mock)
      .mockReturnValueOnce({ viewMode: "detailed", sidebarOpen: true })
      .mockReturnValueOnce(["1"]);

    renderLotBrowser();

    await act(async () => {
      // intentional no-op: flush async preference-loading effects before asserting
    });

    expect(screen.getByText(/Hide Filters/i)).toBeInTheDocument();
  });

  it("applies the saved sidebar preference once, when it arrives", () => {
    let preferences: { sidebarOpen: boolean } | undefined;
    (useSession as Mock).mockReturnValue({
      data: { user: { id: "u1" } },
      isPending: false,
    });
    (useQuery as Mock).mockImplementation(() => preferences);
    const view = renderLotBrowser();
    const rerender = () => {
      view.rerender(
        <BrowserRouter>
          <LotBrowser />
        </BrowserRouter>
      );
    };

    // A toggle made before the preference loads is replaced by it.
    fireEvent.click(screen.getByText(/Show Filters/i));
    expect(screen.getByText(/Hide Filters/i)).toBeInTheDocument();
    preferences = { sidebarOpen: false };
    rerender();
    expect(screen.getByText(/Show Filters/i)).toBeInTheDocument();

    // Later preference updates leave the sidebar alone.
    preferences = { sidebarOpen: true };
    rerender();
    expect(screen.getByText(/Show Filters/i)).toBeInTheDocument();
  });

  it("fires updateMyPreferences when authenticated user toggles sidebar", () => {
    const mockMutate = vi.fn().mockResolvedValue(undefined);
    (useMutation as Mock).mockReturnValue(mockMutate);
    (useSession as Mock).mockReturnValue({
      data: { user: { id: "u1" } },
      isPending: false,
    });
    (useQuery as Mock).mockReturnValue(null);

    renderLotBrowser();
    fireEvent.click(screen.getByText(/Show Filters/i));

    expect(mockMutate).toHaveBeenCalledWith({ sidebarOpen: true });
  });

  it("renders the heading prop instead of the status-derived heading", () => {
    renderLotBrowser({ heading: "My Custom Heading" });
    expect(
      screen.getByRole("heading", { level: 1, name: "My Custom Heading" })
    ).toBeInTheDocument();
  });

  it("tightens the page gap on phones and tablets", () => {
    const { container } = renderLotBrowser();

    // The toolbar-to-grid gap only matters once the sidebar appears at `lg`.
    expect(container.firstElementChild).toHaveClass("gap-4", "lg:gap-8");
  });
});
