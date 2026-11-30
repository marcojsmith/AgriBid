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
  }, 30_000);
});
