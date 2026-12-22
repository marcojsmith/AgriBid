import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type MockInstance,
} from "vitest";
import { useEffect, type ReactElement } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";

import * as errorReporter from "@/lib/error-reporter";
import { setUnsentWorkCheck } from "@/lib/chunkReload";

import {
  RouteErrorBoundary,
  RouteErrorBoundaryBase,
} from "./RouteErrorBoundary";

vi.mock("@/lib/error-reporter", () => ({
  reportErrorAsync: vi.fn(),
}));

const ThrowingComponent = () => {
  throw new Error("Test error in route");
};

describe("RouteErrorBoundary", () => {
  let consoleErrorSpy: MockInstance<typeof console.error> | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {
      return undefined;
    });
  });

  afterEach(() => {
    consoleErrorSpy?.mockRestore();
  });

  it("renders children when there is no error", () => {
    render(
      <MemoryRouter>
        <RouteErrorBoundary>
          <div>Normal content</div>
        </RouteErrorBoundary>
      </MemoryRouter>
    );

    expect(screen.getByText("Normal content")).toBeInTheDocument();
  });

  it("renders accessible fallback UI when a child throws", () => {
    render(
      <MemoryRouter>
        <RouteErrorBoundary>
          <ThrowingComponent />
        </RouteErrorBoundary>
      </MemoryRouter>
    );

    const alert = screen.getByRole("alert");
    expect(alert).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /something went wrong/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /try again/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /go home/i })).toBeInTheDocument();
  });

  it("reports the error through the error reporter", () => {
    render(
      <MemoryRouter>
        <RouteErrorBoundary>
          <ThrowingComponent />
        </RouteErrorBoundary>
      </MemoryRouter>
    );

    expect(errorReporter.reportErrorAsync).toHaveBeenCalledTimes(1);

    const [error, context] = vi.mocked(errorReporter.reportErrorAsync).mock
      .calls[0];
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Test error in route");
    expect(context?.additionalInfo?.componentStack).toBeDefined();
  });

  it("provides a link to navigate home", () => {
    render(
      <MemoryRouter>
        <RouteErrorBoundary>
          <ThrowingComponent />
        </RouteErrorBoundary>
      </MemoryRouter>
    );

    const homeLink = screen.getByRole("link", { name: /go home/i });
    expect(homeLink).toHaveAttribute("href", "/");
  });
});

describe("RouteErrorBoundaryBase", () => {
  it("resets the error state when the location key changes", () => {
    const { rerender } = render(
      <MemoryRouter>
        <RouteErrorBoundaryBase locationKey="key-1">
          <ThrowingComponent />
        </RouteErrorBoundaryBase>
      </MemoryRouter>
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <RouteErrorBoundaryBase locationKey="key-2">
          <div>Recovered content</div>
        </RouteErrorBoundaryBase>
      </MemoryRouter>
    );

    expect(screen.getByText("Recovered content")).toBeInTheDocument();
  });

  it("keeps tracking the location key while no error is showing", () => {
    const { rerender } = render(
      <MemoryRouter>
        <RouteErrorBoundaryBase locationKey="key-1">
          <div>Content</div>
        </RouteErrorBoundaryBase>
      </MemoryRouter>
    );

    rerender(
      <MemoryRouter>
        <RouteErrorBoundaryBase locationKey="key-2">
          <div>Content</div>
        </RouteErrorBoundaryBase>
      </MemoryRouter>
    );

    expect(screen.getByText("Content")).toBeInTheDocument();
  });

  it("clears the error state when Try Again is pressed", () => {
    const { rerender } = render(
      <MemoryRouter>
        <RouteErrorBoundaryBase>
          <ThrowingComponent />
        </RouteErrorBoundaryBase>
      </MemoryRouter>
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Re-render with healthy children so the retry can succeed once the state
    // is cleared.
    rerender(
      <MemoryRouter>
        <RouteErrorBoundaryBase>
          <div>Second attempt</div>
        </RouteErrorBoundaryBase>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(screen.getByText("Second attempt")).toBeInTheDocument();
  });

  it("describes string and structured non-Error throws", () => {
    expect(
      RouteErrorBoundaryBase.getDerivedStateFromError("string failure")
    ).toEqual({ hasError: true, errorMessage: "string failure" });

    expect(
      RouteErrorBoundaryBase.getDerivedStateFromError({ code: 42 })
    ).toEqual({ hasError: true, errorMessage: '{"code":42}' });
  });

  it("falls back to a generic message for unserializable and empty throws", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    expect(RouteErrorBoundaryBase.getDerivedStateFromError(circular)).toEqual({
      hasError: true,
      errorMessage: "An unexpected error occurred",
    });
    expect(
      RouteErrorBoundaryBase.getDerivedStateFromError(new Error(""))
    ).toEqual({ hasError: true, errorMessage: "An unexpected error occurred" });
  });

  it("reports a missing component stack as a placeholder", () => {
    const instance = new RouteErrorBoundaryBase({ children: null });
    const reportSpy = vi
      .spyOn(errorReporter, "reportErrorAsync")
      .mockImplementation(() => undefined);

    instance.componentDidCatch(new Error("boom"), {
      componentStack: null,
    });

    expect(reportSpy).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        additionalInfo: { componentStack: "No component stack" },
      })
    );
    reportSpy.mockRestore();
  });
});

