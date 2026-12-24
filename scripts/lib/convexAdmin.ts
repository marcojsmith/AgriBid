/**
 * The scripts' connection to a deployment: internal functions over HTTP with
 * the admin key. Neither the URL nor the key is ever printed.
 */
import type { Backend } from "./photoBackfill";

/** How long one photo download may take. */
const DOWNLOAD_TIMEOUT_MS = 60_000;

/**
 * Reads a required environment variable.
 *
 * @param name - Its name
 * @returns The value
 */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value) return value;
  throw new Error(`Set ${name} (never commit it)`);
}

/**
 * An error message without URLs or the admin key, so it can be printed.
 *
 * @param error - What was thrown
 * @returns The message
 */
export function safeMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const key = process.env.CONVEX_ADMIN_KEY;
  return (key ? text.replaceAll(key, "<key>") : text).replace(
    /https?:\/\/[^\s"']+/g,
    "<url>"
  );
}

/**
 * Downloads a file.
 *
 * @param url - Where it is
 * @returns Its bytes
 */
export async function downloadBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok)
    throw new Error(`download failed: ${response.status.toString()}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Calls internal Convex functions over HTTP with the admin key. */
export class ConvexAdmin implements Backend {
  private readonly url: string;
  private readonly adminKey: string;

  /**
   * Creates the client.
   *
   * @param url - The deployment URL
   * @param adminKey - The deployment's admin key (never logged)
   */
  constructor(url: string, adminKey: string) {
    this.url = url;
    this.adminKey = adminKey;
  }

  /**
   * Calls a function and returns its value.
   *
   * @param kind - "query" or "mutation"
   * @param path - `file:function`
   * @param args - JSON arguments
   * @returns The function's return value
   */
  private async call<T>(
    kind: "query" | "mutation",
    path: string,
    args: Record<string, unknown>
  ): Promise<T> {
    const response = await fetch(`${this.url}/api/${kind}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Convex ${this.adminKey}`,
      },
      body: JSON.stringify({ path, args, format: "json" }),
    });
    const text = await response.text();
    let body: { status: string; value?: T; errorMessage?: string };
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      throw new Error(`${path} failed: HTTP ${response.status.toString()}`);
    }
    if (body.status !== "success") {
      throw new Error(
        `${path} failed: ${body.errorMessage ?? response.statusText}`
      );
    }
    return body.value as T;
  }

  /**
   * Calls a query.
   *
   * @param path - `file:function`
   * @param args - JSON arguments
   * @returns Its value
   */
  query = <T>(path: string, args: Record<string, unknown>): Promise<T> =>
    this.call<T>("query", path, args);

  /**
   * Calls a mutation.
   *
   * @param path - `file:function`
   * @param args - JSON arguments
   * @returns Its value
   */
  mutation = <T>(path: string, args: Record<string, unknown>): Promise<T> =>
    this.call<T>("mutation", path, args);

  /**
   * Uploads a file through a one-time upload URL.
   *
   * @param bytes - The file
   * @param contentType - Its type
   * @returns The Convex storage id
   */
  async uploadFile(bytes: Uint8Array, contentType: string): Promise<string> {
    const uploadUrl = await this.mutation<string>(
      "wbtImport:generateUploadUrl",
      {}
    );
    const response = await fetch(uploadUrl, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: bytes,
    });
    if (!response.ok)
      throw new Error(`upload failed: ${response.status.toString()}`);
    const body = (await response.json()) as { storageId: string };
    return body.storageId;
  }

  /**
   * Uploads one small version of a photo.
   *
   * @param bytes - WebP bytes
   * @returns The Convex storage id
   */
  upload = (bytes: Uint8Array): Promise<string> =>
    this.uploadFile(bytes, "image/webp");
}
