// @vitest-environment node
/// <reference types="vite/client" />
import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { expect, it, vi } from "vitest";

import schema from "./schema";
import { uploadTicket } from "./supportHttp";
import type { ActionCtx } from "./_generated/server";

it("returns a clear 400 for an invalid lot and leaves no photo", async () => {
  const t = convexTest(schema, import.meta.glob("./**/*.*s"));
  const form = new FormData();
  form.set("topic", "selling");
  form.set("message", "My listing");
  form.set("lotId", "invalid-lot");
  form.set("photo", new Blob([Uint8Array.of(255, 216, 255, 1)]), "photo.jpg");
  vi.stubEnv("DOCUMENT_ENCRYPTION_KEY", btoa("a".repeat(32)));
  try {
    const response = await t
      .withIdentity({ subject: "owner" })
      .fetch("/tickets/upload", { method: "POST", body: form });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Choose a valid lot.",
    });
    expect(
      await t.run((ctx) => ctx.db.system.query("_storage").first())
    ).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("deletes the encrypted upload if an authenticated create fails", async () => {
  const form = new FormData();
  form.set("topic", "selling");
  form.set("message", "My listing");
  form.set("photo", new Blob([Uint8Array.of(255, 216, 255, 1)]), "photo.jpg");
  const remove = vi.fn().mockResolvedValue(undefined);
  const mockCtx = {
    auth: { getUserIdentity: vi.fn().mockResolvedValue({ subject: "owner" }) },
    runQuery: vi.fn().mockResolvedValue({}),
    runMutation: vi
      .fn()
      .mockRejectedValue(
        new ConvexError("Choose a lot you bid on, won or sell.")
      ),
    storage: {
      store: vi.fn().mockResolvedValue("encrypted-photo"),
      delete: remove,
    },
  } as unknown as ActionCtx;
  const { _handler: handler } = uploadTicket as unknown as {
    _handler: (ctx: ActionCtx, request: Request) => Promise<Response>;
  };
  vi.stubEnv("DOCUMENT_ENCRYPTION_KEY", btoa("a".repeat(32)));
  try {
    const response = await handler(
      mockCtx,
      new Request("https://example.test/tickets/upload", {
        method: "POST",
        body: form,
      })
    );
    expect(response.status).toBe(400);
    expect(remove).toHaveBeenCalledExactlyOnceWith("encrypted-photo");
  } finally {
    vi.unstubAllEnvs();
  }
});
