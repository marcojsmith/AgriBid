import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DesignSystemSeller } from "./DesignSystemSeller";

describe("DesignSystemSeller", () => {
  it("renders every seller frame of the mockup with fixture data", async () => {
    render(<DesignSystemSeller />);
    for (const id of [
      "seller",
      "seller-reviews",
      "seller-two-sales",
      "seller-private",
      "seller-own",
      "seller-report",
    ]) {
      expect(screen.getByRole("region", { name: id })).toBeInTheDocument();
    }
    await waitFor(() => {
      expect(
        screen.getAllByRole("heading", { name: "Wolmaransstad Boerdery" })
          .length
      ).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.getAllByText("Hennie V.").length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.getAllByText("Pieter").length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.getAllByText("No lots in a sale right now").length).toBe(1);
    });
    expect(
      screen.getAllByRole("button", { name: /^Watching lot 2/ }).length
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("button", { name: "Report this seller" }).length
    ).toBe(4);
  }, 30_000);
});
