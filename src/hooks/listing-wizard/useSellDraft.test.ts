import { act, renderHook } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mutationMock, resetConvexState } from "@/pages/register/testing";
import type { SellDraft } from "@/lib/sellForm";

import { useSellDraft } from "./useSellDraft";

vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  return { useQuery: t.mockUseQuery, useMutation: t.mockUseMutation };
});

const saveDraftRef = api.auctions.mutations.create.saveDraft;

/**
 * A saved draft.
 *
 * @returns The draft
 */
function savedDraft(): SellDraft {
  return {
    lotId: "lot1" as SellDraft["lotId"],
    status: "draft",
    title: "Case JX45T",
    categoryId: null,
    make: "Case",
    model: "JX45T",
    year: 2012,
    operatingHours: 3000,
    location: "",
    province: null,
    startingPrice: 0,
    reservePrice: 0,
    reserveChoice: null,
    conditionChecklist: null,
    powerKw: null,
    drive: null,
    transmission: null,
    frontTyrePct: null,
    rearTyrePct: null,
    serialNumber: null,
    coldStartVideo: null,
    coldStartVideoUrl: null,
    images: { additional: [] },
    imageAngles: {},
    photos: [],
    photoCount: 0,
    collectionAddress: null,
    rejectionReason: null,
    rejectedAt: null,
    updatedAt: 1000,
  };
}

