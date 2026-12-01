import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DesignSystemMyListings } from "./DesignSystemMyListings";

describe("DesignSystemMyListings", () => {
  it("renders every frame of the mockup with fixture data", async () => {
    render(<DesignSystemMyListings />);
    for (const id of [
      "main",
      "progress",
      "closed",
      "all",
      "sent",
      "empty",
      "dealer",
      "decision",
      "sold",
      "sold-ready",
      "sold-unpaid",
    ]) {
      expect(screen.getByRole("region", { name: id })).toBeInTheDocument();
    }
    await waitFor(() => {
      expect(screen.getByText("No lots yet")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText("Sent for approval")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText("Showing 6 of 60 lots")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText("Ready to arrange")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getAllByText("Review top bid").length).toBeGreaterThan(1);
    });
  }, 30_000);
});