describe("RouteErrorBoundary with a page file that no longer exists", () => {
  const reload = vi.fn();

  const MissingChunk = () => {
    throw new TypeError("Failed to fetch dynamically imported module: /a.js");
  };

  const renderThrowing = (element: ReactElement) =>
    render(
      <MemoryRouter>
        <RouteErrorBoundary>{element}</RouteErrorBoundary>
      </MemoryRouter>
    );

  const wait = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    window.sessionStorage.clear();
    setUnsentWorkCheck(() => false);
    vi.stubGlobal("location", { reload });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("says it is loading, then reloads without reporting", () => {
    renderThrowing(<MissingChunk />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading the latest version..."
    );
    expect(screen.queryByText(/automatically reported/)).toBeNull();
    wait(100);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(errorReporter.reportErrorAsync).not.toHaveBeenCalled();
  });

  it("waits for the save the closing page starts on unmount", () => {
    let pending = false;
    setUnsentWorkCheck(() => pending);
    function Form() {
      useEffect(
        () => () => {
          pending = true;
        },
        []
      );
      return <p>Form</p>;
    }
    const tree = (element: ReactElement) => (
      <MemoryRouter>
        <RouteErrorBoundary>{element}</RouteErrorBoundary>
      </MemoryRouter>
    );
    const { rerender } = render(tree(<Form />));
    rerender(tree(<MissingChunk />));
    wait(1000);
    expect(pending).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    pending = false;
    wait(100);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("returns to the error screen when the save takes too long", () => {
    setUnsentWorkCheck(() => true);
    renderThrowing(<MissingChunk />);
    wait(6000);
    expect(reload).not.toHaveBeenCalled();
    expect(errorReporter.reportErrorAsync).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Reload page" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("cancels the reload when the user moves to another page", () => {
    setUnsentWorkCheck(() => true);
    render(
      <MemoryRouter>
        <Link to="/other">Elsewhere</Link>
        <RouteErrorBoundary>
          <Routes>
            <Route path="/" element={<MissingChunk />} />
            <Route path="/other" element={<p>Other page</p>} />
          </Routes>
        </RouteErrorBoundary>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("link", { name: "Elsewhere" }));
    setUnsentWorkCheck(() => false);
    wait(6000);
    expect(screen.getByText("Other page")).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });

  it("offers a full reload right after an automatic one", () => {
    window.sessionStorage.setItem("agribid:chunk-reload", String(Date.now()));
    renderThrowing(<MissingChunk />);
    wait(1000);
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload page" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("never reloads for an ordinary render error", () => {
    renderThrowing(<ThrowingComponent />);
    wait(6000);
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeVisible();
  });
});