beforeEach(() => {
  resetConvexState();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The hook's `update`. */
type Update = ReturnType<typeof useSellDraft>["update"];

describe("useSellDraft", () => {
  it("creates the lot on the first change, once, and saves later changes to it", async () => {
    let finish: (id: string) => void = () => undefined;
    const save = mutationMock(saveDraftRef);
    save.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    save.mockResolvedValue("new1");
    const onCreated = vi.fn();
    const { result } = renderHook(() =>
      useSellDraft({ initial: null, onCreated })
    );
    expect(result.current.saveState).toBe("idle");

    act(() => {
      result.current.update({ make: "Case" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(result.current.saveState).toBe("saving");
    // A change while the first save runs waits for it.
    act(() => {
      result.current.update((f) => ({ ...f, model: "JX45T" }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).not.toHaveProperty("lotId");

    await act(async () => {
      finish("new1");
      await vi.runAllTimersAsync();
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[0]).toMatchObject({
      lotId: "new1",
      model: "JX45T",
    });
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledWith("new1");
    expect(result.current.lotId).toBe("new1");
    expect(result.current.saveState).toBe("saved");
    expect(result.current.savedAt).not.toBeNull();
  });

  it("resumes a draft and flushes only when something changed", async () => {
    const save = mutationMock(saveDraftRef);
    save.mockResolvedValue("lot1");
    const { result } = renderHook(() =>
      useSellDraft({ initial: savedDraft() })
    );
    expect(result.current.form.make).toBe("Case");
    expect(result.current.savedAt).toBe(1000);
    await act(async () => {
      await expect(result.current.flush()).resolves.toBe("lot1");
    });
    expect(save).not.toHaveBeenCalled();

    act(() => {
      result.current.update({ hours: "3100" });
    });
    await act(async () => {
      await result.current.flush();
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ lotId: "lot1", operatingHours: 3100 })
    );
  });

  it("shows a failed save and tries again on the next flush", async () => {
    const save = mutationMock(saveDraftRef);
    save.mockRejectedValueOnce(new Error("offline"));
    save.mockResolvedValue("lot1");
    const { result } = renderHook(() =>
      useSellDraft({ initial: savedDraft() })
    );
    act(() => {
      result.current.update({ make: "Case IH" });
    });
    await act(async () => {
      await expect(result.current.flush()).rejects.toThrow("offline");
    });
    expect(result.current.saveState).toBe("error");
    expect(result.current.saveError).toBe("offline");
    await act(async () => {
      await result.current.flush();
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.saveState).toBe("saved");
    expect(result.current.saveError).toBeNull();
  });

  it("saves unsaved changes when it unmounts", () => {
    const save = mutationMock(saveDraftRef);
    save.mockResolvedValue("lot1");
    const { result, unmount } = renderHook(() =>
      useSellDraft({ initial: savedDraft() })
    );
    act(() => {
      result.current.update({ make: "Case IH" });
    });
    unmount();
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("useSellDraft, PR #453 round 2", () => {
  it("P2-5. never reports the new lot once the wizard has closed", async () => {
    let finish: (id: string) => void = () => undefined;
    mutationMock(saveDraftRef).mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    const onCreated = vi.fn();
    const { result, unmount } = renderHook(() =>
      useSellDraft({ initial: null, onCreated })
    );
    act(() => {
      result.current.update({ make: "Case" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    // The seller leaves while the first save is still running.
    unmount();
    await act(async () => {
      finish("late1");
      await Promise.resolve();
    });
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("clears a spec only after it was blanked since the last save", async () => {
    const save = mutationMock(saveDraftRef).mockResolvedValue("lot1");
    const { result } = renderHook(() => useSellDraft({ initial: null }));
    const saveWith = async (serialNumber: string) => {
      act(() => {
        result.current.update({ serialNumber });
      });
      await act(async () => {
        await result.current.flush();
      });
    };

    await saveWith("");
    expect(save.mock.lastCall?.[0]).not.toHaveProperty("serialNumber");
    await saveWith("SN1");
    await saveWith("");
    expect(save.mock.lastCall?.[0]).toMatchObject({ serialNumber: null });
    await saveWith("");
    expect(save.mock.lastCall?.[0]).not.toHaveProperty("serialNumber");
  });

  it("sends photo angles only when the seller's photos change", async () => {
    const save = mutationMock(saveDraftRef).mockResolvedValue("lot1");
    const initial = {
      ...savedDraft(),
      photos: [{ ref: "a", url: null, angle: "front", uploaded: true }],
      images: { front: "a", additional: [] },
      imageAngles: { a: "front" },
    } as SellDraft;
    const { result } = renderHook(() => useSellDraft({ initial }));
    const saveChange = async (change: Parameters<Update>[0]) => {
      act(() => {
        result.current.update(change);
      });
      await act(async () => {
        await result.current.flush();
      });
      return save.mock.lastCall?.[0];
    };

    // An admin may have re-captioned a photo since this form was opened.
    expect(await saveChange({ make: "Claas" })).not.toHaveProperty(
      "imageAngles"
    );
    expect(await saveChange({ photos: { front: "b" } })).toMatchObject({
      imageAngles: { b: "front" },
    });
    expect(await saveChange({ model: "Arion" })).not.toHaveProperty(
      "imageAngles"
    );
    expect(await saveChange({ photos: {} })).toMatchObject({ imageAngles: {} });
  });

  it("sends the angles of an old draft that has none stored", async () => {
    const save = mutationMock(saveDraftRef).mockResolvedValue("lot1");
    const initial = {
      ...savedDraft(),
      photos: [{ ref: "a", url: null, angle: null, uploaded: true }],
      images: { front: "a", additional: [] },
      imageAngles: {},
    } as SellDraft;
    const { result } = renderHook(() => useSellDraft({ initial }));
    act(() => {
      result.current.update({ make: "Claas" });
    });
    await act(async () => {
      await result.current.flush();
    });
    expect(save.mock.lastCall?.[0]).toMatchObject({
      imageAngles: { a: "front" },
    });
  });

  const resume = (
    photos: [string, string | null][],
    images: SellDraft["images"],
    imageAngles: SellDraft["imageAngles"]
  ): SellDraft =>
    ({
      ...savedDraft(),
      photos: photos.map(([ref, angle]) => ({
        ref,
        url: null,
        angle,
        uploaded: true,
      })),
      images,
      imageAngles,
    }) as SellDraft;

  const saveTwice = async (initial: SellDraft) => {
    const save = mutationMock(saveDraftRef).mockResolvedValue("lot1");
    const { result } = renderHook(() => useSellDraft({ initial }));
    for (const make of ["Claas", "Deutz"]) {
      act(() => {
        result.current.update({ make });
      });
      await act(async () => {
        await result.current.flush();
      });
    }
    return save.mock.calls.map(([args]) => args as Record<string, unknown>);
  };

  it("sends the angles once when only some photos have one stored", async () => {
    const [first, second] = await saveTwice(
      resume(
        [
          ["a", null],
          ["b", "rear"],
        ],
        { front: "a", rear: "b", additional: [] },
        { b: "rear" }
      )
    );
    expect(first).toMatchObject({ imageAngles: { a: "front", b: "rear" } });
    expect(second).not.toHaveProperty("imageAngles");
  });

  it("does not resend angles over a duplicate or stale stored caption", async () => {
    // The form shows one photo per shot, so it computes fewer captions than
    // are stored. Sending them would undo an admin's fix made since opening.
    const calls = await saveTwice(
      resume(
        [
          ["a", "front"],
          ["b", "front"],
        ],
        { front: "a", additional: ["b"] },
        { a: "front", b: "front", gone: "rear" }
      )
    );
    for (const args of calls) expect(args).not.toHaveProperty("imageAngles");
  });
});

describe("useSellDraft, saving too often", () => {
  const refused = new ConvexError({
    code: "RATE_LIMITED",
    message: "Too many saves. Try again in 30 seconds.",
    retryAfterMs: 30_000,
  });

  it("keeps the typed data and saves it by itself once allowed", async () => {
    const save = mutationMock(saveDraftRef);
    save.mockRejectedValueOnce(refused);
    save.mockResolvedValue("lot1");
    const { result } = renderHook(() =>
      useSellDraft({ initial: savedDraft() })
    );

    act(() => {
      result.current.update({ make: "Massey" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(result.current.saveState).toBe("error");
    expect(result.current.saveError).toBe(
      "Too many saves. Try again in 30 seconds. Your changes are kept and will save automatically."
    );
    expect(result.current.form.make).toBe("Massey");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ lotId: "lot1", make: "Massey" })
    );
    expect(result.current.saveState).toBe("saved");
    expect(result.current.saveError).toBeNull();
  });

  it("still saves when the wizard closed while waiting", async () => {
    const save = mutationMock(saveDraftRef);
    save.mockRejectedValueOnce(refused);
    save.mockRejectedValueOnce(refused);
    save.mockResolvedValue("lot1");
    const { result, unmount } = renderHook(() =>
      useSellDraft({ initial: savedDraft() })
    );
    act(() => {
      result.current.update({ make: "Massey" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(save).toHaveBeenCalledTimes(3);
  });
});

describe("useSellDraft, a retry left behind", () => {
  it("is dropped once the draft is saved by a reopened wizard", async () => {
    const save = mutationMock(saveDraftRef);
    save.mockRejectedValueOnce(
      new ConvexError({
        code: "RATE_LIMITED",
        message: "Too many saves. Try again in 30 seconds.",
        retryAfterMs: 30_000,
      })
    );
    save.mockResolvedValue("lot1");
    const first = renderHook(() => useSellDraft({ initial: savedDraft() }));
    act(() => {
      first.result.current.update({ make: "Massey" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    // The close-time save is refused too.
    save.mockRejectedValueOnce(
      new ConvexError({
        code: "RATE_LIMITED",
        message: "Too many saves. Try again in 29 seconds.",
        retryAfterMs: 29_000,
      })
    );
    await act(async () => {
      first.unmount();
      await Promise.resolve();
    });

    const second = renderHook(() => useSellDraft({ initial: savedDraft() }));
    act(() => {
      second.result.current.update({ make: "Deere" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ make: "Deere" })
    );
  });
});
