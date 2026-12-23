import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDebouncedText } from "./useDebouncedText";

const render = (initial = "") =>
  renderHook(() => useDebouncedText(initial, 300));

describe("useDebouncedText", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts settled on the initial text", () => {
    const { result } = render("case");
    expect(result.current.text).toBe("case");
    expect(result.current.settled).toBe("case");
  });

  it("shows typed text at once and settles after a quiet spell", () => {
    const { result } = render();
    act(() => {
      result.current.type("fo");
    });
    expect(result.current.text).toBe("fo");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    act(() => {
      result.current.type("for");
    });
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(result.current.settled).toBe("");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.settled).toBe("for");
  });

  it("settles blank text at once", () => {
    const { result } = render("ford");
    act(() => {
      result.current.type("  ");
    });
    expect(result.current.settled).toBe("  ");
  });

  it("replace applies at once and drops a pending keystroke", () => {
    const { result } = render();
    act(() => {
      result.current.type("fo");
    });
    act(() => {
      result.current.replace("case");
    });
    expect(result.current.text).toBe("case");
    expect(result.current.settled).toBe("case");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.settled).toBe("case");
  });
});
