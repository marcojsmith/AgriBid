import {
  render as rtlRender,
  screen,
  fireEvent,
  type RenderResult,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";

import { HomeLotGrid, type HomeGridLot } from "./HomeLotGrid";

/**
 * Renders inside a router, which the card's link needs.
 *
 * @param ui - The element
 * @returns The render result
 */
const render = (ui: React.ReactElement): RenderResult =>
  rtlRender(ui, { wrapper: MemoryRouter });

const NOW = 1_000_000;
const lot = (over: Partial<HomeGridLot> = {}): HomeGridLot => ({
  _id: "l1",
  title: "New Holland T6070",
  make: "New Holland",
  model: "T6070",
  year: 2016,
  operatingHours: 4850,
  location: "Malmesbury",
  lotNumber: 3,
  startingPrice: 400_000,
  currentPrice: 400_000,
  reserveState: "applies",
  watchers: 8,
  bids: 0,
  effectiveEndTime: NOW + 3 * 3_600_000,
  ...over,
});

const renderGrid = (
  lots: HomeGridLot[],
  extra: Partial<React.ComponentProps<typeof HomeLotGrid>> = {}
) =>
  render(
    <HomeLotGrid
      lots={lots}
      watchedIds={new Set()}
      onToggleWatch={() => undefined}
      showCloses={false}
      now={NOW}
      {...extra}
    />
  );

describe("HomeLotGrid", () => {
  it("strip layout swipes on phones with the next card peeking and fills four columns from lg", () => {
    renderGrid([lot(), lot({ _id: "l2" })], { layout: "strip" });
    const list = screen.getByRole("list");
    expect(list).toHaveClass(
      "flex",
      "overflow-x-auto",
      "snap-x",
      "lg:grid-cols-4"
    );
    expect(list).not.toHaveClass("grid-cols-2");
    expect(screen.getAllByRole("listitem")[0]).toHaveClass(
      "w-[46%]",
      "snap-start"
    );
  });

  it("grid layout stays two columns on phones", () => {
    renderGrid([lot()]);
    expect(screen.getByRole("list")).toHaveClass("grid-cols-2");
  });

  it("shows the lot chip, specs, opening bid and watchers for a lot with no bids", () => {
    renderGrid([lot()]);
    expect(screen.getByText("Lot 3")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "New Holland T6070" })
    ).toHaveAttribute("href", "/auction/l1");
    expect(screen.getByText(/2016 · 4 850 hrs/)).toBeVisible();
    expect(screen.getByText("Malmesbury", { exact: false })).toBeVisible();
    expect(screen.getByText("Opening bid")).toBeVisible();
    expect(screen.getByText("R 400 000")).toBeVisible();
    expect(screen.getByText("8 watching")).toBeVisible();
    expect(screen.getByText("Reserve applies")).toBeVisible();
  });

  it("shows the current bid, bid count and reserve result once there are bids", () => {
    renderGrid([
      lot({ bids: 3, currentPrice: 450_000, reserveState: "not_met" }),
      lot({
        _id: "l2",
        bids: 2,
        currentPrice: 900_000,
        reserveState: "met",
      }),
    ]);
    expect(screen.getAllByText("Current bid")).toHaveLength(2);
    expect(screen.getByText("3 bids")).toBeVisible();
    expect(screen.getByText("Reserve not met")).toBeVisible();
    expect(screen.getByText("Reserve met")).toBeVisible();
  });

  it("shows No reserve and falls back to a dash for a missing lot number", () => {
    renderGrid([lot({ reserveState: "none", lotNumber: undefined })]);
    expect(screen.getByText("No reserve")).toBeVisible();
    expect(screen.getByText("Lot –")).toBeVisible();
  });

  it("shows Closes in only when asked and the lot is still open", () => {
    const { rerender } = renderGrid([lot()], { showCloses: true });
    expect(screen.getByText(/Closes in 3h 0m/)).toBeVisible();
    rerender(
      <HomeLotGrid
        lots={[lot({ effectiveEndTime: NOW - 1 })]}
        watchedIds={new Set()}
        onToggleWatch={() => undefined}
        showCloses
        now={NOW}
      />
    );
    expect(screen.queryByText(/Closes in/)).toBeNull();
  });

  it("toggles the heart for the lot and reflects watched lots", () => {
    const onToggleWatch = vi.fn();
    renderGrid([lot()], { onToggleWatch, watchedIds: new Set(["l1"]) });
    const heart = screen.getByRole("button", { name: /Watching lot 3/ });
    expect(heart).toHaveAttribute("data-watching", "true");
    fireEvent.click(heart);
    expect(onToggleWatch).toHaveBeenCalledWith("l1");
  });

  it("shows final outcomes with the sold price and bids, and no heart or reserve", () => {
    renderGrid([
      lot({ _id: "s", status: "sold", bids: 9, currentPrice: 52_000 }),
      lot({ _id: "n", status: "unsold", bids: 4, currentPrice: 24_000 }),
      lot({
        _id: "c",
        status: "under_consideration",
        bids: 14,
        currentPrice: 138_000,
      }),
    ]);
    expect(screen.getByText("Sold for")).toBeVisible();
    expect(screen.getByText("R 52 000")).toBeVisible();
    expect(screen.getByText("9 bids")).toBeVisible();
    expect(screen.getByText("Highest bid")).toBeVisible();
    expect(screen.getByText("Top bid")).toBeVisible();
    expect(screen.getByText("Under consideration")).toBeVisible();
    expect(screen.queryByText("Reserve applies")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /watch/i })
    ).not.toBeInTheDocument();
  });

  it("shows Not sold with no price or bid count for a lot that closed with no bids", () => {
    renderGrid([
      lot({
        status: "unsold",
        bids: 0,
        startingPrice: 60_000,
        currentPrice: 60_000,
      }),
    ]);
    expect(screen.getByText("Not sold")).toBeVisible();
    expect(screen.queryByText("Highest bid")).toBeNull();
    expect(screen.queryByText("R 60 000")).toBeNull();
    expect(screen.queryByText(/bids?$/)).toBeNull();
  });
});

