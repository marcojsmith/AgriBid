import { ConvexError } from "convex/values";

import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { readBodyWithLimit } from "./documentsHttp";
import { addCorsHeaders } from "./lib/cors";
import { decryptBytes, encryptBytes } from "./lib/documentCrypto";
import { sniffDocumentType } from "./lib/documentSniff";
import { MAX_TICKET_PHOTO_BYTES, ticketTopics } from "./lib/helpTopics";
import type { Id } from "./_generated/dataModel";

function json(request: Request, status: number, body: object) {
  return addCorsHeaders(
    Response.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    }),
    request
  );
}

/** Create a ticket with an encrypted photo in one authenticated request. */
export const uploadTicket = httpAction(async (ctx, request) => {
  if (!(await ctx.auth.getUserIdentity()))
    return json(request, 401, { error: "Sign in to send a message." });

  const raw = await readBodyWithLimit(
    request,
    MAX_TICKET_PHOTO_BYTES + 32 * 1024
  );
  if (raw === null)
    return json(request, 413, { error: "Choose a photo up to 10 MB." });
  let form;
  try {
    form = await new Response(raw.buffer as ArrayBuffer, {
      headers: { "Content-Type": request.headers.get("Content-Type") ?? "" },
    }).formData();
  } catch {
    return json(request, 400, { error: "Couldn't read the form." });
  }

  const receivedTopic = form.get("topic");
  const topic = ticketTopics.find(([key]) => key === receivedTopic)?.[0];
  const photo = form.get("photo");
  const message = form.get("message");
  if (!topic || typeof message !== "string" || !(photo instanceof Blob)) {
    return json(request, 400, {
      error: "Choose a topic and photo and enter a message.",
    });
  }
  if (photo.size > MAX_TICKET_PHOTO_BYTES)
    return json(request, 413, { error: "Choose a photo up to 10 MB." });
  const bytes = await photo.arrayBuffer();
  const contentType = sniffDocumentType(new Uint8Array(bytes));
  if (
    contentType !== "image/jpeg" &&
    contentType !== "image/png" &&
    contentType !== "image/webp"
  ) {
    return json(request, 415, { error: "Choose a JPG, PNG or WebP photo." });
  }
  const lotId = form.get("lotId");
  const previousTicketId = form.get("previousTicketId");
  let storageId: Id<"_storage"> | undefined;
  try {
    if (
      (lotId !== null && typeof lotId !== "string") ||
      (previousTicketId !== null && typeof previousTicketId !== "string")
    ) {
      return json(request, 400, {
        error: "Choose a valid lot or previous ticket.",
      });
    }
    const links = await ctx.runQuery(internal.support.normalizeTicketLinks, {
      lot: lotId ?? undefined,
      previous: previousTicketId ?? undefined,
    });
    storageId = await ctx.storage.store(
      new Blob([await encryptBytes(bytes)], {
        type: "application/octet-stream",
      })
    );
    const result = await ctx.runMutation(
      internal.support.createTicketWithPhoto,
      {
        topic,
        message,
        ...links,
        photo: { storageId, contentType },
      }
    );
    return json(request, 200, result);
  } catch (error) {
    if (storageId) await ctx.storage.delete(storageId);
    const userError =
      error instanceof ConvexError && typeof error.data === "string"
        ? error.data
        : null;
    if (!userError) console.error("Ticket photo could not be saved:", error);
    return json(request, userError ? 400 : 500, {
      error: userError ?? "Couldn't send the message.",
    });
  }
});

/** Return a photo only to its ticket owner or an admin. */
export const downloadTicketPhoto = httpAction(async (ctx, request) => {
  if (!(await ctx.auth.getUserIdentity()))
    return json(request, 401, { error: "Sign in to view the photo." });
  const ticketId = new URL(request.url).searchParams.get("id");
  const grant = ticketId
    ? await ctx.runQuery(internal.support.getTicketPhoto, { ticketId })
    : null;
  const blob = grant ? await ctx.storage.get(grant.storageId) : null;
  if (!grant || !blob) return json(request, 404, { error: "Photo not found." });
  try {
    return addCorsHeaders(
      new Response(await decryptBytes(await blob.arrayBuffer()), {
        headers: {
          "Content-Type": grant.contentType,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      }),
      request
    );
  } catch (error) {
    console.error("Ticket photo could not be read:", error);
    return json(request, 500, { error: "Couldn't read the photo." });
  }
});
