import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PhotoTile, type PhotoTileState } from "./PhotoTile";

/**
 * Renders a tile.
 *
 * @param state - Its state
 * @param extra - Extra props
 * @param extra.media - Photo or video
 * @param extra.onRemove - Remove handler
 * @returns The handler spies
 */
function setup(
  state: PhotoTileState,
  extra: { media?: "photo" | "video"; onRemove?: () => void } = {}
) {
  const onPick = vi.fn();
  const onRetry = vi.fn();
  render(
    <PhotoTile
      label="Hour meter"
      hint="Close-up of the reading"
      state={state}
      onPick={onPick}
      onRetry={onRetry}
      {...extra}
    />
  );
  return { onPick, onRetry };
}

describe("PhotoTile", () => {
  it("shows an Add picker and the hint when empty, and passes the file on", () => {
    const { onPick } = setup({ kind: "empty" });
    expect(screen.getByText("Add")).toBeInTheDocument();
    expect(screen.getByText("Close-up of the reading")).toBeInTheDocument();
    const input = screen.getByLabelText("Add Hour meter photo");
    expect(input).toHaveAttribute("accept", "image/*");
    const file = new File(["x"], "a.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onPick).toHaveBeenCalledWith(file);
    fireEvent.change(input, { target: { files: [] } });
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("shows the photo with a check when done, and can be replaced", () => {
    setup({ kind: "done", src: "https://p" });
    expect(document.querySelector("img")).toHaveAttribute("src", "https://p");
    expect(screen.getByRole("img", { name: "Added" })).toBeInTheDocument();
    expect(
      screen.getByLabelText("Replace Hour meter photo")
    ).toBeInTheDocument();
    expect(screen.queryByText("Close-up of the reading")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("offers Remove on a done optional shot", () => {
    const onRemove = vi.fn();
    setup({ kind: "done", src: null }, { media: "video", onRemove });
    expect(screen.getByLabelText("Replace Hour meter video")).toHaveAttribute(
      "accept",
      "video/*"
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Hour meter video" })
    );
    expect(onRemove).toHaveBeenCalled();
  });

  it("shows upload progress", () => {
    setup({ kind: "uploading", progress: 62, src: null });
    expect(screen.getByText("62%")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Uploading Hour meter" })
    ).toHaveAttribute("aria-valuenow", "62");
  });

  it("shows a failed upload with Try again", () => {
    const { onRetry } = setup({ kind: "failed", src: "blob:x" });
    expect(screen.getByText("Not uploaded")).toBeInTheDocument();
    expect(screen.getByText("Hour meter")).toHaveClass("text-destructive");
    fireEvent.click(
      screen.getByRole("button", { name: "Try again: Hour meter" })
    );
    expect(onRetry).toHaveBeenCalled();
  });

  it("shows a video icon for an empty video tile", () => {
    setup({ kind: "empty" }, { media: "video" });
    expect(screen.getByLabelText("Add Hour meter video")).toHaveAttribute(
      "accept",
      "video/*"
    );
  });

  it("can't be replaced without a pick handler", () => {
    render(
      <PhotoTile label="Photo 1" state={{ kind: "done", src: "https://p" }} />
    );
    expect(screen.queryByLabelText("Replace Photo 1 photo")).toBeNull();
  });
});

describe("PhotoTile, PR #453 round 2", () => {
  it("asks for an older URL-only photo to be uploaded again, and replaces it", () => {
    const { onPick } = setup({ kind: "stale", src: "https://old/front.jpg" });
    expect(screen.getByText("Upload again")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Added" })).toBeNull();
    const file = new File(["x"], "f.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Replace Hour meter photo"), {
      target: { files: [file] },
    });
    expect(onPick).toHaveBeenCalledWith(file);
    const tile = document.querySelector('[data-slot="photo-tile"]');
    expect(tile).toHaveAttribute("data-state", "stale");
  });

  it("draws its overlays with theme tokens, not literal colours", () => {
    const { container } = render(
      <>
        <PhotoTile
          label="A"
          state={{ kind: "uploading", progress: 10, src: null }}
        />
        <PhotoTile label="B" state={{ kind: "failed", src: null }} />
        <PhotoTile label="C" state={{ kind: "stale", src: null }} />
        <PhotoTile
          label="D"
          state={{ kind: "done", src: null }}
          onRemove={vi.fn()}
        />
      </>
    );
    expect(container.innerHTML).not.toMatch(
      /bg-black|bg-white|text-white|hsl\(|#[0-9a-f]{3,6}\b/
    );
    expect(container.innerHTML).toContain("bg-scrim");
  });
});
