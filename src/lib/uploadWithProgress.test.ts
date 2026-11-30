import { afterEach, describe, expect, it, vi } from "vitest";

import { uploadWithProgress } from "./uploadWithProgress";

/** A minimal XMLHttpRequest the test drives by hand. */
class FakeXhr {
  /** Every request made, newest last. */
  static made: FakeXhr[] = [];
  status = 0;
  responseText = "";
  headers: Record<string, string> = {};
  method = "";
  url = "";
  body: unknown = null;
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeXhr.made.push(this);
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.body = body;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeXhr.made = [];
});

/**
 * Starts an upload against the fake request.
 *
 * @param file - What to upload
 * @returns The promise, the progress spy and the request
 */
function start(file: Blob = new Blob(["x"], { type: "image/jpeg" })) {
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  const onProgress = vi.fn();
  const promise = uploadWithProgress("https://up", file, onProgress);
  const xhr = FakeXhr.made.at(-1);
  if (!xhr) throw new Error("no request");
  return { promise, onProgress, xhr };
}

describe("uploadWithProgress", () => {
  it("posts the file, reports progress and resolves with the id", async () => {
    const { promise, onProgress, xhr } = start();
    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("https://up");
    expect(xhr.headers["Content-Type"]).toBe("image/jpeg");
    xhr.upload.onprogress?.({
      lengthComputable: true,
      loaded: 62,
      total: 100,
    } as ProgressEvent);
    xhr.upload.onprogress?.({
      lengthComputable: false,
      loaded: 0,
      total: 0,
    } as ProgressEvent);
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenLastCalledWith(62);
    xhr.status = 200;
    xhr.responseText = JSON.stringify({ storageId: "s1" });
    xhr.onload?.();
    await expect(promise).resolves.toBe("s1");
    expect(onProgress).toHaveBeenLastCalledWith(100);
  });

  it("sends no content type for an untyped blob", () => {
    const { xhr } = start(new Blob(["x"]));
    expect(xhr.headers).toEqual({});
  });

  it("rejects a refused upload", async () => {
    const { promise, xhr } = start();
    xhr.status = 500;
    xhr.onload?.();
    await expect(promise).rejects.toThrow("Upload failed (500)");
  });

  it("rejects a reply without a storage id", async () => {
    const { promise, xhr } = start();
    xhr.status = 200;
    xhr.responseText = "{}";
    xhr.onload?.();
    await expect(promise).rejects.toThrow("Upload failed");
  });

  it("rejects a network error", async () => {
    const { promise, xhr } = start();
    xhr.onerror?.();
    await expect(promise).rejects.toThrow("Upload failed");
  });
});
