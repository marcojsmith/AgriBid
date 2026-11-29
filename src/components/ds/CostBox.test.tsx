import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import { CostBox } from "./CostBox";

// Testing Library normalises whitespace (incl. U+202F) to plain spaces.
const R = (digits: string) => `R ${digits}`;

describe("CostBox", () => {
  it("includes fixed buyer fees before VAT", () => {
    render(<CostBox bid={100_000} premiumPct={10} fixedFees={500} />);
    // 100 000 + 10 500 fees + 15% VAT on the fees (1 575).
    expect(
      screen.getByText(`Bid ${R("100 000")} → pay ${R("112 075")}`)
    ).toBeInTheDocument();
  });

  it("charges VAT on the premium only, never on the bid (R 400 000 -> R 455 200)", () => {
    render(<CostBox feesHref="/fees" />);
    expect(
      screen.getByText(`Bid ${R("400 000")} → pay ${R("455 200")}`)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/12% premium \+ 15% VAT on the premium ·/)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fees & rules" })).toHaveAttribute(
      "href",
      "/fees"
    );
  });

  it("names the example lot", () => {
    const { container } = render(
      <CostBox bid={200_000} example="Lot 3, Landini" />
    );
    expect(screen.getByText("e.g. Lot 3, Landini")).toBeInTheDocument();
    // 200 000 + 24 000 + 3 600 VAT on the premium.
    expect(
      screen.getByText(`Bid ${R("200 000")} → pay ${R("227 600")}`)
    ).toBeInTheDocument();
    expect(container.textContent).toContain(
      "12% premium + 15% VAT on the premium ·"
    );
  });

  it("uses Admin-set premium and VAT rates", () => {
    render(<CostBox bid={100_000} premiumPct={10} vatRatePct={14.5} />);
    // premium 10 000, VAT 14.5% of the 10 000 premium = 1 450
    expect(
      screen.getByText(`Bid ${R("100 000")} → pay ${R("111 450")}`)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/10% premium \+ 14\.5% VAT on the premium/)
    ).toBeInTheDocument();
  });

  it("opens the Fees & rules sheet through a button", () => {
    const onFeesClick = vi.fn();
    render(<CostBox onFeesClick={onFeesClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Fees & rules" }));
    expect(onFeesClick).toHaveBeenCalledTimes(1);
  });

  it("shows plain text when there is nowhere to link and supports the dark band", () => {
    const { container } = render(<CostBox onDark className="extra" />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.firstElementChild).toHaveClass(
      "extra",
      "border-hero-muted/40"
    );
  });
});
