import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { toast } from "sonner";
import { ConvexError } from "convex/values";

import { showToast } from "@/components/ds/showToast";

import { useCardWatch } from "./useCardWatch";

const data = vi.hoisted(() => ({
  signedIn: false,
  loading: false,
  watched: ["l1"] as string[] | undefined,
  waiting: [] as string[],
  queryArgs: [] as unknown[],
  toggle: vi.fn(),
  navigate: vi.fn(),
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

vi.mock("react-router-dom", () => ({ useNavigate: () => data.navigate }));

vi.mock("@/hooks/useWatchAlerts", () => ({
  useWatchAlerts: () => ({
    afterWatch: () => Promise.resolve("Watching."),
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
    data.watched = ["l1"];
    data.waiting = [];
    data.queryArgs = [];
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
    expect(data.toggle).toHaveBeenCalledWith({ lotId: "l2" });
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

  it("lets a guest sign in while authentication loads", async () => {
    data.loading = true;
    const { result } = renderHook(() => useCardWatch("/login", []));
    await act(() => result.current.toggleWatch("l2"));
    expect(data.navigate).toHaveBeenCalledWith("/login");
    expect(toast.info).toHaveBeenCalled();
    expect(data.toggle).not.toHaveBeenCalled();
  });

  it("holds a likely signed-in visitor, then offers loading feedback", async () => {
    vi.useFakeTimers();
    document.cookie = "__client_uat=123; path=/";
    data.loading = true;
    const { result, unmount } = renderHook(() =>
      useCardWatch("/login", ["l2"])
    );
    expect(result.current.loadingIds.has("l2")).toBe(true);
    await act(() => result.current.toggleWatch("l2"));
    act(() => vi.advanceTimersByTime(10_000));
    await act(() => result.current.toggleWatch("l2"));
    expect(data.navigate).toHaveBeenCalledWith("/login");
    expect(toast.info).toHaveBeenCalledWith(
      "Sign-in is taking longer than expected. Please sign in again."
    );
    unmount();
    document.cookie = "__client_uat=; path=/; max-age=0";
    vi.useRealTimers();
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
});
