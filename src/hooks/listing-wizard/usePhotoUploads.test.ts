import { act, renderHook } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  actionMock,
  mutationMock,
  resetConvexState,
} from "@/pages/register/testing";

import { UPLOAD_CANT_BE_USED } from "../../../convex/constants";
import { PHOTO_SIZES_TIMEOUT_MS } from "./uploadPhotoSizes";
import { usePhotoUploads } from "./usePhotoUploads";

const m = vi.hoisted(() => ({
  upload: vi.fn(),
  resize: vi.fn(),
  sizes: vi.fn(),
  toast: vi.fn(),
  duration: vi.fn(),
}));

vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  return {
    useQuery: t.mockUseQuery,
    useMutation: t.mockUseMutation,
    useAction: t.mockUseAction,
  };
});
vi.mock("@/lib/uploadWithProgress", () => ({ uploadWithProgress: m.upload }));
vi.mock("@/lib/image-resize", () => ({
  resizeImageFile: m.resize,
  createPhotoSizes: m.sizes,
}));
vi.mock("@/components/ds/showToast", () => ({ showToast: m.toast }));
vi.mock("@/lib/videoDuration", () => ({ readVideoDuration: m.duration }));

const photo = new File(["x"], "front.jpg", { type: "image/jpeg" });
const video = new File(["v"], "start.mp4", { type: "video/mp4" });

beforeEach(() => {
  resetConvexState();
  vi.clearAllMocks();
  m.resize.mockImplementation((file: File) => Promise.resolve(file));
  m.duration.mockResolvedValue(20);
  m.sizes.mockResolvedValue(null);
  mutationMock(
    api.auctions.mutations.create.generateUploadUrl
  ).mockResolvedValue("https://up");
  URL.createObjectURL = vi.fn(() => "blob:front");
  URL.revokeObjectURL = vi.fn();
});

/**
 * Renders the hook.
 *
 * @returns The hook result and the onUploaded spy
 */
function setup() {
  const onUploaded = vi.fn();
  const hook = renderHook(() =>
    usePhotoUploads({ savedPreviews: { old: "https://old" }, onUploaded })
  );
  return { ...hook, onUploaded };
}

