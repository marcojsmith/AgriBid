/** DOM-only setup for the jsdom project. Shared setup: `setup.shared.ts`. */
import "@testing-library/jest-dom";
import { configure } from "@testing-library/react";
import { expect, vi } from "vitest";
import * as matchers from "@testing-library/jest-dom/matchers";

expect.extend(matchers);

// `findBy*` and `waitFor` give up after 1 s by default, which a lazy page can
// exceed on a loaded machine.
configure({ asyncUtilTimeout: 5_000 });

// Some tests under src/ opt into the Node environment and have no window.
if (typeof window !== "undefined") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  // jsdom cannot scroll and says so on every call; a change of page calls this.
  Object.defineProperty(window, "scrollTo", {
    configurable: true,
    writable: true,
    value: () => undefined,
  });
}

// jsdom has no ResizeObserver; Radix primitives (e.g. Switch inside a form) need one.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe(): void {
      // no-op stub
    }
    unobserve(): void {
      // no-op stub
    }
    disconnect(): void {
      // no-op stub
    }
  };
}
