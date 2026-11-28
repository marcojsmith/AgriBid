import { render, screen } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  mockUseMutation,
  mockUseQuery,
  resetConvexState,
  setQuery,
} from "@/pages/register/testing";

import SellerRedirect from "./SellerRedirect";

vi.mock("convex/react", () => ({
  useQuery: mockUseQuery,
  useMutation: mockUseMutation,
}));

/**
 * Shows the current URL.
 *
 * @returns A test id with the path
 */
function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname}</div>;
}

/**
 * Renders the redirect at an old URL.
 *
 * @param entry - The old URL
 */
function renderAt(entry: string) {
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/profile/:userId" element={<SellerRedirect />} />
          <Route
            path="/sellers/:userId/listings"
            element={<SellerRedirect />}
          />
          <Route
            path="/sellers/:userId/listings/sold"
            element={<SellerRedirect />}
          />
          <Route path="/sellers/:slug" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>
  );
}

beforeEach(() => {
  resetConvexState();
});

describe("SellerRedirect", () => {
  it("shows a skeleton while the slug loads", () => {
    renderAt("/profile/user_1");
    expect(
      screen.getByRole("status", { name: "Loading seller" })
    ).toBeInTheDocument();
  });

  it.each([
    "/profile/user_1",
    "/sellers/user_1/listings",
    "/sellers/user_1/listings/sold",
  ])("sends %s to the seller page", (entry) => {
    setQuery(api.sellers.getSellerSlugByUserId, "naidoo-landbou");
    renderAt(entry);
    expect(screen.getByTestId("where")).toHaveTextContent(
      "/sellers/naidoo-landbou"
    );
  });

  it("shows Not Found when the user has no public page", () => {
    setQuery(api.sellers.getSellerSlugByUserId, null);
    renderAt("/profile/user_1");
    expect(screen.getByText("Page Not Found")).toBeInTheDocument();
  });
});