describe("usePhotoUploads", () => {
  it("drops a refused file and says why, keeping the form as it was", async () => {
    m.upload.mockResolvedValue("s1");
    actionMock(api.uploadChecks.checkUpload).mockResolvedValue("Not a photo.");
    const { result, onUploaded } = setup();

    await act(async () => {
      await result.current.upload("front", photo);
    });

    expect(m.toast).toHaveBeenCalledWith("Not a photo.", "error");
    expect(onUploaded).not.toHaveBeenCalled();
    expect(result.current.uploads.front).toBeUndefined();
    expect(result.current.failedCount).toBe(0);
  });

  it("uploads with progress, registers the photo and keeps a preview", async () => {
    let report: (n: number) => void = () => undefined;
    let finish: (id: string) => void = () => undefined;
    m.upload.mockImplementation(
      (_url: string, _file: Blob, onProgress: (n: number) => void) =>
        new Promise<string>((resolve) => {
          report = onProgress;
          finish = resolve;
        })
    );
    const { result, onUploaded, unmount } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.upload("front", photo);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      report(62);
    });
    expect(result.current.uploads.front).toEqual({
      status: "uploading",
      progress: 62,
      preview: "blob:front",
    });
    await act(async () => {
      finish("s1");
      await done;
    });
    expect(actionMock(api.uploadChecks.checkUpload)).toHaveBeenCalledWith({
      storageId: "s1",
      kind: "lot_photo",
    });
    expect(onUploaded).toHaveBeenCalledWith("front", "s1");
    expect(result.current.uploads.front).toBeUndefined();
    expect(result.current.previews).toEqual({
      old: "https://old",
      s1: "blob:front",
    });
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:front");
  });

  it("keeps a failed upload and tries it again", async () => {
    m.upload.mockRejectedValueOnce(new Error("offline"));
    m.upload.mockResolvedValueOnce("s2");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { result, onUploaded } = setup();
    await act(async () => {
      await result.current.upload("cab_interior", photo);
    });
    expect(result.current.uploads.cab_interior?.status).toBe("failed");
    expect(result.current.failedCount).toBe(1);
    await act(async () => {
      result.current.retry("cab_interior");
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(onUploaded).toHaveBeenCalledWith("cab_interior", "s2");
    });
    expect(result.current.failedCount).toBe(0);
  });

  it("says why when uploading too often, and keeps the file to retry", async () => {
    mutationMock(
      api.auctions.mutations.create.generateUploadUrl
    ).mockRejectedValueOnce(
      new ConvexError({
        code: "RATE_LIMITED",
        message: "Too many uploads. Try again in 2 minutes.",
        retryAfterMs: 120_000,
      })
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { result } = setup();
    await act(async () => {
      await result.current.upload("front", photo);
    });
    expect(m.toast).toHaveBeenCalledWith(
      "Too many uploads. Try again in 2 minutes.",
      "error"
    );
    expect(result.current.uploads.front?.status).toBe("failed");
  });

  it("does nothing on retry when the slot did not fail", () => {
    const { result } = setup();
    act(() => {
      result.current.retry("front");
    });
    expect(m.upload).not.toHaveBeenCalled();
  });

  it("uploads the video as is and registers it as a video", async () => {
    m.upload.mockResolvedValue("v1");
    const { result, onUploaded } = setup();
    await act(async () => {
      await result.current.upload("video", video);
    });
    expect(m.resize).not.toHaveBeenCalled();
    expect(actionMock(api.uploadChecks.checkUpload)).toHaveBeenCalledWith({
      storageId: "v1",
      kind: "cold_start_video",
    });
    expect(onUploaded).toHaveBeenCalledWith("video", "v1");
  });

  it("refuses the wrong kind of file and a video that is too large", async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.upload("front", video);
      await result.current.upload("video", photo);
    });
    const big = new File(["v"], "big.mp4", { type: "video/mp4" });
    Object.defineProperty(big, "size", { value: 60 * 1024 * 1024 });
    await act(async () => {
      await result.current.upload("video", big);
    });
    expect(m.toast.mock.calls).toEqual([
      ["Choose a photo.", "error"],
      ["Choose a video.", "error"],
      ["The video can be at most 50 MB.", "error"],
    ]);
    expect(m.upload).not.toHaveBeenCalled();
  });
});

