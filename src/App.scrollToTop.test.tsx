import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * `ScrollToTop` has to be in the app, inside the routes' `Suspense`: it then
 * runs when a page is shown, never while the loader stands in for one.
 */

const home = vi.hoisted(() => {
  let load: () => void = () => undefined;
  const loaded = new Promise<void>((resolve) => {
    load = resolve;
  });
  return {
    loaded,
    load: () => {
      load();
    },
  };
});

vi.mock("./pages/Home", async () => {
  await home.loaded;
  return { default: () => <p>home page</p> };
});
vi.mock("./pages/FAQ", () => ({ default: () => <p>faq page</p> }));
vi.mock("./pages/Support", () => ({ default: () => <p>support page</p> }));
vi.mock("./components/Layout", () => ({
  Layout: ({ children }: { children: ReactNode }) => (
    <main>
      <Link to="/faq">faq</Link>
      <Link to="/support">support</Link>
      {children}
    </main>
  ),
}));
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    BrowserRouter: ({ children }: { children: ReactNode }) => <>{children}</>,
  };
});

import App from "./App";

const scrollTo = vi.fn();

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("scrolling between the app's pages", () => {
  it("starts a new page at the top, and only once a page is shown", async () => {
    vi.stubGlobal("scrollTo", scrollTo);
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );

    // Leaving while the first page is still loading: nothing to scroll from.
    fireEvent.click(screen.getByText("faq"));
    expect(await screen.findByText("faq page")).toBeInTheDocument();
    expect(scrollTo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("support"));
    expect(await screen.findByText("support page")).toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);

    await act(async () => {
      home.load();
      await home.loaded;
    });
  });
});
