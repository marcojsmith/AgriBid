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
    expect(images[0]).toHaveAttribute(
      "srcset",
      "large.webp 640w, original.jpg 1600w"
    );
    expect(images[0]).toHaveAttribute("src", "original.jpg");
    expect(images[0]).toHaveAttribute(
      "sizes",
      "(min-width: 1280px) 756px, (min-width: 1024px) 516px, (min-width: 768px) 672px, (min-width: 640px) 559px, calc(92vw - 29px)"
    );
    expect(images[1]).not.toHaveAttribute("fetchpriority", "high");
    expect(images).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Show Hour meter" }));
    expect(screen.getByText(/3 \/ 4/)).toBeInTheDocument();
    expect(
      container.querySelectorAll('[data-slot="photo-frame"] img')
    ).toHaveLength(4);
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
    const viewer = render(
      <LotGallery
        slides={buildSlides(
          [{ url: "original.jpg", displayUrl: "large.webp" }],
          "video.mp4"
        )}
        title="Tractor"
        viewerAt={0}
        onViewerChange={vi.fn()}
      />
    );
    expect(
      within(screen.getByRole("dialog")).getByLabelText(
        "Tractor, Cold-start video"
      )
    ).toHaveAttribute("poster", "original.jpg");
    viewer.unmount();
    const probe = container.querySelector('[data-slot="poster-fallback"]');
    if (!probe) throw new Error("Poster probe missing");
    fireEvent.error(probe);
    expect(container.querySelector("video")).toHaveAttribute(
      "poster",
      "original.jpg"
    );
  });
});

describe("gallery navigation retention", () => {
  it("keeps the video and jump target mounted through intermediate scrolls", () => {
    Element.prototype.scrollTo = vi.fn();
    const slides = buildSlides(
      Array.from({ length: 5 }, (_, i) => ({ url: `${String(i)}.jpg` })),
      "video.mp4"
    );
    const { container } = render(
      <LotGallery
        slides={slides}
        title="Tractor"
        viewerAt={null}
        onViewerChange={vi.fn()}
      />
    );
    const video = container.querySelector("video");
    const track = screen.getByRole("group", { name: "Tractor photos" });
    Object.defineProperty(track.children[0], "offsetWidth", { value: 100 });
    fireEvent.click(screen.getByRole("button", { name: "Show photo 6" }));
    expect(screen.getByAltText("Tractor, photo 6")).toHaveAttribute(
      "loading",
      "lazy"
    );
    fireEvent.scroll(track, { target: { scrollLeft: 108 } });
    expect(screen.getByAltText("Tractor, photo 6")).toBeInTheDocument();
    expect(container.querySelector("video")).toBe(video);
  });
  it("falls back from a failed gallery copy to its original", () => {
    render(
      <LotGallery
        slides={buildSlides([
          { url: "original.jpg", displayUrl: "large.webp" },
        ])}
        title="Tractor"
        viewerAt={null}
        onViewerChange={vi.fn()}
      />
    );
    const image = screen.getByAltText("Tractor, photo 1");
    fireEvent.error(image);
    expect(image).not.toHaveAttribute("srcset");
    expect(image).toHaveAttribute("src", "original.jpg");
  });
  it("uses the original poster when no copy is available", () => {
    const { container } = render(
      <LotGallery
        slides={buildSlides([{ url: "original.jpg" }], "video.mp4")}
        title="Tractor"
        viewerAt={null}
        onViewerChange={vi.fn()}
      />
    );
    expect(container.querySelector("video")).toHaveAttribute(
      "poster",
      "original.jpg"
    );
  });
});
