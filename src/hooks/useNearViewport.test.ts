import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useNearViewport } from "./useNearViewport";

/**
 * Stands in for `IntersectionObserver`.
 *
 * @returns The observers the hook created, with a way to report an intersection
 */
function stubObserver() {
  const observers: {
    report: (isIntersecting: boolean) => void;
    options?: IntersectionObserverInit;
    disconnect: ReturnType<typeof vi.fn>;
  }[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      disconnect = vi.fn();
      observe = vi.fn();
      constructor(
        callback: (entries: { isIntersecting: boolean }[]) => void,
        options?: IntersectionObserverInit
      ) {
        observers.push({
          report: (isIntersecting) => {
            callback([{ isIntersecting }]);
          },
          options,
          disconnect: this.disconnect,
        });
      }
    }
  );
  return observers;
}

describe("useNearViewport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("turns true when the element approaches the screen, and stays true", () => {
    const observers = stubObserver();
    const { result } = renderHook(() => useNearViewport());
    expect(result.current[1]).toBe(false);

    act(() => {
      result.current[0](document.createElement("div"));
    });
    act(() => {
      observers[0].report(false);
    });
    expect(result.current[1]).toBe(false);

    act(() => {
      observers[0].report(true);
    });
    expect(result.current[1]).toBe(true);
    // Nothing left to watch for.
    expect(observers[0].disconnect).toHaveBeenCalled();
    expect(observers).toHaveLength(1);
  });

  it("looks ahead below the screen and counts anything already above it", () => {
    const observers = stubObserver();
    const { result } = renderHook(() => useNearViewport());
    act(() => {
      result.current[0](document.createElement("div"));
    });

    // A jump to the foot of the page skips the element: the top margin keeps
    // it counted.
    expect(observers[0].options?.rootMargin).toBe("100000px 0px 600px 0px");
  });

  it("disconnects when unmounted", () => {
    const observers = stubObserver();
    const { result, unmount } = renderHook(() => useNearViewport());
    act(() => {
      result.current[0](document.createElement("div"));
    });
    unmount();
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  it("is true at once where the browser cannot observe", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const { result } = renderHook(() => useNearViewport());
    expect(result.current[1]).toBe(false);
    act(() => {
      result.current[0](document.createElement("div"));
    });
    expect(result.current[1]).toBe(true);
  });
});
