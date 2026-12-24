import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GUEST_HOLD_LIMIT_MS, useGuestHold } from "./useGuestHold";

const setCookie = (value: string) => {
  document.cookie = `__client_uat=${value}; path=/`;
};

const render = (loading: boolean) =>
  renderHook(({ authLoading }) => useGuestHold(authLoading), {
    initialProps: { authLoading: loading },
  });

describe("useGuestHold", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.cookie = "__client_uat=; path=/; max-age=0";
  });

  it("does not hold a guest with no cookie", () => {
    expect(render(true).result.current).toBe(false);
  });

  it("does not hold a guest whose cookie is 0", () => {
    setCookie("0");
    expect(render(true).result.current).toBe(false);
  });

  it("holds while sign-in loads for a browser that was signed in", () => {
    setCookie("1700000000");
    expect(render(true).result.current).toBe(true);
  });

  it("lets go once sign-in has resolved, whatever the cookie says", () => {
    setCookie("1700000000");
    const { result, rerender } = render(true);
    rerender({ authLoading: false });
    expect(result.current).toBe(false);
  });

  it("gives up after the limit when sign-in never loads", () => {
    setCookie("1700000000");
    const { result } = render(true);
    act(() => {
      vi.advanceTimersByTime(GUEST_HOLD_LIMIT_MS - 1);
    });
    expect(result.current).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(false);
  });
});
