import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { usePaginatedQuery } from "convex/react";

import { expectNoA11yViolations } from "@/test/axe";
import { PAGINATION_LOAD_MORE_ITEMS } from "@/lib/constants";

import AuctionGallery from "./AuctionGallery";

vi.mock("convex/react", () => ({
  usePaginatedQuery: vi.fn(),
}));

vi.mock("convex/_generated/api", () => ({
  api: {
    auctions: {
      getPublishedAuctions: {
        name: "auctions:getPublishedAuctions",
      },
    },
  },
}));

/**
 * Adds the summary fields `getPublishedAuctions` returns to a minimal event.
 *
 * @param event - Event fields under test
 * @returns A full event for the card
 */
const gallery = (event: { endTime: number } & Record<string, unknown>) => ({
  leadImageUrls: [],
  location: null,
  fromPrice: null,
  lotCountCapped: false,
  effectiveEndTime: event.endTime,
  ...event,
});

describe("AuctionGallery Page", () => {
  const loadMore = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [],
      status: "Exhausted",
      loadMore,
    });
  });

  const renderPage = () =>
    render(
      <HelmetProvider>
        <MemoryRouter>
          <AuctionGallery />
        </MemoryRouter>
      </HelmetProvider>
    );

  it("renders a loading state while the first page is loading", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [],
      status: "LoadingFirstPage",
      loadMore,
    });
    renderPage();
    expect(screen.getByText(/Loading sales/i)).toBeInTheDocument();
  });

  it("renders an empty state when there are no published events", () => {
    renderPage();
    expect(
      screen.getByText(/No sales have been published yet/i)
    ).toBeInTheDocument();
  });

  it("renders event cards with title, window and lot count", async () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [
        gallery({
          _id: "a1",
          title: "Spring Sale",
          description: "Tractors and combines",
          bannerImageUrl: "https://cdn/banner.jpg",
          startTime: Date.now() - 1000,
          endTime: Date.now() + 100000,
          status: "published",
          lotCount: 3,
        }),
      ],
      status: "Exhausted",
      loadMore,
    });
    renderPage();
    expect(screen.getByText("Spring Sale")).toBeInTheDocument();
    expect(screen.getByText("Tractors and combines")).toBeInTheDocument();
    expect(screen.getByText("3 lots")).toBeInTheDocument();
    expect(screen.getByText("Closing soon")).toBeInTheDocument();
    await expectNoA11yViolations({ page: true });
  });

  it("does not show the Live badge for a closed event", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [
        gallery({
          _id: "a2",
          title: "Past Sale",
          bannerImageUrl: undefined,
          startTime: Date.now() - 100000,
          endTime: Date.now() - 1000,
          status: "closed",
          lotCount: 1,
        }),
      ],
      status: "Exhausted",
      loadMore,
    });
    renderPage();
    expect(screen.getByText("Past Sale")).toBeInTheDocument();
    expect(screen.queryByText("Live")).not.toBeInTheDocument();
  });

  it("links each card to its container detail page", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [
        gallery({
          _id: "a1",
          title: "Spring Sale",
          bannerImageUrl: undefined,
          startTime: Date.now() - 1000,
          endTime: Date.now() + 100000,
          status: "published",
          lotCount: 3,
        }),
      ],
      status: "Exhausted",
      loadMore,
    });
    renderPage();
    expect(screen.getByRole("link", { name: "Spring Sale" })).toHaveAttribute(
      "href",
      "/auctions/a1"
    );
  });

  it("subscribes with the paginated query hook and shows Load More when more pages exist", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [
        gallery({
          _id: "a1",
          title: "Spring Sale",
          bannerImageUrl: undefined,
          startTime: Date.now() - 1000,
          endTime: Date.now() + 100000,
          status: "published",
          lotCount: 3,
        }),
      ],
      status: "CanLoadMore",
      loadMore,
    });
    renderPage();

    expect(usePaginatedQuery).toHaveBeenCalledWith(
      expect.anything(),
      {},
      { initialNumItems: 12 }
    );
    fireEvent.click(screen.getByRole("button", { name: /Load More Sales/i }));
    expect(loadMore).toHaveBeenCalledWith(PAGINATION_LOAD_MORE_ITEMS);
  });

  it("hides the Load More button when all pages are loaded", () => {
    renderPage();
    expect(
      screen.queryByRole("button", { name: /Load More Sales/i })
    ).not.toBeInTheDocument();
  });

  it("leaves horizontal spacing to the layout so cards align with other pages", () => {
    renderPage();

    // The page root wraps the heading block; it must add no horizontal padding
    // of its own on top of the layout's `px-4 md:px-8`.
    const pageRoot = screen.getByRole("heading", {
      level: 1,
      name: /Sales/i,
    }).parentElement?.parentElement;

    expect(pageRoot).not.toBeNull();
    expect(pageRoot?.className ?? "").not.toMatch(/(^|\s)px-/);
    expect(pageRoot).toHaveClass("max-w-6xl", "mx-auto");
  });

  it("tightens the page wrapper and card grid on phones", () => {
    (usePaginatedQuery as Mock).mockReturnValue({
      results: [
        gallery({
          _id: "a1",
          title: "Spring Sale",
          description: "Tractors and combines",
          bannerImageUrl: "https://cdn/banner.jpg",
          startTime: Date.now() - 1000,
          endTime: Date.now() + 100000,
          status: "published",
          lotCount: 3,
        }),
      ],
      status: "Exhausted",
      loadMore,
    });
    const { container } = renderPage();

    // A flat `py-10`/`gap-6` wasted ~90px of a 375px viewport before the
    // first card was even visible.
    expect(container.querySelector(".max-w-6xl")).toHaveClass(
      "py-6",
      "sm:py-10"
    );
    expect(container.querySelector(".grid")).toHaveClass("gap-4", "sm:gap-6");
  });
});
