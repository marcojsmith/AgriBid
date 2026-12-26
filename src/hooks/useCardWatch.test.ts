import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { toast } from "sonner";
import { ConvexError } from "convex/values";
import { createElement, StrictMode, type ReactNode } from "react";

import { showToast } from "@/components/ds/showToast";

import { useCardWatch } from "./useCardWatch";

const data = vi.hoisted(() => ({
  signedIn: false,
  identity: undefined as string | undefined,
  locationKey: "start",
  pathname: "/",
  loading: false,
  watched: ["l1"] as string[] | undefined,
  waiting: [] as string[],
  queryArgs: [] as unknown[],
  toggle: vi.fn(),
  navigate: vi.fn(),
  afterWatch: vi.fn(() => Promise.resolve("Watching.")),
}));

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isAuthenticated: data.signedIn,
    isLoading: data.loading,
  }),
  useMutation: () => data.toggle,
  useQuery: (_ref: unknown, args: unknown) => {
    data.queryArgs.push(args);
    return args === "skip" ? undefined : data.watched;
  },
}));

vi.mock("@/hooks/useDisplayedWatches", () => ({
  useDisplayedWatches: (ids: string[], authenticated: boolean) => {
    data.queryArgs.push(authenticated ? ids : "skip");
    return {
      watchedIds: new Set(authenticated ? (data.watched ?? []) : []),
      loadingIds: new Set(data.waiting),
    };
  },
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => data.navigate,
  useLocation: () => ({
    key: data.locationKey,
    pathname: data.pathname,
    search: "",
  }),
}));
vi.mock("@/contexts/watchIdentityContext", () => ({
  useWatchIdentity: () => data.identity,
}));

vi.mock("@/hooks/useWatchAlerts", () => ({
  useWatchAlerts: () => ({
    afterWatch: data.afterWatch,
    promptProps: { open: false },
  }),
}));

vi.mock("@/components/ds/showToast", () => ({ showToast: vi.fn() }));

vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
}));

