import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useDisplayedWatches } from "./useDisplayedWatches";

const mock = vi.hoisted(
  (): {
    requests: Record<string, { args: { lotIds: string[] } }>;
    answers: Record<string, string[] | undefined>;
    identity: string;
  } => ({
    requests: {},
    answers: {},
    identity: "user1",
  })
);

vi.mock("convex/react", () => ({
  useQueries: (requests: typeof mock.requests) => {
    mock.requests = requests;
    return mock.answers;
  },
}));
vi.mock("@/contexts/watchIdentityContext", () => ({
  useWatchIdentity: () => mock.identity,
}));

describe("useDisplayedWatches", () => {
  beforeEach(() => {
    mock.requests = {};
    mock.answers = {};
    mock.identity = "user1";
  });

  it("does not retain another account's answer while the new account loads", () => {
    const { result, rerender } = renderHook(() =>
      useDisplayedWatches(["a"], true)
    );
    const key = Object.keys(mock.requests)[0];
    mock.answers = { [key]: ["a"] };
    rerender();
    expect(result.current.watchedIds.has("a")).toBe(true);
    mock.identity = "user2";
    mock.answers = {};
    rerender();
    expect(result.current.watchedIds.has("a")).toBe(false);
    expect(result.current.loadingIds.has("a")).toBe(true);
  });

  it("keeps complete page batches stable when more lots load", () => {
    const ids = Array.from({ length: 12 }, (_, i) => `lot${String(i)}`);
    const { rerender } = renderHook(
      ({ displayed }) => useDisplayedWatches(displayed, true),
      { initialProps: { displayed: ids } }
    );
    const first = JSON.stringify(Object.values(mock.requests)[0]);
    rerender({
      displayed: [
        ...ids,
        ...Array.from({ length: 12 }, (_, i) => `later${String(i)}`),
      ],
    });
    expect(Object.keys(mock.requests)).toHaveLength(2);
    expect(JSON.stringify(Object.values(mock.requests)[0])).toBe(first);
    expect(
      Object.values(mock.requests).every((r) => r.args.lotIds.length <= 24)
    ).toBe(true);
  });

  it("retains known hearts while a batch changes and clears them on sign-out", () => {
    const { result, rerender } = renderHook(
      ({ ids, signedIn }) => useDisplayedWatches(ids, signedIn),
      { initialProps: { ids: ["a"], signedIn: true } }
    );
    const key = Object.keys(mock.requests)[0];
    mock.answers = { [key]: ["a"] };
    rerender({ ids: ["a"], signedIn: true });
    expect(result.current.watchedIds.has("a")).toBe(true);
    mock.answers = {};
    rerender({ ids: ["a", "b"], signedIn: true });
    expect(result.current.watchedIds.has("a")).toBe(true);
    expect(result.current.loadingIds.has("b")).toBe(true);
    rerender({ ids: ["a"], signedIn: false });
    expect(result.current.watchedIds.size).toBe(0);
    expect(Object.keys(mock.requests)).toHaveLength(0);
  });
});
