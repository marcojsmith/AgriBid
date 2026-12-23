/**
 * How a stored file is recognised in database rows: by its storage id or by
 * its storage URL. Shared by the orphan sweep and the other delete paths.
 */

import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** A stored file and the tail of its public URL (null once it is gone). */
export interface SweepCandidate {
  storageId: Id<"_storage">;
  urlKey: string | null;
}

/**
 * The strings that would count as a reference to a candidate.
 *
 * @param candidate - The file.
 * @returns Its id, and its URL tail when it has one.
 */
export function keysOf(candidate: SweepCandidate): string[] {
  const { storageId, urlKey } = candidate;
  return urlKey === null ? [storageId] : [storageId, urlKey];
}

/** Where Convex serves a stored file; what follows identifies the file. */
const STORAGE_URL_PATH = "/api/storage/";
const STORAGE_URL_PATTERN = /\/api\/storage\/([^\s"'()<>[\]?#]+)/g;

/**
 * Finds which of the wanted keys (storage ids and storage URL tails) appear
 * anywhere in a value.
 *
 * @param value - A document or any part of one.
 * @param wanted - The keys being looked for.
 * @param found - Collects the keys seen.
 */
export function collectReferences(
  value: unknown,
  wanted: ReadonlySet<string>,
  found: Set<string>
): void {
  if (typeof value === "string") {
    if (wanted.has(value)) found.add(value);
    for (const match of value.matchAll(STORAGE_URL_PATTERN)) {
      // Also without trailing sentence punctuation from prose.
      for (const key of [match[1], match[1].replace(/[.,;:!*_]+$/, "")]) {
        if (wanted.has(key)) found.add(key);
      }
    }
  } else if (Array.isArray(value)) {
    for (const item of value) collectReferences(item, wanted, found);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      collectReferences(key, wanted, found);
      collectReferences(item, wanted, found);
    }
  }
}

/**
 * Whether any of the rows mentions the file, by storage id or by storage URL,
 * in any field.
 *
 * @param rows - Documents to look through.
 * @param candidate - The file.
 * @returns True when one of them does.
 */
export function mentionsFile(
  rows: unknown,
  candidate: SweepCandidate
): boolean {
  const found = new Set<string>();
  collectReferences(rows, new Set(keysOf(candidate)), found);
  return found.size > 0;
}

/**
 * Describes a file for the scan: its id and the tail of its public URL.
 *
 * @param ctx - Query context (only its storage is used).
 * @param ctx.storage - File storage reader.
 * @param storageId - The file.
 * @returns The candidate; `urlKey` is null when the file no longer exists.
 * @throws Error when the file's URL has an unknown shape, because references
 *   by URL could then not be recognised.
 */
export async function describeCandidate(
  ctx: { storage: Pick<QueryCtx["storage"], "getUrl"> },
  storageId: Id<"_storage">
): Promise<SweepCandidate> {
  const url = await ctx.storage.getUrl(storageId);
  if (url === null) return { storageId, urlKey: null };
  const urlKey = url.split(STORAGE_URL_PATH)[1]?.split("?")[0];
  if (!urlKey) {
    throw new Error("File check aborted: unknown storage URL format.");
  }
  return { storageId, urlKey };
}
