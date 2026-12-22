import { act, renderHook } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  actionMock,
  mutationMock,
  resetConvexState,
} from "@/pages/register/testing";

import { usePhotoUploads } from "./usePhotoUploads";

const m = vi.hoisted(() => ({
  upload: vi.fn(),
  resize: vi.fn(),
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
vi.mock("@/lib/image-resize", () => ({ resizeImageFile: m.resize }));
vi.mock("@/components/ds/showToast", () => ({ showToast: m.toast }));
vi.mock("@/lib/videoDuration", () => ({ readVideoDuration: m.duration }));

const photo = new File(["x"], "front.jpg", { type: "image/jpeg" });
const video = new File(["v"], "start.mp4", { type: "video/mp4" });

beforeEach(() => {
  resetConvexState();
  vi.clearAllMocks();
  m.resize.mockImplementation((file: File) => Promise.resolve(file));
  m.duration.mockResolvedValue(20);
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
