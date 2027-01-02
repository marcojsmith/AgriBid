import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";

import { CostBox } from "@/components/ds/CostBox";
import { LoadingPage } from "@/components/LoadingIndicator";
import { FeeRow } from "@/components/admin/fee-manager/FeeRow";
import { ConditionSection } from "@/components/lot/LotSections";
import { SellerPageSkeleton } from "@/components/seller/SellerSections";

// jsdom has no layout, so these pin the classes the 375px audit (WP18) added.
const HIT_AREA = ["relative", "after:absolute", "after:-inset-y-3"];

describe("mobile layout fixes", () => {
  it("gives the Fees & rules text controls a taller tap area", () => {
    const { rerender } = render(<CostBox onFeesClick={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Fees & rules" })).toHaveClass(
      ...HIT_AREA
    );
    rerender(<CostBox feesHref="/fees" />);
    expect(screen.getByRole("link", { name: "Fees & rules" })).toHaveClass(
      ...HIT_AREA
    );
  });

  it("gives the seller link a taller tap area and keeps phone numbers whole", () => {
    render(
      <MemoryRouter>
        <ConditionSection
          sellerLabel="Dealer"
          sellerSlug="we-buy-tractors"
          sellerPublicName="Highveld Implements"
          phone={{ text: "083 7 000 000", tel: "tel:0837000000" }}
        />
      </MemoryRouter>
    );
    expect(
      screen.getByRole("link", { name: /view seller's page/ })
    ).toHaveClass(...HIT_AREA);
    expect(screen.getByRole("link", { name: "083 7 000 000" })).toHaveClass(
      "whitespace-nowrap"
    );
  });

  it("holds the footer below the fold while a page or seller loads", () => {
    const { rerender } = render(<LoadingPage />);
    // Phones only: wider screens keep the designed 80vh.
    expect(screen.getByRole("status")).toHaveClass(
      "h-[80vh]",
      "max-md:h-auto",
      "max-md:min-h-dvh"
    );
    rerender(<SellerPageSkeleton />);
    expect(screen.getByRole("status")).toHaveClass("min-h-dvh");
  });

  it("widens the fee reorder buttons on phones", () => {
    render(
      <table>
        <tbody>
          <FeeRow
            fee={
              {
                _id: "fee-1",
                name: "Admin fee",
                feeType: "fixed",
                value: 100,
                appliesTo: "buyer",
                isActive: true,
                visibleToBuyer: true,
                visibleToSeller: false,
                sortOrder: 0,
              } as never
            }
            index={0}
            isFirst
            isLast
            isReordering={false}
            onMoveUp={vi.fn()}
            onMoveDown={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
          />
        </tbody>
      </table>
    );
    for (const name of ["Move Admin fee up", "Move Admin fee down"]) {
      expect(screen.getByRole("button", { name })).toHaveClass(
        "max-md:w-11",
        "max-md:h-11"
      );
    }
  });
});
