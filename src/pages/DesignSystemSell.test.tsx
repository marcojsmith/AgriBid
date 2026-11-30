import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DesignSystemSell } from "./DesignSystemSell";

describe("DesignSystemSell", () => {
  it("renders every frame of the mockup with fixture data", async () => {
    Element.prototype.scrollIntoView = () => undefined;
    render(<DesignSystemSell />);
    for (const id of [
      "resume",
      "photos",
      "photos-ok",
      "machine",
      "machine-error",
      "price",
      "price-error",
      "review",
      "gate",
      "not-approved",
      "photos-legacy",
      "reserve-unset",
      "listings-rejected",
      "sent",
    ]) {
      expect(screen.getByRole("region", { name: id })).toBeInTheDocument();
    }
    await waitFor(() => {
      expect(screen.getByText("Continue draft")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText("Before you send")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText("Sent for approval")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText("Upload again")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(
        screen.getByText("This machine was sold elsewhere.")
      ).toBeInTheDocument();
    });
  }, 30_000);
});
