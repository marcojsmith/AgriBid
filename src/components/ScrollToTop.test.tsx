import { act, fireEvent, render, screen } from "@testing-library/react";
import { lazy, Suspense, type ComponentType } from "react";
import {
  Link,
  MemoryRouter,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScrollToTop } from "./ScrollToTop";

const scrollTo = vi.fn();

beforeEach(() => {
  scrollTo.mockReset();
  vi.stubGlobal("scrollTo", scrollTo);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * Links and history buttons, shown on every address.
 *
 * @returns The links and buttons
 */
function Nav() {
  const navigate = useNavigate();
  return (
    <>
      <Link to="/">home</Link>
      <Link to="/lot">lot</Link>
      <Link to="/faq#fees">answer</Link>
      <Link to="/faq#gone">missing</Link>
      <Link to="/lot" state={{ keepScroll: true }}>
        keep
      </Link>
      <Link to="/?tab=2">query</Link>
      <Link to="/old">old</Link>
      <button onClick={() => void navigate(-1)}>back</button>
      <button onClick={() => void navigate(1)}>forward</button>
    </>
  );
}

/**
 * Renders the component beside a route table.
 *
 * @param url - The first address
 * @param Lot - The `/lot` page
 */
function renderAt(url = "/", Lot: ComponentType = () => <p>lot page</p>) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Nav />
      <Suspense fallback={<p>loading</p>}>
        <ScrollToTop />
        <Routes>
          <Route path="/" element={<p>home page</p>} />
          <Route path="/lot" element={<Lot />} />
          <Route path="/faq" element={<p>faq page</p>} />
          <Route path="/old" element={<Navigate to="/lot" replace />} />
        </Routes>
      </Suspense>
    </MemoryRouter>
  );
}

const click = (name: string) => fireEvent.click(screen.getByText(name));

describe("ScrollToTop", () => {
  it("leaves the first page where the browser put it", () => {
    renderAt();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("scrolls to the top on a link to another page", () => {
    renderAt();
    click("lot");
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });

  it("leaves back and forward to the browser", () => {
    renderAt();
    click("lot");
    scrollTo.mockReset();
    click("back");
    expect(screen.getByText("home page")).toBeInTheDocument();
    click("forward");
    expect(screen.getByText("lot page")).toBeInTheDocument();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it.each(["answer", "missing"])(
    "starts a new page at the top before it looks for its hash (%s)",
    (link) => {
      renderAt();
      click(link);
      expect(screen.getByText("faq page")).toBeInTheDocument();
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    }
  );

  it("does not scroll when only the hash changes", () => {
    renderAt("/faq");
    click("answer");
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("stays put for a link that asks to keep the place", () => {
    renderAt();
    click("keep");
    expect(screen.getByText("lot page")).toBeInTheDocument();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("does not scroll when only the query string changes", () => {
    renderAt();
    click("query");
    click("home");
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("scrolls after a redirect", () => {
    renderAt();
    click("old");
    expect(screen.getByText("lot page")).toBeInTheDocument();
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it("scrolls once a lazy page has loaded", async () => {
    let load: (module: { default: ComponentType }) => void = () => undefined;
    const Lot = lazy(
      () =>
        new Promise<{ default: ComponentType }>((resolve) => {
          load = resolve;
        })
    );
    renderAt("/", Lot);
    click("lot");
    // The router navigates in a transition: the old page stays, unmoved.
    expect(screen.getByText("home page")).toBeInTheDocument();
    expect(scrollTo).not.toHaveBeenCalled();

    await act(async () => {
      load({ default: () => <p>lot page</p> });
      await Promise.resolve();
    });

    expect(await screen.findByText("lot page")).toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });
});
