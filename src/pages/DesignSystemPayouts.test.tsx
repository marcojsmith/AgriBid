import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DesignSystemPayouts } from "./DesignSystemPayouts";

describe("DesignSystemPayouts", () => {
  it("renders the to pay, paid and empty frames with fixture data", async () => {
    render(<DesignSystemPayouts />);
    const due = screen.getByRole("region", { name: "payouts" });
    const paid = screen.getByRole("region", { name: "payouts-paid" });
    const empty = screen.getByRole("region", { name: "payouts-empty" });
    await waitFor(() => {
      expect(within(due).getByText("Overdue")).toBeInTheDocument();
    });
    expect(within(due).getByText("Due in 5 days")).toBeInTheDocument();
    await waitFor(() => {
      expect(within(paid).getByText("AB-P1140-0212")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(within(empty).getByText("No payouts due")).toBeInTheDocument();
    });
  }, 30_000);
});
