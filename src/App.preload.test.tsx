import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

/*
 * A signed-in page's file is fetched while sign-in is still being checked. The
 * page itself, and so its queries, must not run until the check has passed.
 */

const loaded = vi.hoisted(() => [] as string[]);
const rendered = vi.hoisted(() => [] as string[]);
const page = vi.hoisted(() => (name: string) => {
  loaded.push(name);
  return {
    default: () => {
      rendered.push(name);
      return null;
    },
  };
});

vi.mock("./pages/dashboard/MyBids", () => page("my-bids"));
vi.mock("./pages/register/IdStep", () => page("id-step"));
vi.mock("./pages/admin/AdminDashboard", () => page("admin"));
vi.mock("./components/Layout", () => ({
  Layout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: null, isPending: true }),
}));
vi.mock("@/hooks/useUserProfile", () => ({
  useUserProfile: () => undefined,
}));
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    BrowserRouter: ({ children }: { children: ReactNode }) => <>{children}</>,
  };
});

import App from "./App";

describe("signed-in pages while sign-in is being checked", () => {
  it.each([
    ["/dashboard/bids", "my-bids"],
    ["/register/id", "id-step"],
    ["/admin", "admin"],
  ])("%s fetches its page and renders only the loader", async (url, name) => {
    render(
      <MemoryRouter initialEntries={[url]}>
        <App />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(loaded).toContain(name);
    });
    expect(screen.getByText("Verifying permissions...")).toBeInTheDocument();
    expect(rendered).toEqual([]);
  });
});
