import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { EventMosaic } from "./EventMosaic";

describe("EventMosaic", () => {
  const photo = (n: number) => ({
    src: `/p${String(n)}.jpg`,
    alt: `Photo ${String(n)}`,
  });

  it("falls back to the empty state with no photos", () => {
    render(<EventMosaic photos={[]} emptyAlt="No photos for this sale" />);
    expect(
      screen.getByRole("img", { name: "No photos for this sale" })
    ).toBeInTheDocument();
  });

  it("renders a single full-frame photo", () => {
    const { container } = render(
      <EventMosaic photos={[photo(1)]} emptyAlt="x" />
    );
    expect(screen.getByAltText("Photo 1")).toBeInTheDocument();
    expect(container.querySelector("[data-slot=event-mosaic]")).toBeNull();
  });

  it("offers a single photo's original too, for dense screens", () => {
    const card = { small: "/s.webp", large: "/l.webp" };
    render(<EventMosaic photos={[{ ...photo(1), card }]} emptyAlt="x" />);
    const img = screen.getByAltText("Photo 1");
    expect(img).toHaveAttribute("srcset", "/l.webp 640w, /p1.jpg 1600w");
    expect(img).toHaveAttribute(
      "sizes",
      "(min-width: 1024px) 384px, (min-width: 640px) 50vw, 100vw"
    );
  });

  it("renders two photos side by side", () => {
    const { container } = render(
      <EventMosaic photos={[photo(1), photo(2)]} emptyAlt="x" />
    );
    const grid = container.querySelector("[data-slot=event-mosaic]");
    expect(grid).toHaveClass("grid-cols-2");
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("sizes each cell's copies by how much of the card it covers", () => {
    const card = { small: "/s.webp", large: "/l.webp" };
    render(
      <EventMosaic
        photos={[
          { ...photo(1), card },
          { ...photo(2), card },
          { ...photo(3), card: null },
        ]}
        emptyAlt="x"
      />
    );
    expect(screen.getByAltText("Photo 1")).toHaveAttribute(
      "sizes",
      "(min-width: 1024px) 288px, (min-width: 640px) 38vw, 75vw"
    );
    expect(screen.getByAltText("Photo 2")).toHaveAttribute(
      "sizes",
      "(min-width: 1024px) 144px, (min-width: 640px) 19vw, 38vw"
    );
    expect(screen.getByAltText("Photo 3")).not.toHaveAttribute("srcset");
  });

  it("renders one large and two small photos and ignores extras", () => {
    const { container } = render(
      <EventMosaic
        photos={[photo(1), photo(2), photo(3), photo(4)]}
        emptyAlt="x"
      />
    );
    const grid = container.querySelector("[data-slot=event-mosaic]");
    expect(grid).toHaveAttribute("data-count", "3");
    expect(grid).toHaveClass("grid-cols-3", "aspect-video");
    expect(screen.getAllByRole("img")).toHaveLength(3);
    expect(screen.queryByAltText("Photo 4")).not.toBeInTheDocument();
  });
});
