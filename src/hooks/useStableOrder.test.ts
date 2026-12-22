import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MOVED_TAP_GUARD_MS, useStableOrder } from "./useStableOrder";

const rows = (...ids: string[]) => ids.map((_id) => ({ _id }));

describe("useStableOrder", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    return renderHook(
      (p: { list: { _id: string }[]; locked: boolean }) =>
        useStableOrder(p.list, p.locked),
      { initialProps: { list: rows("a", "b", "c"), locked: false } }
    );
  }
  const ids = (hook: ReturnType<typeof setup>) =>
    hook.result.current.rows.map((r) => r._id);

  it("follows the sorted order while unlocked and marks what moved", () => {
    const hook = setup();
    expect(hook.result.current.movedRecently("a")).toBe(false);
    hook.rerender({ list: rows("b", "a", "c"), locked: false });
    expect(ids(hook)).toEqual(["b", "a", "c"]);
    expect(hook.result.current.movedRecently("a")).toBe(true);
    expect(hook.result.current.movedRecently("c")).toBe(false);
    act(() => {
      vi.advanceTimersByTime(0);
    });
    vi.setSystemTime(1_000_000 + MOVED_TAP_GUARD_MS);
    expect(hook.result.current.movedRecently("a")).toBe(false);
  });

  it("holds the order while locked, then sorts on release", () => {
    const hook = setup();
    hook.rerender({ list: rows("c", "a", "b"), locked: true });
    expect(ids(hook)).toEqual(["a", "b", "c"]);
    hook.rerender({ list: rows("d", "c", "a"), locked: true });
    expect(ids(hook)).toEqual(["a", "c", "d"]);
    // "c" shifted up when "b" left.
    expect(hook.result.current.movedRecently("c")).toBe(true);
    hook.rerender({ list: rows("d", "c", "a"), locked: false });
    expect(ids(hook)).toEqual(["d", "c", "a"]);
  });
});
