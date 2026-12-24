import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { PhotoFrame } from "./PhotoFrame";

describe("PhotoFrame", () => {
  it("renders a lazy, cover-fit image with alt text at 4:3 by default", () => {
    render(<PhotoFrame src="/a.jpg" alt="Front of tractor" />);
    const img = screen.getByAltText("Front of tractor");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img).toHaveClass("object-cover");
    expect(img.parentElement).toHaveClass("aspect-[4/3]", "rounded-lg");
  });

  it("supports 16:9 and eager loading", () => {
    render(<PhotoFrame src="/a.jpg" alt="Hero" ratio="16:9" eager />);
    const img = screen.getByAltText("Hero");
    expect(img).toHaveAttribute("loading", "eager");
    expect(img.parentElement).toHaveClass("aspect-video");
  });

  it("shows a labelled branded empty state without a source", () => {
    render(<PhotoFrame alt="No photo for lot 4" />);
    const el = screen.getByRole("img", { name: "No photo for lot 4" });
    expect(el).toHaveAttribute("data-empty", "true");
    expect(screen.getByText("No photo yet")).toBeInTheDocument();
  });

  it("falls back to the branded empty state when the image fails to load", () => {
    render(<PhotoFrame src="/missing.jpg" alt="Lot 4 front" />);
    fireEvent.error(screen.getByAltText("Lot 4 front"));
    const el = screen.getByRole("img", { name: "Lot 4 front" });
    expect(el).toHaveAttribute("data-empty", "true");
    expect(el.tagName).not.toBe("IMG");
    expect(screen.getByText("No photo yet")).toBeInTheDocument();
  });

  it("tries again when the source changes after a failure", () => {
    const { rerender } = render(<PhotoFrame src="/missing.jpg" alt="Lot" />);
    fireEvent.error(screen.getByAltText("Lot"));
    rerender(<PhotoFrame src="/other.jpg" alt="Lot" />);
    expect(screen.getByAltText("Lot")).toHaveAttribute("src", "/other.jpg");
  });

  it("offers copies by width, and keeps the original as the source", () => {
    render(
      <PhotoFrame
        src="/a.jpg"
        srcSet="/s.webp 320w, /l.webp 640w"
        sizes="50vw"
        alt="Lot"
      />
    );
    const img = screen.getByAltText("Lot");
    expect(img).toHaveAttribute("src", "/a.jpg");
    expect(img).toHaveAttribute("srcset", "/s.webp 320w, /l.webp 640w");
    expect(img).toHaveAttribute("sizes", "50vw");
  });

  it("tries the original alone when a copy fails, then the empty state", () => {
    render(
      <PhotoFrame src="/a.jpg" srcSet="/s.webp 320w" sizes="50vw" alt="Lot" />
    );
    fireEvent.error(screen.getByAltText("Lot"));
    const img = screen.getByAltText("Lot");
    expect(img).toHaveAttribute("src", "/a.jpg");
    expect(img).not.toHaveAttribute("srcset");
    expect(img).not.toHaveAttribute("sizes");
    fireEvent.error(img);
    expect(screen.getByText("No photo yet")).toBeInTheDocument();
  });

  it("fills its parent when asked", () => {
    render(<PhotoFrame src="/a.jpg" alt="x" fill />);
    expect(screen.getByAltText("x").parentElement).toHaveClass("size-full");
  });
});
