import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_KEY,
  CHUNK_RELOAD_WAIT_MS,
  isChunkLoadError,
  scheduleStaleChunkReload,
  setUnsentWorkCheck,
} from "./chunkReload";

const chunkError = new TypeError(
  "Failed to fetch dynamically imported module: https://x/assets/a-1.js"
);

describe("chunkReload", () => {
  const reload = vi.fn();
  const abandon = vi.fn();
  const schedule = (error: unknown = chunkError) =>
    scheduleStaleChunkReload(error, abandon);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    window.sessionStorage.clear();
    setUnsentWorkCheck(() => false);
    vi.stubGlobal("location", { reload });
  });

  afterEach(() => {
    vi.useRealTimers();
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
    expect(schedule(new Error("Cannot read x"))).toBeNull();
    expect(schedule("Importing a module script failed")).toBeNull();
    vi.runAllTimers();
    expect(reload).not.toHaveBeenCalled();
  });

  it("waits a tick before reloading, so unmount effects can run", () => {
    expect(schedule()).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("holds the reload while a save is pending, then runs it", () => {
    let pending = true;
    setUnsentWorkCheck(() => pending);
    schedule();
    vi.advanceTimersByTime(2000);
    expect(reload).not.toHaveBeenCalled();
    pending = false;
    vi.advanceTimersByTime(100);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(abandon).not.toHaveBeenCalled();
  });

  it("gives up when the save never finishes", () => {
    setUnsentWorkCheck(() => true);
    schedule();
    vi.advanceTimersByTime(CHUNK_RELOAD_WAIT_MS + 100);
    expect(abandon).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("can be cancelled", () => {
    schedule()?.();
    vi.runAllTimers();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads again only after ten minutes", () => {
    schedule();
    vi.runAllTimers();
    vi.advanceTimersByTime(CHUNK_RELOAD_COOLDOWN_MS - 1000);
    expect(schedule()).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(schedule()).not.toBeNull();
    vi.runAllTimers();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it.each(["", "soon", "12abc"])(
    "does not reload when the stored value is %j",
    (value) => {
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, value);
      expect(schedule()).toBeNull();
    }
  );

  it("does not reload while offline", () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(schedule()).toBeNull();
    online.mockReturnValue(true);
    schedule();
    online.mockReturnValue(false);
    vi.runAllTimers();
    expect(abandon).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not reload when sessionStorage cannot be read", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    expect(schedule()).toBeNull();
  });

  it("gives up when the attempt cannot be recorded", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("blocked");
      },
    });
    schedule();
    vi.runAllTimers();
    expect(abandon).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});
