/**
 * The read API's HTTP routes, `GET /v1/...` (ADR 0053,
 * `docs/features/public-api.md`). It serves other servers, so it sends no CORS
 * headers: a key must not be put in a web page.
 */

import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { sha256Hex } from "./lib/secrets";

/** The context an HTTP action is given. */
type HttpCtx = Parameters<Parameters<typeof httpAction>[0]>[0];

/** What an issued key looks like; anything else is refused unread. */
const KEY_PATTERN = /^abk_[A-Za-z0-9_-]{43}$/;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_CURSOR_LENGTH = 4096;

/**
 * A JSON reply that is never cached or sniffed.
 *
 * @param status - HTTP status
 * @param body - The body
 * @param headers - Extra headers
 * @returns The response
 */
function reply(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

const failure = (
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>
) => reply(status, { error: { code, message } }, headers);

const notFound = () => failure(404, "not_found", "Not found.");
const badRequest = (message: string) => failure(400, "bad_request", message);

/**
 * The page asked for.
 *
 * @param params - Query parameters
 * @returns Limit and cursor, or why they are refused
 */
function readPage(
  params: URLSearchParams
): { limit: number; cursor: string | null } | string {
  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? DEFAULT_LIMIT : Number(rawLimit);
  if (
    (rawLimit !== null && !/^\d+$/.test(rawLimit)) ||
    limit < 1 ||
    limit > MAX_LIMIT
  ) {
    return `limit must be a whole number from 1 to ${String(MAX_LIMIT)}.`;
  }
  const cursor = params.get("cursor");
  if (cursor !== null && cursor.length > MAX_CURSOR_LENGTH) {
    return "Invalid cursor.";
  }
  return { limit, cursor: cursor === "" ? null : cursor };
}

/**
 * Answers an authorised request.
 *
 * @param ctx - HTTP action context
 * @param url - The request URL
 * @returns The response
 */
async function route(ctx: HttpCtx, url: URL): Promise<Response> {
  const segments: (string | undefined)[] = url.pathname
    .slice("/v1/".length)
    .split("/");
  const [resource, id, child] = segments;
  if (segments.length > 3) return notFound();

  if (resource === "lots" && id && child === undefined) {
    const lot = await ctx.runQuery(internal.publicApi.getLot, { id });
    return lot ? reply(200, { data: lot }) : notFound();
  }
  if (resource !== "sales") return notFound();

  if (id === undefined) {
    const status = url.searchParams.get("status") ?? "published";
    if (status !== "published" && status !== "closed") {
      return badRequest("status must be published or closed.");
    }
    const page = readPage(url.searchParams);
    if (typeof page === "string") return badRequest(page);
    const result = await ctx.runQuery(internal.publicApi.listSales, {
      status,
      ...page,
    });
    return result === "bad_cursor"
      ? badRequest("Invalid cursor.")
      : reply(200, result);
  }
  if (child === undefined) {
    const sale = await ctx.runQuery(internal.publicApi.getSale, { id });
    return sale ? reply(200, { data: sale }) : notFound();
  }
  if (child !== "lots") return notFound();

  const page = readPage(url.searchParams);
  if (typeof page === "string") return badRequest(page);
  const result = await ctx.runQuery(internal.publicApi.listSaleLots, {
    id,
    ...page,
  });
  if (result === "bad_cursor") return badRequest("Invalid cursor.");
  return result ? reply(200, result) : notFound();
}

/** Every `GET /v1/...` request: the key first, then the route. */
export const publicApi = httpAction(async (ctx, request) => {
  const key = request.headers.get("X-API-Key") ?? "";
  const auth = KEY_PATTERN.test(key)
    ? await ctx.runMutation(internal.apiKeys.authoriseRequest, {
        keyHash: await sha256Hex(key),
      })
    : { status: "unauthorised" as const };
  if (auth.status === "unauthorised") {
    return failure(401, "unauthorized", "Send a valid key in X-API-Key.");
  }
  if (auth.status === "limited") {
    return failure(429, "rate_limited", "Too many requests.", {
      "Retry-After": String(Math.ceil(auth.retryAfterMs / 1000)),
    });
  }
  return await route(ctx, new URL(request.url));
});
