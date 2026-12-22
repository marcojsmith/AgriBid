import { render, screen } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetConvexState, setQuery } from "@/pages/register/testing";

import { CollectionCard } from "./CollectionCard";
import { fixtureLotId } from "./fixtures";

vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  return { useQuery: t.mockUseQuery };
});

const COLLECT_BY = Date.UTC(2026, 11, 1, 9, 0);
const HELP = <a href="/support">Contact us for help</a>;

describe("CollectionCard", () => {
  beforeEach(() => {
    resetConvexState();
  });

  it("shows a skeleton while the details load", () => {
    const { container } = render(
      <CollectionCard lotId={fixtureLotId("jcb3cx")} help={HELP} />
    );
    expect(container).not.toBeEmptyDOMElement();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("says what to do when the server releases no details", () => {
    setQuery(api.lotPayments.getMyCollectionDetails, null);
    render(<CollectionCard lotId={fixtureLotId("jcb3cx")} help={HELP} />);
    expect(screen.getByText(/Contact us to arrange collection/)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Contact us for help" })
    ).toBeVisible();
  });

  it.each([
    [null, null, "the seller's address or phone number"],
    [null, "082 555 0188", "the collection address"],
    ["Farm Rietfontein", null, "the seller's phone number"],
  ])(
    "names what is missing and shows what we have (%j, %j)",
    (collectionAddress, sellerPhone, what) => {
      setQuery(api.lotPayments.getMyCollectionDetails, {
        sellerName: "Thandi N.",
        sellerPhone,
        collectionAddress,
        collectBy: COLLECT_BY,
      });
      render(<CollectionCard lotId={fixtureLotId("jcb3cx")} help={HELP} />);
      expect(
        screen.getByText(
          `We don't have ${what}. Contact us to arrange collection.`
        )
      ).toBeVisible();
      expect(screen.getByText("Tue 1 Dec")).toBeVisible();
      expect(screen.queryByText("Address") === null).toBe(!collectionAddress);
      expect(screen.queryByText("Seller phone") === null).toBe(!sellerPhone);
      expect(
        screen.getByRole("link", { name: "Contact us for help" })
      ).toBeVisible();
    }
  );

  it("shows the address and a phone link", () => {
    setQuery(api.lotPayments.getMyCollectionDetails, {
      sellerName: "Thandi N.",
      sellerPhone: "+27 82 555 0188",
      collectionAddress: "Farm Rietfontein",
      collectBy: COLLECT_BY,
    });
    render(<CollectionCard lotId={fixtureLotId("jcb3cx")} help={HELP} />);
    expect(screen.getByText("Farm Rietfontein")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "+27 82 555 0188" })
    ).toHaveAttribute("href", "tel:+27825550188");
    expect(screen.queryByText(/We don't have/)).toBeNull();
  });
});