describe("useCardWatch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    data.signedIn = false;
    data.loading = false;
    data.identity = "user1";
    data.locationKey = "start";
    data.pathname = "/";
    data.watched = ["l1"];
    data.waiting = [];
    data.queryArgs = [];
    data.afterWatch = vi.fn(() => Promise.resolve("Watching."));
  });

  it("skips the watched-lot query and sends a guest to sign in", async () => {
    const { result } = renderHook(() =>
      useCardWatch("/login?callbackUrl=x", [])
    );
    expect(data.queryArgs).toContain("skip");
    expect(result.current.watchedIds.size).toBe(0);
    await act(() => result.current.toggleWatch("l1"));
    expect(toast.info).toHaveBeenCalledWith("Please sign in to watch a lot");
    expect(data.navigate).toHaveBeenCalledWith("/login?callbackUrl=x");
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("reports the watched lots and toasts a watch and an unwatch", async () => {
    data.signedIn = true;
    data.toggle.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { result } = renderHook(() => useCardWatch("/login", []));
    expect(result.current.watchedIds.has("l1")).toBe(true);
    await act(() => result.current.toggleWatch("l2"));
    expect(data.toggle).toHaveBeenCalledWith({
      lotId: "l2",
      viewerId: "user1",
    });
    expect(showToast).toHaveBeenCalledWith("Watching.");
    await act(() => result.current.toggleWatch("l2"));
    expect(toast.success).toHaveBeenCalledWith("Removed from watchlist");
  });

  it("reports a failed watch and passes on the alert prompt", async () => {
    data.signedIn = true;
    data.watched = undefined;
    data.toggle.mockRejectedValueOnce(new Error("x"));
    const { result } = renderHook(() => useCardWatch("/login", []));
    expect(result.current.watchedIds.size).toBe(0);
    await act(() => result.current.toggleWatch("l2"));
    expect(toast.error).toHaveBeenCalledWith("Failed to update watchlist");
    expect(result.current.promptProps).toEqual({ open: false });
  });

  it("says when to try again after a rate limit refusal", async () => {
    data.signedIn = true;
    const message = "Too many watch changes. Try again in 1 second.";
    data.toggle.mockRejectedValueOnce(
      new ConvexError({ code: "RATE_LIMITED", message, retryAfterMs: 1000 })
    );
    const { result } = renderHook(() => useCardWatch("/login", []));
    await act(() => result.current.toggleWatch("l2"));
    expect(toast.error).toHaveBeenCalledWith(message);
  });

  it("lets a resolved guest sign in", async () => {
    const { result } = renderHook(() => useCardWatch("/login", []));
    await act(() => result.current.toggleWatch("l2"));
    expect(data.navigate).toHaveBeenCalledWith("/login");
    expect(toast.info).toHaveBeenCalled();
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("acknowledges one tap while authentication loads and applies it once after resolution", async () => {
    data.loading = true;
    data.toggle.mockResolvedValue(false);
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    await act(() => result.current.toggleWatch("l2"));
    await act(() => result.current.toggleWatch("l2"));
    expect(result.current.loadingIds.has("l2")).toBe(true);
    expect(data.navigate).not.toHaveBeenCalled();
    expect(data.toggle).not.toHaveBeenCalled();

    data.loading = false;
    data.signedIn = true;
    await act(async () => {
      rerender();
      await Promise.resolve();
    });
    expect(data.toggle).toHaveBeenCalledTimes(1);
    expect(data.toggle).toHaveBeenCalledWith({
      lotId: "l2",
      viewerId: "user1",
      watching: true,
    });
  });

  it("expires a pending tap and lets the viewer retry", async () => {
    vi.useFakeTimers();
    data.loading = true;
    const { result, unmount } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    await act(() => result.current.toggleWatch("l2"));
    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Couldn't finish checking your watch. Please try again.",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Sign in" }),
      })
    );
    expect(result.current.loadingIds.size).toBe(0);
    await act(() => result.current.toggleWatch("l2"));
    expect(result.current.loadingIds.has("l2")).toBe(true);
    unmount();
    vi.useRealTimers();
  });

  it("cancels the pending tap on navigation or an account change", async () => {
    data.loading = true;
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    await act(() => result.current.toggleWatch("l2"));
    data.locationKey = "next";
    data.pathname = "/other";
    rerender();
    data.loading = false;
    data.signedIn = true;
    rerender();
    expect(data.toggle).not.toHaveBeenCalled();
    data.loading = true;
    rerender();
    await act(() => result.current.toggleWatch("l2"));
    data.identity = "other";
    rerender();
    data.loading = false;
    rerender();
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("waits for watch state after authentication before applying a tap", async () => {
    data.loading = true;
    data.waiting = ["l2"];
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    await act(() => result.current.toggleWatch("l2"));
    data.loading = false;
    data.signedIn = true;
    rerender();
    expect(data.toggle).not.toHaveBeenCalled();
    data.waiting = [];
    await act(async () => {
      rerender();
      await Promise.resolve();
    });
    expect(data.toggle).toHaveBeenCalledTimes(1);
  });

  it("keeps the intent across a same-page history rewrite", async () => {
    data.loading = true;
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    await act(() => result.current.toggleWatch("l2"));
    data.locationKey = "rewritten";
    rerender();
    data.loading = false;
    data.signedIn = true;
    await act(async () => {
      rerender();
      await Promise.resolve();
    });
    expect(data.toggle).toHaveBeenCalledWith({
      lotId: "l2",
      viewerId: "user1",
      watching: true,
    });
  });

  it("queues a tap while authenticated watch state is loading", async () => {
    data.signedIn = true;
    data.waiting = ["l2"];
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    await act(() => result.current.toggleWatch("l2"));
    expect(result.current.loadingIds.has("l2")).toBe(true);
    data.waiting = [];
    await act(async () => {
      rerender();
      await Promise.resolve();
    });
    expect(data.toggle).toHaveBeenCalledWith({
      lotId: "l2",
      viewerId: "user1",
      watching: true,
    });
  });

  it("cancels when the first resolved identity changes before watch state loads", async () => {
    data.loading = true;
    data.identity = undefined;
    data.waiting = ["l2"];
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    await act(() => result.current.toggleWatch("l2"));
    data.identity = "first";
    data.signedIn = true;
    data.loading = false;
    rerender();
    data.identity = "second";
    data.waiting = [];
    await act(async () => {
      rerender();
      await Promise.resolve();
    });
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("cancels a pending tap when its lot leaves the grid", async () => {
    data.loading = true;
    const { result, rerender } = renderHook(
      ({ ids }) => useCardWatch("/login", ids),
      {
        initialProps: { ids: ["l2"] },
      }
    );
    await act(() => result.current.toggleWatch("l2"));
    rerender({ ids: [] });
    data.loading = false;
    data.signedIn = true;
    await act(async () => {
      rerender({ ids: [] });
      await Promise.resolve();
    });
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("navigates a resolved guest and cancels a tap on unmount", async () => {
    data.loading = true;
    data.identity = undefined;
    const { result, rerender, unmount } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    await act(() => result.current.toggleWatch("l2"));
    data.loading = false;
    await act(async () => {
      rerender();
      await Promise.resolve();
    });
    expect(data.navigate).toHaveBeenCalledWith("/login");
    data.loading = true;
    rerender();
    await act(() => result.current.toggleWatch("l2"));
    unmount();
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("does not toggle a card before its watch state resolves", async () => {
    data.signedIn = true;
    data.waiting = ["l2"];
    const { result } = renderHook(() => useCardWatch("/login", ["l2"]));
    await act(() => result.current.toggleWatch("l2"));
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("ignores a second tap on a lot until the first has finished", async () => {
    data.signedIn = true;
    let finish: (watching: boolean) => void = () => undefined;
    data.toggle.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    const { result } = renderHook(() => useCardWatch("/login", []));
    let first = Promise.resolve();
    act(() => {
      first = result.current.toggleWatch("l2");
    });
    await act(() => result.current.toggleWatch("l2"));
    expect(data.toggle).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish(false);
      await first;
    });
    act(() => {
      void result.current.toggleWatch("l2");
    });
    expect(data.toggle).toHaveBeenCalledTimes(2);
  });

  it("uses current alert feedback after a pending request completes", async () => {
    data.signedIn = true;
    let finish: (value: boolean) => void = () => undefined;
    data.toggle.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    let request = Promise.resolve();
    act(() => {
      request = result.current.toggleWatch("l2");
    });
    const next = vi.fn(() => Promise.resolve("Latest alerts"));
    data.afterWatch = next;
    rerender();
    await act(async () => {
      finish(true);
      await request;
    });
    expect(next).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith("Latest alerts");
  });

  it.each(["unmount", "page", "account"])(
    "suppresses feedback when %s occurs in flight",
    async (change) => {
      data.signedIn = true;
      let finish: (value: boolean) => void = () => undefined;
      data.toggle.mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            finish = resolve;
          })
      );
      const { result, rerender, unmount } = renderHook(() =>
        useCardWatch("/login", ["l2"])
      );
      let request = Promise.resolve();
      act(() => {
        request = result.current.toggleWatch("l2");
      });
      if (change === "unmount") unmount();
      else {
        if (change === "page") data.pathname = "/other";
        else data.identity = "other";
        rerender();
      }
      await act(async () => {
        finish(true);
        await request;
      });
      expect(showToast).not.toHaveBeenCalled();
      expect(data.afterWatch).not.toHaveBeenCalled();
    }
  );

  it("executes a queued watch once in StrictMode", async () => {
    data.loading = true;
    data.toggle.mockResolvedValue(true);
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(StrictMode, null, children);
    const { result, rerender } = renderHook(
      () => useCardWatch("/login", ["l2"]),
      { wrapper }
    );
    await act(() => result.current.toggleWatch("l2"));
    data.loading = false;
    data.signedIn = true;
    await act(async () => {
      rerender();
      await Promise.resolve();
    });
    expect(data.toggle).toHaveBeenCalledTimes(1);
  });

  it("does not deliver stale feedback after leaving and returning to the page", async () => {
    data.signedIn = true;
    let finish: (value: boolean) => void = () => undefined;
    data.toggle.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    let request = Promise.resolve();
    act(() => {
      request = result.current.toggleWatch("l2");
    });
    data.pathname = "/other";
    rerender();
    data.pathname = "/";
    rerender();
    await act(async () => {
      finish(true);
      await request;
    });
    expect(data.afterWatch).not.toHaveBeenCalled();
  });

  it("does not toast if the page changes while alert feedback is loading", async () => {
    data.signedIn = true;
    data.toggle.mockResolvedValue(true);
    let finish: (message: string) => void = () => undefined;
    data.afterWatch = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    const { result, rerender } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    let request = Promise.resolve();
    await act(async () => {
      request = result.current.toggleWatch("l2");
      await Promise.resolve();
    });
    data.pathname = "/other";
    rerender();
    await act(async () => {
      finish("Watching.");
      await request;
    });
    expect(showToast).not.toHaveBeenCalled();
  });
});
