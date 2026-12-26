import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useDisplayedWatches } from "./useDisplayedWatches";

const mock = vi.hoisted(
  (): {
    requests: Record<string, { args: { lotIds: string[] } }>;
    answers: Record<string, string[] | undefined | null>;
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
  it("never reuses a surviving group's key after removals and re-additions", () => {
    const { rerender, result } = renderHook(
      ({ ids }) => useDisplayedWatches(ids, true),
      { initialProps: { ids: ["a"] } }
    );
    for (const ids of [
      ["a", "b"],
      ["a", "b", "c"],
      ["b", "c"],
      ["a", "b", "c"],
    ])
      rerender({ ids });
    const groups = Object.entries(mock.requests);
    const all = groups.flatMap(([, request]) => request.args.lotIds);
    expect(all.sort()).toEqual(["a", "b", "c"]);
    mock.answers = Object.fromEntries(
      groups.map(([key, request]) => [
        key,
        request.args.lotIds.filter((id) => id === "b"),
      ])
    );
    rerender({ ids: ["a", "b", "c"] });
    expect([...result.current.watchedIds]).toEqual(["b"]);
  });
  it("bounds the number of groups after repeated one-at-a-time replacements", () => {
    let ids = Array.from(
      { length: 24 },
      (_, i) => `old${String(i).padStart(2, "0")}`
    );
    const { rerender } = renderHook(
      ({ displayed }) => useDisplayedWatches(displayed, true),
      { initialProps: { displayed: ids } }
    );
    for (let i = 0; i < 24; i++) {
      ids = [...ids.slice(1), `new${String(i).padStart(2, "0")}`];
      rerender({ displayed: ids });
    }
    expect(Object.keys(mock.requests).length).toBeLessThanOrEqual(4);
  });
  it("keeps unaffected batches unchanged when an early card disappears or moves", () => {
    const ids = Array.from(
      { length: 48 },
      (_, i) => `id${String(i).padStart(2, "0")}`
    );
    const { rerender } = renderHook(
      ({ displayed }) => useDisplayedWatches(displayed, true),
      { initialProps: { displayed: ids } }
    );
    const before = Object.values(mock.requests).map((request) =>
      JSON.stringify(request)
    );
    rerender({ displayed: ids.slice(1) });
    const after = Object.values(mock.requests).map((request) =>
      JSON.stringify(request)
    );
    expect(after.filter((request) => before.includes(request))).toHaveLength(3);
    rerender({ displayed: [...ids.slice(24), ...ids.slice(1, 24)] });
    expect(
      Object.values(mock.requests).map((request) => JSON.stringify(request))
    ).toEqual(after);
  });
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

  it("clears cached state on an identity mismatch", () => {
    const { result, rerender } = renderHook(() =>
      useDisplayedWatches(["a"], true)
    );
    const key = Object.keys(mock.requests)[0];
    mock.answers = { [key]: ["a"] };
    rerender();
    mock.answers = { [key]: null };
    rerender();
    expect(result.current.watchedIds.has("a")).toBe(false);
    expect(result.current.loadingIds.has("a")).toBe(true);
  });

  it("keeps known cards usable while new IDs load", () => {
    const { result, rerender } = renderHook(
      ({ ids }) => useDisplayedWatches(ids, true),
      { initialProps: { ids: ["a", "b"] } }
    );
    const key = Object.keys(mock.requests)[0];
    mock.answers = { [key]: ["a"] };
    rerender({ ids: ["a", "b"] });
    mock.answers = {};
    rerender({ ids: ["a", "c"] });
    expect(result.current.watchedIds.has("a")).toBe(true);
    expect(result.current.loadingIds.has("a")).toBe(false);
    expect(result.current.loadingIds.has("c")).toBe(true);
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
