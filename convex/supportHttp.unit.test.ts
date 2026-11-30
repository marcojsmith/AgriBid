// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encryptBytes } from "./lib/documentCrypto";
import { MAX_TICKET_PHOTO_BYTES } from "./lib/helpTopics";
import { downloadTicketPhoto, uploadTicket } from "./supportHttp";
import type { ActionCtx } from "./_generated/server";

type Handler = (ctx: ActionCtx, request: Request) => Promise<Response>;
const upload = (uploadTicket as unknown as { _handler: Handler })._handler;
const download = (downloadTicketPhoto as unknown as { _handler: Handler })
  ._handler;
const jpeg = Uint8Array.of(255, 216, 255, 1);

function makeCtx(signedIn = true) {
  return {
    auth: {
      getUserIdentity: vi
        .fn()
        .mockResolvedValue(signedIn ? { subject: "owner" } : null),
    },
    runQuery: vi.fn().mockResolvedValue({}),
    runMutation: vi
      .fn()
      .mockResolvedValue({ ticketId: "ticket", reference: "ABH-1" }),
    storage: {
      store: vi.fn().mockResolvedValue("encrypted-photo"),
      delete: vi.fn().mockResolvedValue(undefined),
      get: vi.fn().mockResolvedValue(null),
    },
  };
}

function ticketForm(fields: Record<string, string | Blob> = {}) {
  const form = new FormData();
  form.set("topic", "selling");
  form.set("message", "My listing");
  form.set("photo", new Blob([jpeg]), "photo.jpg");
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function post(body: BodyInit, headers?: HeadersInit) {
  return new Request("https://example.test/tickets/upload", {
    method: "POST",
    body,
    headers,
  });
}

async function send(ctx: ReturnType<typeof makeCtx>, request: Request) {
  const response = await upload(ctx as unknown as ActionCtx, request);
  return { status: response.status, body: (await response.json()) as object };
}

beforeEach(() => {
  vi.stubEnv("DOCUMENT_ENCRYPTION_KEY", btoa("a".repeat(32)));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("uploadTicket", () => {
  it("creates the ticket from an encrypted photo", async () => {
    const ctx = makeCtx();
    const result = await send(ctx, post(ticketForm({ lotId: "lot" })));
    expect(result).toEqual({
      status: 200,
      body: { ticketId: "ticket", reference: "ABH-1" },
    });
    expect(ctx.runQuery).toHaveBeenCalledWith(expect.anything(), {
      lot: "lot",
      previous: undefined,
    });
    const stored = ctx.storage.store.mock.calls[0]?.[0] as Blob;
    expect(new Uint8Array(await stored.arrayBuffer())).not.toEqual(jpeg);
    expect(ctx.runMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        topic: "selling",
        photo: { storageId: "encrypted-photo", contentType: "image/jpeg" },
      })
    );
    expect(ctx.storage.delete).not.toHaveBeenCalled();
  });

  it("asks a guest to sign in", async () => {
    expect(await send(makeCtx(false), post(ticketForm()))).toEqual({
      status: 401,
      body: { error: "Sign in to send a message." },
    });
  });

  it("refuses an oversized body before reading it", async () => {
    const result = await send(
      makeCtx(),
      post("x", { "Content-Length": String(MAX_TICKET_PHOTO_BYTES * 2) })
    );
    expect(result.status).toBe(413);
  });

  it("refuses an unreadable form", async () => {
    const result = await send(
      makeCtx(),
      post("not a form", { "Content-Type": "multipart/form-data; boundary=x" })
    );
    expect(result).toEqual({
      status: 400,
      body: { error: "Couldn't read the form." },
    });
  });

  it("requires a known topic, a message and a photo", async () => {
    const form = ticketForm({ topic: "unknown" });
    expect((await send(makeCtx(), post(form))).status).toBe(400);
    const noPhoto = ticketForm();
    noPhoto.delete("photo");
    expect((await send(makeCtx(), post(noPhoto))).status).toBe(400);
  });

  it("refuses a photo over 10 MB", async () => {
    const big = new Uint8Array(MAX_TICKET_PHOTO_BYTES + 1);
    big.set(jpeg);
    const result = await send(
      makeCtx(),
      post(ticketForm({ photo: new Blob([big]) }))
    );
    expect(result.status).toBe(413);
  });

  it("refuses a file that is not a JPG, PNG or WebP photo", async () => {
    const pdf = new Blob([new TextEncoder().encode("%PDF-1.7")]);
    const result = await send(makeCtx(), post(ticketForm({ photo: pdf })));
    expect(result).toEqual({
      status: 415,
      body: { error: "Choose a JPG, PNG or WebP photo." },
    });
  });

  it("refuses a file in place of a lot id without storing anything", async () => {
    const ctx = makeCtx();
    const result = await send(
      ctx,
      post(ticketForm({ lotId: new Blob(["lot"]) }))
    );
    expect(result.status).toBe(400);
    expect(ctx.storage.store).not.toHaveBeenCalled();
  });

  it("deletes the photo and hides an unexpected error", async () => {
    const ctx = makeCtx();
    ctx.runMutation.mockRejectedValue(new Error("database down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await send(ctx, post(ticketForm()));
    expect(result).toEqual({
      status: 500,
      body: { error: "Couldn't send the message." },
    });
    expect(ctx.storage.delete).toHaveBeenCalledExactlyOnceWith(
      "encrypted-photo"
    );
    expect(log).toHaveBeenCalled();
  });
});

describe("downloadTicketPhoto", () => {
  function get(id?: string) {
    const url = new URL("https://example.test/tickets/photo");
    if (id) url.searchParams.set("id", id);
    return new Request(url);
  }

  it("asks a guest to sign in", async () => {
    const response = await download(
      makeCtx(false) as unknown as ActionCtx,
      get("ticket")
    );
    expect(response.status).toBe(401);
  });

  it("returns 404 without an id, a grant or a stored file", async () => {
    const ctx = makeCtx();
    expect((await download(ctx as unknown as ActionCtx, get())).status).toBe(
      404
    );
    expect(ctx.runQuery).not.toHaveBeenCalled();
    ctx.runQuery.mockResolvedValue(null);
    expect(
      (await download(ctx as unknown as ActionCtx, get("ticket"))).status
    ).toBe(404);
    ctx.runQuery.mockResolvedValue({
      storageId: "photo",
      contentType: "image/jpeg",
    });
    expect(
      (await download(ctx as unknown as ActionCtx, get("ticket"))).status
    ).toBe(404);
  });

  it("decrypts the photo for an authorized viewer", async () => {
    const ctx = makeCtx();
    ctx.runQuery.mockResolvedValue({
      storageId: "photo",
      contentType: "image/png",
    });
    ctx.storage.get.mockResolvedValue(
      new Blob([await encryptBytes(jpeg.buffer)])
    );
    const response = await download(ctx as unknown as ActionCtx, get("ticket"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg);
  });

  it("returns 500 when the stored file cannot be decrypted", async () => {
    const ctx = makeCtx();
    ctx.runQuery.mockResolvedValue({
      storageId: "photo",
      contentType: "image/jpeg",
    });
    ctx.storage.get.mockResolvedValue(new Blob([Uint8Array.of(1, 2, 3)]));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await download(ctx as unknown as ActionCtx, get("ticket"));
    expect(response.status).toBe(500);
  });
});
