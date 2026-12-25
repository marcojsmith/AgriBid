import { describe, expect, it, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { resolveLotPhotos } from "./helpers";

describe("gallery photo copies", () => {
  it("keeps originals and order, provides display copies, and falls back when a copy is missing", async () => {
    const getUrl = vi.fn((id: string) =>
      Promise.resolve(id === "missing" ? null : `https://images/${id}`)
    );
    const storage = { getUrl } as unknown as QueryCtx["storage"];
    const id = (value: string) => value as Id<"_storage">;
    const photos = await resolveLotPhotos(
      storage,
      ["first", "second"],
      { second: "hour_meter" },
      {
        first: { thumb: id("thumb"), small: id("small"), large: id("large") },
        second: {
          thumb: id("missing"),
          small: id("small"),
          large: id("missing"),
        },
      }
    );
    expect(photos).toEqual([
      {
        url: "https://images/first",
        thumbUrl: "https://images/thumb",
        displayUrl: "https://images/large",
      },
      { url: "https://images/second", angle: "hour_meter" },
    ]);
  });
});
