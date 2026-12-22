import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { useTimeReached } from "./useTimeReached";

const NOW = 1_000_000_000_000;

describe("useTimeReached", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits again when the timer fires before the clock gets there", () => {
    const { result } = renderHook(() => useTimeReached(NOW + 1_000));

    // The clock slips back, so the timer fires 10 ms early.
    vi.setSystemTime(NOW - 10);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(result.current).toBe(true);
  });

  it("answers for a new, already passed time from the first render", () => {
    const seen: boolean[] = [];
    const { rerender } = renderHook(
      ({ time }) => {
        const reached = useTimeReached(time);
        seen.push(reached);
        return reached;
      },
      { initialProps: { time: NOW - 1 } }
    );

    vi.setSystemTime(NOW + 5_000);
    rerender({ time: NOW + 1_000 });

    expect(seen).not.toContain(false);
  });

  it("is not stale when the same time returns after undefined", () => {
    const seen: boolean[] = [];
    const initialProps: { time: number | undefined } = { time: NOW + 1_000 };
    const { rerender } = renderHook(
      ({ time }: { time: number | undefined }) => {
        const reached = useTimeReached(time);
        seen.push(reached);
        return reached;
      },
      { initialProps }
    );

    rerender({ time: undefined });
    vi.setSystemTime(NOW + 5_000);
    seen.length = 0;
    rerender({ time: NOW + 1_000 });

    expect(seen).not.toContain(false);
  });

  it("never reaches NaN and sets no timer for it", () => {
    const { result } = renderHook(() => useTimeReached(Number.NaN));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
