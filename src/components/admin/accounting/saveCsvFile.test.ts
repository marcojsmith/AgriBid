import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { saveCsvFile } from "./saveCsvFile";

describe("saveCsvFile", () => {
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:csv");
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL, revokeObjectURL })
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("clicks a named download of the joined pages, then frees it", () => {
    const clicked: { name: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push({ name: this.download, href: this.href });
    });

    saveCsvFile("a.csv", ["\uFEFFhead\r\n", "row\r\n"]);

    expect(clicked).toEqual([{ name: "a.csv", href: "blob:csv" }]);
    const blob = createObjectURL.mock.lastCall?.[0];
    expect(blob?.type).toBe("text/csv;charset=utf-8");
    // The byte order mark must reach the file, so compare bytes, not text.
    expect(blob?.size).toBe(3 + "head\r\nrow\r\n".length);
    expect(document.querySelector("a[download]")).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:csv");
  });
});
