import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useLastLoaded } from "./useLastLoaded";

interface Props {
  value: string | undefined;
  scope: string;
}

/**
 * Renders the hook with the given value and scope.
 *
 * @param initial - The first value and scope
 * @returns The render result, rerenderable with new props
 */
function setup(initial: Props) {
  return renderHook(({ value, scope }: Props) => useLastLoaded(value, scope), {
    initialProps: initial,
  });
}

describe("useLastLoaded", () => {
  it("returns the value while it is defined", () => {
    const { result } = setup({ value: "first", scope: "all" });
    expect(result.current).toBe("first");
  });

  it("keeps the last loaded value while a new read is undefined in the same scope", () => {
    const { result, rerender } = setup({ value: "first", scope: "all" });
    rerender({ value: undefined, scope: "all" });
    expect(result.current).toBe("first");
  });

  it("returns undefined, not the old scope's value, when the scope changes", () => {
    const { result, rerender } = setup({ value: "first", scope: "all" });
    rerender({ value: undefined, scope: "bids" });
    expect(result.current).toBeUndefined();
  });

  it("returns the new value as soon as it arrives", () => {
    const { result, rerender } = setup({ value: "first", scope: "all" });
    rerender({ value: undefined, scope: "all" });
    rerender({ value: "second", scope: "all" });
    expect(result.current).toBe("second");
  });

  it("is undefined before anything has loaded", () => {
    const { result } = setup({ value: undefined, scope: "all" });
    expect(result.current).toBeUndefined();
  });
});
