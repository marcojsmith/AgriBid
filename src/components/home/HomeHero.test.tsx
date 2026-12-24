import { fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { HomeHero, type HeroPhoto } from "./HomeHero";

const PHOTO: HeroPhoto = {
  href: "/auction/l1",
  title: "2016 New Holland T6070",
  price: "Current bid R 400 000",
  imageUrl: "/o.jpg",
};
const CARD = { small: "/s.webp", large: "/l.webp" };

function renderHero(photo: HeroPhoto) {
  const onPhotoError = vi.fn();
  const view = render(
    <HomeHero
      photo={photo}
      onPhotoError={onPhotoError}
      line="3 lots open now."
      signedIn
      deposit={undefined}
      onHowItWorks={vi.fn()}
    />,
    { wrapper: MemoryRouter }
  );
  const img = () => view.container.querySelector("img");
  return { img, onPhotoError };
}

describe("HomeHero photo", () => {
  it("offers the large copy and keeps the original for wide screens", () => {
    const { img } = renderHero({ ...PHOTO, card: CARD });
    expect(img()).toHaveAttribute("src", "/o.jpg");
    expect(img()).toHaveAttribute("srcset", "/l.webp 640w, /o.jpg 1600w");
    expect(img()).toHaveAttribute(
      "sizes",
      "(min-width: 1068px) 50vw, (min-width: 768px) 534px, 100vw"
    );
  });

  it("asks for the photo ahead of the rest of the page", () => {
    const { img } = renderHero({ ...PHOTO, card: CARD });
    expect(img()).toHaveAttribute("fetchpriority", "high");
    expect(img()).not.toHaveAttribute("loading", "lazy");
  });

  it("uses the original alone without copies", () => {
    const { img } = renderHero(PHOTO);
    expect(img()).toHaveAttribute("src", "/o.jpg");
    expect(img()).not.toHaveAttribute("srcset");
  });

  it("tries the original alone before giving the photo up", () => {
    const { img, onPhotoError } = renderHero({ ...PHOTO, card: CARD });
    const first = img();
    if (!first) throw new Error("no photo");
    fireEvent.error(first);
    expect(onPhotoError).not.toHaveBeenCalled();
    expect(img()).not.toHaveAttribute("srcset");
    const retried = img();
    if (!retried) throw new Error("no photo");
    fireEvent.error(retried);
    expect(onPhotoError).toHaveBeenCalledWith("/o.jpg");
  });
});
