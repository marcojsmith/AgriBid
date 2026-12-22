import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readVideoDuration } from "./videoDuration";

const file = new File(["v"], "start.mp4", { type: "video/mp4" });

let video: HTMLVideoElement;

beforeEach(() => {
  vi.useFakeTimers();
  video = document.createElement("video");
  vi.spyOn(document, "createElement").mockReturnValue(video);
  URL.createObjectURL = vi.fn(() => "blob:video");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const loaded = (duration: number) => {
  Object.defineProperty(video, "duration", { value: duration });
  video.dispatchEvent(new Event("loadedmetadata"));
};

describe("readVideoDuration", () => {
  it("reads the length from the metadata and frees the file URL", async () => {
    const result = readVideoDuration(file);
    expect(video.preload).toBe("metadata");
    loaded(42.5);
    await expect(result).resolves.toBe(42.5);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:video");
  });

  it("is unknown when the length is not finite", async () => {
    const result = readVideoDuration(file);
    loaded(Infinity);
    await expect(result).resolves.toBeNull();
  });

  it("is unknown when the browser cannot read the file", async () => {
    const result = readVideoDuration(file);
    video.dispatchEvent(new Event("error"));
    await expect(result).resolves.toBeNull();
  });

  it("gives up when no metadata ever arrives", async () => {
    const result = readVideoDuration(file);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(result).resolves.toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});
