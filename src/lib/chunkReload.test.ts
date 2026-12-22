import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isChunkLoadError, reloadOnceForStaleChunk } from "./chunkReload";

const chunkError = new TypeError(
  "Failed to fetch dynamically imported module: https://x/assets/a-1.js"
);

describe("chunkReload", () => {
  const reload = vi.fn();

  beforeEach(() => {
    reload.mockClear();
    window.sessionStorage.clear();
    vi.stubGlobal("location", { reload });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    "Failed to fetch dynamically imported module: /assets/a.js",
    "error loading dynamically imported module: /assets/a.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/a.css",
  ])("recognises %s", (message) => {
    expect(isChunkLoadError(new Error(message))).toBe(true);
  });

  it("ignores ordinary errors and non-errors", () => {
    expect(reloadOnceForStaleChunk(new Error("Cannot read x"))).toBe(false);
    expect(reloadOnceForStaleChunk("Importing a module script failed")).toBe(
      false
    );
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once and never again", () => {
    expect(reloadOnceForStaleChunk(chunkError)).toBe(true);
    expect(reloadOnceForStaleChunk(chunkError)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload while offline", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(reloadOnceForStaleChunk(chunkError)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(["getItem", "setItem"] as const)(
    "does not reload when sessionStorage %s throws",
    (method) => {
      vi.stubGlobal("sessionStorage", {
        getItem: () => null,
        setItem: () => undefined,
        [method]: () => {
          throw new Error("blocked");
        },
      });
      expect(reloadOnceForStaleChunk(chunkError)).toBe(false);
      expect(reload).not.toHaveBeenCalled();
    }
  );
});