describe("HomeLotGrid closing state", () => {
  it("marks a lot whose time has passed as closed, not open for bids", () => {
    renderGrid([
      lot({ bids: 2, currentPrice: 450_000, effectiveEndTime: NOW }),
    ]);
    expect(screen.getByText("Closed")).toBeVisible();
    expect(screen.getByText("Highest bid")).toBeVisible();
    expect(screen.queryByText("Current bid")).toBeNull();
    expect(screen.queryByText("Reserve applies")).toBeNull();
    expect(screen.queryByRole("button", { name: /Watch lot/ })).toBeNull();
  });

  it("shows no price for a closed lot nobody bid on", () => {
    renderGrid([lot({ effectiveEndTime: NOW - 1 })]);
    expect(screen.getByText("Closed")).toBeVisible();
    expect(screen.queryByText("R 400 000")).toBeNull();
  });

  it("says when an unopened lot opens instead of when it closes", () => {
    renderGrid(
      [
        lot({
          opensAt: Date.UTC(2027, 0, 5, 8),
          effectiveEndTime: Date.UTC(2027, 0, 9),
        }),
      ],
      {
        showCloses: true,
        now: Date.UTC(2027, 0, 1),
      }
    );
    expect(screen.getByText(/Opens .*5 Jan/)).toBeVisible();
    expect(screen.queryByText(/Closes in/)).toBeNull();
    expect(screen.getByText("Opening bid")).toBeVisible();
  });
});

describe("HomeLotGrid photo copies", () => {
  const leadImageCard = { small: "/s.webp", large: "/l.webp" };
  const withCard = () => lot({ leadImageUrl: "/o.jpg", leadImageCard });

  it("sizes the copies for the grid", () => {
    const { container } = renderGrid([withCard()]);
    const img = container.querySelector("img");
    expect(img).toHaveAttribute("srcset", "/s.webp 320w, /l.webp 640w");
    expect(img).toHaveAttribute(
      "sizes",
      "(min-width: 1200px) 376px, (min-width: 768px) 33vw, 50vw"
    );
  });

  it("sizes them for the swipeable strip", () => {
    const { container } = renderGrid([withCard()], { layout: "strip" });
    expect(container.querySelector("img")).toHaveAttribute(
      "sizes",
      "(min-width: 1200px) 280px, (min-width: 1024px) 25vw, 46vw"
    );
  });
});