describe("usePhotoUploads, PR #453 round 2", () => {
  it("P2-4. counts uploads in flight and settles once they are registered", async () => {
    let finish: (id: string) => void = () => undefined;
    m.upload.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    const { result, onUploaded } = setup();
    expect(result.current.pendingCount).toBe(0);
    act(() => {
      void result.current.upload("front", photo);
    });
    expect(result.current.pendingCount).toBe(1);

    let settled = false;
    let settling: Promise<void> = Promise.resolve();
    act(() => {
      settling = result.current.settle().then(() => {
        settled = true;
      });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(settled).toBe(false);

    await act(async () => {
      finish("s1");
      await settling;
    });
    expect(settled).toBe(true);
    // Registered and on the form before `settle` resolves.
    expect(actionMock(api.uploadChecks.checkUpload)).toHaveBeenCalledWith({
      storageId: "s1",
      kind: "lot_photo",
    });
    expect(onUploaded).toHaveBeenCalledWith("front", "s1");
    expect(result.current.pendingCount).toBe(0);
  });

  it("P2-4. settles at once when nothing is uploading, and after a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.upload.mockRejectedValue(new Error("offline"));
    const { result } = setup();
    await act(async () => {
      await result.current.settle();
    });
    await act(async () => {
      void result.current.upload("rear", photo);
      await result.current.settle();
    });
    expect(result.current.pendingCount).toBe(0);
    expect(result.current.failedCount).toBe(1);
  });

  it("refuses a video over 30 seconds before uploading it", async () => {
    m.duration.mockResolvedValue(41.2);
    const { result, onUploaded } = setup();
    await act(async () => {
      await result.current.upload("video", video);
    });
    expect(m.toast).toHaveBeenCalledWith(
      "That video is 42 seconds. The limit is 30 seconds.",
      "error"
    );
    expect(m.upload).not.toHaveBeenCalled();
    expect(onUploaded).not.toHaveBeenCalled();
    expect(result.current.uploads.video).toBeUndefined();
  });

  it.each([30.4, null])("uploads a video of length %s", async (seconds) => {
    m.duration.mockResolvedValue(seconds);
    m.upload.mockResolvedValue("s_video");
    const { result, onUploaded } = setup();
    await act(async () => {
      await result.current.upload("video", video);
    });
    expect(onUploaded).toHaveBeenCalledWith("video", "s_video");
  });
});

describe("usePhotoUploads: small versions", () => {
  const versions = {
    thumb: new Blob(["t"], { type: "image/webp" }),
    small: new Blob(["s"], { type: "image/webp" }),
    large: new Blob(["l"], { type: "image/webp" }),
  };

  /** Each upload answers with an id naming what was sent. */
  function answerByBody(): void {
    m.sizes.mockResolvedValue(versions);
    m.upload.mockImplementation(
      (_url: string, body: Blob, onProgress: (n: number) => void) => {
        const name = Object.entries(versions).find(([, v]) => v === body)?.[0];
        onProgress(name ? 5 : 100);
        return Promise.resolve(name ?? "original");
      }
    );
    actionMock(api.uploadChecks.checkUpload).mockResolvedValue(null);
    mutationMock(api.uploads.recordPhotoSizes).mockResolvedValue(true);
  }

  it("records checked versions before the photo reaches the form", async () => {
    answerByBody();
    const { result, onUploaded } = setup();
    const record = mutationMock(api.uploads.recordPhotoSizes);
    record.mockImplementation(() => {
      expect(onUploaded).not.toHaveBeenCalled();
      return Promise.resolve(true);
    });

    await act(async () => {
      await result.current.upload("front", photo);
    });

    expect(m.sizes).toHaveBeenCalledWith(photo);
    for (const storageId of ["original", "thumb", "small", "large"]) {
      expect(actionMock(api.uploadChecks.checkUpload)).toHaveBeenCalledWith({
        storageId,
        kind: "lot_photo",
      });
    }
    expect(record).toHaveBeenCalledWith({
      storageId: "original",
      sizes: { thumb: "thumb", small: "small", large: "large" },
    });
    expect(onUploaded).toHaveBeenCalledWith("front", "original");
  });

  it("never moves the progress backwards", async () => {
    answerByBody();
    const seen: number[] = [];
    let release: () => void = () => undefined;
    mutationMock(api.uploads.recordPhotoSizes).mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve(true);
          };
        })
    );
    const { result } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = result.current.upload("front", photo);
    });
    await vi.waitFor(() => {
      expect(mutationMock(api.uploads.recordPhotoSizes)).toHaveBeenCalled();
    });
    const slot = result.current.uploads.front;
    if (slot?.status === "uploading") seen.push(slot.progress);
    expect(seen).toEqual([100]);
    await act(async () => {
      release();
      await done;
    });
  });

  it.each([
    [
      "can't be made",
      () => {
        m.sizes.mockResolvedValue(null);
      },
    ],
    [
      "fails to upload",
      () => {
        m.upload.mockImplementation((_url: string, body: Blob) =>
          body === versions.small
            ? Promise.reject(new Error("offline"))
            : Promise.resolve("original")
        );
      },
    ],
    [
      "is refused by the check",
      () => {
        actionMock(api.uploadChecks.checkUpload).mockImplementation(
          ({ storageId }: { storageId: string }) =>
            Promise.resolve(storageId === "large" ? "Not a photo." : null)
        );
      },
    ],
    [
      "can't be recorded",
      () => {
        mutationMock(api.uploads.recordPhotoSizes).mockRejectedValue(
          new Error("limit")
        );
      },
    ],
  ])("still saves the photo when a version %s", async (_case, spoil) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answerByBody();
    spoil();
    const { result, onUploaded } = setup();

    await act(async () => {
      await result.current.upload("front", photo);
    });

    expect(onUploaded).toHaveBeenCalledWith("front", "original");
    expect(result.current.failedCount).toBe(0);
    expect(m.toast).not.toHaveBeenCalled();
  });

  it("stops waiting for versions that hang", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answerByBody();
    mutationMock(api.uploads.recordPhotoSizes).mockImplementation(
      () => new Promise(() => undefined)
    );
    const { result, onUploaded } = setup();

    await act(async () => {
      void result.current.upload("front", photo);
      await vi.advanceTimersByTimeAsync(PHOTO_SIZES_TIMEOUT_MS);
    });

    expect(onUploaded).toHaveBeenCalledWith("front", "original");
    vi.useRealTimers();
  });

  it("makes no versions of a video", async () => {
    answerByBody();
    const { result } = setup();

    await act(async () => {
      await result.current.upload("video", video);
    });

    expect(m.sizes).not.toHaveBeenCalled();
  });
});

