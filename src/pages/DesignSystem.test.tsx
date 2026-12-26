import fs from "node:fs";

import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

// Vitest does not return the CSS source for `?raw` CSS imports; supply it.
vi.mock("@/pages/help/HelpContact", () => ({ HelpContact: () => null }));
vi.mock("@/index.css?raw", () => ({
  default: fs.readFileSync("src/index.css", "utf-8"),
}));

// The My bids frames mount the whole page eleven times; they have their own test.
vi.mock("./DesignSystemMyBids", () => ({
  DesignSystemMyBids: () => <div data-testid="my-bids-frames" />,
}));

// Likewise the Account frames; they have their own test.
vi.mock("./DesignSystemAccount", () => ({
  DesignSystemAccount: () => <div data-testid="account-frames" />,
}));

// And the seller page frames.
vi.mock("./DesignSystemSeller", () => ({
  DesignSystemSeller: () => <div data-testid="seller-frames" />,
}));

// And the Sell wizard frames.
vi.mock("./DesignSystemSell", () => ({
  DesignSystemSell: () => <div data-testid="sell-frames" />,
}));

// And the My listings frames.
vi.mock("./DesignSystemMyListings", () => ({
  DesignSystemMyListings: () => <div data-testid="my-listings-frames" />,
}));

// And the admin payouts frames (their own test renders them).
vi.mock("./DesignSystemPayouts", () => ({
  DesignSystemPayouts: () => <div data-testid="payouts-frames" />,
}));

import { setThemePreference } from "@/lib/theme";

import DesignSystem from "./DesignSystem";

const renderPage = () =>
  render(
    <MemoryRouter>
      <DesignSystem />
    </MemoryRouter>
  );

describe("DesignSystem page", () => {
  afterEach(() => {
    setThemePreference("system");
    localStorage.clear();
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
  });

  it("renders the token, type and component sections", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: "Design system" })
    ).toBeInTheDocument();
    for (const name of [
      "Colour tokens",
      "Type scale",
      "Buttons and badges",
      "Imagery",
      "Lot detail blocks",
      "Controls",
      "Page frame and Home blocks",
      "My bids",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
  });

  it("shows Home blocks and opens the Fees & rules sheet", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { name: "Before you bid" })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Fees & rules" }));
    expect(screen.getByRole("dialog", { name: "Fees & rules" })).toBeVisible();
  });

  it("shows a contrast ratio for each pair", () => {
    renderPage();
    expect(screen.getAllByText(/:1 AA/).length).toBeGreaterThan(5);
  });

  it("switches theme through the shared theme picker", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement).toHaveClass("dark");
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("lets the filter chips be removed and cleared, and the segment change", () => {
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Remove filter: Tractors" })
    );
    expect(
      screen.queryByRole("button", { name: "Remove filter: Tractors" })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.queryByRole("group", { name: "Active filters" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Results/ }));
    expect(screen.getByRole("radio", { name: /Results/ })).toBeChecked();
  });
});
