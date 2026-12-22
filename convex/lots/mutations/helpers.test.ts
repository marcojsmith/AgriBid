import { describe, expect, it, vi } from "vitest";

import {
  assertLotEditable,
  assertUploadedImageRefs,
  uploadedImageRefs,
} from "./helpers";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

/**
 * A context whose storage holds the given files (by id).
 *
 * @param files - Storage id to content type (undefined = no type recorded)
 * @returns The mocked query context
 */
function ctxWith(files: Record<string, string | undefined>): QueryCtx {
  const known = new Map(Object.entries(files));
  return {
    db: {
      system: {
        normalizeId: vi.fn((_table: string, id: string) =>
          id.startsWith("kg") ? id : null
        ),
        get: vi.fn((_table: string, id: string) =>
          Promise.resolve(
            known.has(id) ? { _id: id, contentType: known.get(id) } : null
          )
        ),
      },
    },
  } as unknown as QueryCtx;
}

describe("assertUploadedImageRefs", () => {
  it("accepts uploaded images, untyped uploads and refs already on the lot", async () => {
    const ctx = ctxWith({ kg1: "image/jpeg", kg2: undefined });
    await expect(
      assertUploadedImageRefs(
        ctx,
        { front: "kg1", additional: ["kg2", "https://old.example/a.jpg"] },
        ["https://old.example/a.jpg"]
      )
    ).resolves.toBeUndefined();
  });

  it.each([
    [
      "an external URL",
      "https://evil.example/x.jpg",
      "Photos must be uploaded through AgriBid.",
    ],
    [
      "a missing upload",
      "kg404",
      "A photo is no longer available. Upload it again.",
    ],
    ["a non-image upload", "kgpdf", "Photos must be uploaded through AgriBid."],
  ])("rejects %s", async (_label, ref, message) => {
    const ctx = ctxWith({ kgpdf: "application/pdf" });
    await expect(assertUploadedImageRefs(ctx, { front: ref })).rejects.toThrow(
      message
    );
  });
});

describe("uploadedImageRefs", () => {
  it("keeps only uploaded images, once each", async () => {
    const ctx = ctxWith({ kg1: "image/png", kgpdf: "application/pdf" });
    expect(
      await uploadedImageRefs(ctx, [
        "kg1",
        "kg1",
        "kgpdf",
        "https://old.example/a.jpg",
      ])
    ).toEqual(["kg1"]);
  });
});

describe("assertLotEditable", () => {
  const lot = (status: Doc<"lots">["status"]) => ({ status }) as Doc<"lots">;

  it("allows drafts only, and tells a pending seller to withdraw", () => {
    expect(() => {
      assertLotEditable(lot("draft"));
    }).not.toThrow();
    expect(() => {
      assertLotEditable(lot("pending_review"));
    }).toThrow("Withdraw it to make changes");
    expect(() => {
      assertLotEditable(lot("approved"));
    }).toThrow("Only draft lots can be edited");
  });
});