describe("usePhotoUploads: retry after the file is in storage", () => {
  const generateUrl = () =>
    mutationMock(api.auctions.mutations.create.generateUploadUrl);
  const check = () => actionMock(api.uploadChecks.checkUpload);
  const limited = () =>
    new ConvexError({
      code: "RATE_LIMITED",
      message: "Too many uploads. Try again in 2 minutes.",
      retryAfterMs: 120_000,
    });
  const unusable = () => new ConvexError(UPLOAD_CANT_BE_USED);

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.upload.mockResolvedValue("s1");
    check().mockResolvedValue(null);
  });

  /**
   * Retries a failed slot and waits for it.
   *
   * @param hook - The rendered hook
   * @param slot - The slot
   */
  async function retryAndSettle(
    hook: ReturnType<typeof setup>,
    slot: "front" | "video"
  ): Promise<void> {
    await act(async () => {
      hook.result.current.retry(slot);
      await hook.result.current.settle();
    });
  }

  /**
   * Picks a file for a slot.
   *
   * @param hook - The rendered hook
   * @param slot - The slot
   * @param file - The file
   */
  async function pick(
    hook: ReturnType<typeof setup>,
    slot: "front" | "video",
    file: File
  ): Promise<void> {
    await act(async () => {
      await hook.result.current.upload(slot, file);
    });
  }

  it("checks the stored photo again without re-uploading, and records its sizes", async () => {
    const body = new Blob(["resized"], { type: "image/jpeg" });
    m.resize.mockResolvedValue(body);
    const blobs = {
      thumb: new Blob(["t"]),
      small: new Blob(["s"]),
      large: new Blob(["l"]),
    };
    m.sizes.mockResolvedValue(blobs);
    m.upload.mockImplementation((_url: string, sent: Blob) =>
      Promise.resolve(
        Object.entries(blobs).find(([, v]) => v === sent)?.[0] ?? "s1"
      )
    );
    mutationMock(api.uploads.recordPhotoSizes).mockResolvedValue(true);
    check().mockRejectedValueOnce(new Error("offline"));
    const hook = setup();
    await pick(hook, "front", photo);
    expect(hook.result.current.uploads.front?.status).toBe("failed");
    generateUrl().mockClear();
    m.upload.mockClear();

    await retryAndSettle(hook, "front");

    // Only the three versions are sent.
    expect(generateUrl()).toHaveBeenCalledTimes(3);
    expect(m.upload.mock.calls.map((call) => call[1] as Blob)).toEqual(
      Object.values(blobs)
    );
    expect(m.resize).toHaveBeenCalledTimes(1);
    expect(m.sizes).toHaveBeenCalledWith(body);
    expect(mutationMock(api.uploads.recordPhotoSizes)).toHaveBeenCalledWith({
      storageId: "s1",
      sizes: { thumb: "thumb", small: "small", large: "large" },
    });
    expect(hook.onUploaded).toHaveBeenCalledWith("front", "s1");
    expect(hook.result.current.previews.s1).toBe("blob:front");
    expect(hook.result.current.uploads.front).toBeUndefined();
  });

  it("does the same for the video", async () => {
    check().mockRejectedValueOnce(new Error("offline"));
    const hook = setup();
    await pick(hook, "video", video);

    await retryAndSettle(hook, "video");

    expect(generateUrl()).toHaveBeenCalledTimes(1);
    expect(m.upload).toHaveBeenCalledTimes(1);
    expect(m.duration).toHaveBeenCalledTimes(1);
    expect(check()).toHaveBeenLastCalledWith({
      storageId: "s1",
      kind: "cold_start_video",
    });
    expect(hook.onUploaded).toHaveBeenCalledWith("video", "s1");
  });

  it("uploads afresh in the same retry when the stored file can't be used", async () => {
    check()
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(unusable())
      .mockResolvedValueOnce(null);
    m.upload.mockResolvedValueOnce("s1").mockResolvedValueOnce("s2");
    const hook = setup();
    await pick(hook, "front", photo);

    await retryAndSettle(hook, "front");

    expect(m.upload).toHaveBeenCalledTimes(2);
    expect(m.resize).toHaveBeenCalledTimes(1);
    expect(hook.onUploaded).toHaveBeenCalledWith("front", "s2");
  });

  it("uploads afresh only once, and forgets a file that still can't be used", async () => {
    check()
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValue(unusable());
    const hook = setup();
    await pick(hook, "front", photo);

    await retryAndSettle(hook, "front");

    expect(m.upload).toHaveBeenCalledTimes(2);
    expect(check()).toHaveBeenCalledTimes(3);
    expect(hook.result.current.uploads.front?.status).toBe("failed");

    check().mockResolvedValue(null);
    await retryAndSettle(hook, "front");

    expect(m.upload).toHaveBeenCalledTimes(3);
    expect(check()).toHaveBeenCalledTimes(4);
  });

  it.each([
    ["a rate limit", limited()],
    ["a network error", new Error("offline")],
    ["another server error", new ConvexError("Something else.")],
  ])("keeps the stored file through %s", async (_case, error) => {
    check().mockRejectedValueOnce(error).mockRejectedValueOnce(error);
    const hook = setup();
    await pick(hook, "front", photo);
    await retryAndSettle(hook, "front");
    expect(hook.result.current.uploads.front?.status).toBe("failed");

    await retryAndSettle(hook, "front");

    expect(m.upload).toHaveBeenCalledTimes(1);
    expect(hook.onUploaded).toHaveBeenCalledWith("front", "s1");
  });

  it("uploads again when the upload itself failed", async () => {
    m.upload.mockRejectedValueOnce(new Error("offline"));
    const hook = setup();
    await pick(hook, "front", photo);

    await retryAndSettle(hook, "front");

    expect(generateUrl()).toHaveBeenCalledTimes(2);
    expect(m.upload).toHaveBeenCalledTimes(2);
    expect(hook.onUploaded).toHaveBeenCalledWith("front", "s1");
  });

  it("uploads a newly picked file, not the stored one", async () => {
    check().mockRejectedValueOnce(new Error("offline"));
    m.upload.mockResolvedValueOnce("s1").mockResolvedValueOnce("s2");
    const hook = setup();
    await pick(hook, "front", photo);

    await pick(hook, "front", photo);

    expect(m.upload).toHaveBeenCalledTimes(2);
    expect(check()).toHaveBeenLastCalledWith({
      storageId: "s2",
      kind: "lot_photo",
    });
    expect(hook.onUploaded).toHaveBeenCalledWith("front", "s2");
  });

  it("clears the slot when the stored file is refused on retry", async () => {
    check()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("Not a photo.");
    const hook = setup();
    await pick(hook, "front", photo);

    await retryAndSettle(hook, "front");

    expect(m.toast).toHaveBeenCalledWith("Not a photo.", "error");
    expect(hook.result.current.uploads.front).toBeUndefined();
    expect(hook.onUploaded).not.toHaveBeenCalled();
  });

  it("settles only once a retry is done", async () => {
    let finish: (refusal: null) => void = () => undefined;
    check()
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(
        () =>
          new Promise<null>((resolve) => {
            finish = resolve;
          })
      );
    const hook = setup();
    await pick(hook, "front", photo);
    act(() => {
      hook.result.current.retry("front");
    });
    let settled = false;
    const settling = hook.result.current.settle().then(() => {
      settled = true;
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(settled).toBe(false);
    expect(hook.result.current.pendingCount).toBe(1);

    await act(async () => {
      finish(null);
      await settling;
    });

    expect(hook.onUploaded).toHaveBeenCalledWith("front", "s1");
  });
});
