import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { UnreadBadge } from "./UnreadBadge";

describe("UnreadBadge", () => {
  it("renders nothing at zero", () => {
    const { container } = render(<UnreadBadge count={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the count", () => {
    render(<UnreadBadge count={1} />);
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("shows the full count below the cap", () => {
    render(<UnreadBadge count={99} />);
    expect(screen.getByText("99")).toBeInTheDocument();
  });

  it("shows 99+ when capped", () => {
    render(<UnreadBadge count={99} capped />);
    expect(screen.getByText("99+")).toBeInTheDocument();
  });

  it("is hidden from assistive technology and uses tabular figures", () => {
    render(<UnreadBadge count={12} />);
    const badge = screen.getByText("12");
    expect(badge).toHaveAttribute("aria-hidden", "true");
    expect(badge).toHaveClass("tabular-nums");
  });

  it("is at least 18px across and high (N-5)", () => {
    render(<UnreadBadge count={4} />);
    const badge = screen.getByText("4");
    expect(badge).toHaveClass("h-4.5", "min-w-4.5");
  });

  it("merges extra classes", () => {
    render(<UnreadBadge count={3} className="ml-1" />);
    expect(screen.getByText("3")).toHaveClass("ml-1");
  });
});
