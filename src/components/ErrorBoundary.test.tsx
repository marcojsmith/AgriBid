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

import * as errorReporter from "@/lib/error-reporter";
import { setUnsentWorkCheck } from "@/lib/chunkReload";

import { ErrorBoundary } from "./ErrorBoundary";

vi.mock("@/lib/error-reporter", () => ({
  reportErrorAsync: vi.fn(),
}));

const ThrowError = () => {
  throw new Error("Test error rendering");
};

describe("ErrorBoundary", () => {
  let consoleErrorSpy: MockInstance<typeof console.error> | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {
      return undefined;
    });
  });

  afterEach(() => {
    consoleErrorSpy?.mockRestore();
    vi.unstubAllGlobals();
  });

  it("renders children when there is no error", () => {
    render(
      <ErrorBoundary>
        <div>Normal content</div>
      </ErrorBoundary>
    );

    expect(screen.getByText("Normal content")).toBeInTheDocument();
  });

  it("renders fallback UI and reports error when a child throws", () => {
    render(
      <ErrorBoundary>
        <ThrowError />
      </ErrorBoundary>
    );

    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(screen.getByText("Reload Page")).toBeInTheDocument();
    expect(screen.getByText("Go Back")).toBeInTheDocument();

    expect(errorReporter.reportErrorAsync).toHaveBeenCalledTimes(1);

    const [error, context] = vi.mocked(errorReporter.reportErrorAsync).mock
      .calls[0];
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Test error rendering");
    expect(context?.additionalInfo?.componentStack).toBeDefined();
  });

  it("handles string errors thrown by children", () => {
    const ThrowString = () => {
      throw "String error" as unknown as Error;
    };

    render(
      <ErrorBoundary>
        <ThrowString />
      </ErrorBoundary>
    );

    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(errorReporter.reportErrorAsync).toHaveBeenCalledWith(
      "String error",
      expect.any(Object)
    );
  });

  it("renders with a generic message if error has no message", () => {
    const ThrowEmpty = () => {
      throw new Error("");
    };

    render(
      <ErrorBoundary>
        <ThrowEmpty />
      </ErrorBoundary>
    );

    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
  });

  it("provides functional reload and go back buttons", () => {
    const reloadSpy = vi.fn();
    const backSpy = vi.fn();

    vi.stubGlobal("location", { reload: reloadSpy });
    vi.stubGlobal("history", { back: backSpy });

    render(
      <ErrorBoundary>
        <ThrowError />
      </ErrorBoundary>
    );

    fireEvent.click(screen.getByText("Reload Page"));
    expect(reloadSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByText("Go Back"));
    expect(backSpy).toHaveBeenCalled();
  });

  it("stringifies non-Error throwables", () => {
    const ThrowObject = () => {
      throw { code: "E_BOOM" } as unknown as Error;
    };

    render(
      <ErrorBoundary>
        <ThrowObject />
      </ErrorBoundary>
    );

    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(errorReporter.reportErrorAsync).toHaveBeenCalledWith(
      { code: "E_BOOM" },
      expect.any(Object)
    );
  });

  it("falls back to a generic message when the throwable cannot be serialized", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const ThrowCyclic = () => {
      throw cyclic as unknown as Error;
    };

    render(
      <ErrorBoundary>
        <ThrowCyclic />
      </ErrorBoundary>
    );

    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(errorReporter.reportErrorAsync).toHaveBeenCalledWith(
      cyclic,
      expect.any(Object)
    );
  });
});

describe("ErrorBoundary with a page file that no longer exists", () => {
  const reload = vi.fn();

  const MissingChunk = () => {
    throw new TypeError("Importing a module script failed.");
  };

  const renderMissing = () =>
    render(
      <ErrorBoundary>
        <MissingChunk />
      </ErrorBoundary>
    );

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

  it("reloads, then shows the error screen if that did not help", () => {
    const first = renderMissing();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading the latest version..."
    );
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(reload).toHaveBeenCalledTimes(1);
    first.unmount();
    renderMissing();
    expect(screen.getByRole("button", { name: "Reload Page" })).toBeVisible();
  });

  it("returns to the error screen when a save never finishes", () => {
    setUnsentWorkCheck(() => true);
    renderMissing();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Reload Page" })).toBeVisible();
    expect(errorReporter.reportErrorAsync).toHaveBeenCalledTimes(1);
  });
});
