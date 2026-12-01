import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AmountRows } from "./AmountRows";

describe("AmountRows", () => {
  it("lists amounts, deductions with a minus sign, and the total", () => {
    render(
      <AmountRows
        rows={[
          { label: "Sale price", amount: 52_000 },
          { label: "Commission (8%)", amount: 4160, deduct: true },
          { label: "VAT on commission (15%)", amount: -624, deduct: true },
        ]}
        total={{ label: "You receive", amount: 47_216 }}
      />
    );
    expect(screen.getByText("Sale price").nextSibling).toHaveTextContent(
      "R 52 000"
    );
    expect(screen.getByText("Commission (8%)").nextSibling).toHaveTextContent(
      "−R 4 160"
    );
    expect(
      screen.getByText("VAT on commission (15%)").nextSibling
    ).toHaveTextContent("−R 624");
    expect(screen.getByText("You receive").nextSibling).toHaveTextContent(
      "R 47 216"
    );
  });

  it("leaves out the total when none is given", () => {
    const { container } = render(
      <AmountRows rows={[{ label: "Top bid", amount: 138_000 }]} />
    );
    expect(container.querySelectorAll("dt")).toHaveLength(1);
  });
});
