import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { buildSlides } from "@/lib/lotPage";

import { LotGallery } from "./LotGallery";

describe("gallery lead media", () => {
  it("prioritizes the first resized photo, keeps distant slides deferred, and opens the original", () => {
    Element.prototype.scrollTo = vi.fn();
    const slides = buildSlides([
      { url: "original.jpg", displayUrl: "large.webp" },
      { url: "second.jpg" },
      { url: "third.jpg", angle: "hour_meter" },
      { url: "fourth.jpg" },
    ]);
    const { container, rerender } = render(
      <LotGallery
        slides={slides}
        title="Tractor"
        viewerAt={null}
        onViewerChange={vi.fn()}
      />
    );
    const images = container.querySelectorAll('[data-slot="photo-frame"] img');
    expect(images[0]).toHaveAttribute("fetchpriority", "high");
    expect(images[0]).toHaveAttribute("srcset", "large.webp 640w");
    expect(images[0]).toHaveAttribute("src", "original.jpg");
    expect(images[1]).not.toHaveAttribute("fetchpriority", "high");
    expect(images).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Show Hour meter" }));
    expect(screen.getByText(/3 \/ 4/)).toBeInTheDocument();
    expect(
      container.querySelectorAll('[data-slot="photo-frame"] img')
    ).toHaveLength(3);
    rerender(
      <LotGallery
        slides={slides}
        title="Tractor"
        viewerAt={0}
        onViewerChange={vi.fn()}
      />
    );
    expect(
      within(screen.getByRole("dialog")).getByRole("img", {
        name: "Tractor, photo 1",
      })
    ).toHaveAttribute("src", "original.jpg");
  });
  it("prioritizes a resized poster for video-first lots", () => {
    const { container } = render(
      <LotGallery
        slides={buildSlides(
          [{ url: "original.jpg", displayUrl: "large.webp" }],
          "video.mp4"
        )}
        title="Tractor"
        viewerAt={null}
        onViewerChange={vi.fn()}
      />
    );
    expect(
      document.head.querySelector('link[rel="preload"][href="large.webp"]')
    ).toHaveAttribute("href", "large.webp");
    expect(
      document.head.querySelector('link[rel="preload"][href="large.webp"]')
    ).toHaveAttribute("fetchpriority", "high");
    expect(container.querySelector("video")).toHaveAttribute(
      "poster",
      "large.webp"
    );
    const probe = container.querySelector('[data-slot="poster-fallback"]');
    if (!probe) throw new Error("Poster probe missing");
    fireEvent.error(probe);
    expect(container.querySelector("video")).toHaveAttribute(
      "poster",
      "original.jpg"
    );
  });
});
