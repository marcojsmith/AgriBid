import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  STORAGE_SWEEP_BATCH_SIZE,
  STORAGE_SWEEP_LOOKBACK_MS,
  STORAGE_SWEEP_MAX_REFERENCE_PAGES,
  STORAGE_SWEEP_MIN_AGE_MS,
  STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS,
  STORAGE_SWEEP_REFERENCE_BATCH_SIZE,
  STORAGE_SWEEP_UPLOAD_BATCH_SIZE,
  UPLOAD_EXPIRY_MS,
} from "./constants";

/**
 * Tables read in full on every sweep. Every string in a row (and every object
 * key) counts as a possible reference, so a new field on one of these tables
 * is covered without touching this file.
 *
 * A new table that can point at a stored file must be added here; the guard
 * test in `storageCleanup.test.ts` fails when the schema has one that is not.
 */
export const REFERENCE_TABLES = [
  "lots",
  "profiles",
  "auctions",
  "registrationDocuments",
  "supportTickets",
  "supportTicketMessages",
  "pendingPlainDeletes",
  // Admin-written text that can embed a storage URL.
  "legalPages",
  "faqItems",
  "settings",
] as const;

type ReferenceTable = (typeof REFERENCE_TABLES)[number];

/** Tables that hold storage ids but are not scanned, and why. */
export const SWEEP_EXCLUDED_TABLES = {
  uploads:
    "The registry says who uploaded a file, not whether it is used. A row protects its file only while it is young.",
  storageSweepCandidates:
    "The sweep's own list of files waiting to be deleted.",
  pushSubscriptions: "Push service endpoints, not stored files.",
  errorReports: "Page and issue URLs, informational only.",
  pushThrottle: "In-app paths of held push notifications.",
} as const;

const referenceTableValidator = v.union(
  ...REFERENCE_TABLES.map((table) => v.literal(table))
);

/** Max rows re-read per table by the delete mutation's freshness re-check. */
const RECHECK_ROW_CAP = 500;

/** Files handled per delete transaction, to stay inside Convex's read limits. */
const APPLY_CHUNK_SIZE = 200;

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
function collectReferences(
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
 * Whether the lot or ticket a registry row names refers to the row's file.
 * Read directly, so a save made while the tables were being scanned counts.
 *
 * @param ctx - Query context.
 * @param row - The registry row.
 * @param keys - What would count as a reference.
 * @returns True when that lot or ticket mentions the file.
 */
async function isOnItsOwner(
  ctx: QueryCtx,
  row: Doc<"uploads">,
  keys: string[]
): Promise<boolean> {
  const owners = [
    row.lotId && (await ctx.db.get("lots", row.lotId)),
    row.ticketId && (await ctx.db.get("supportTickets", row.ticketId)),
  ];
  const found = new Set<string>();
  collectReferences(owners, new Set(keys), found);
  return found.size > 0;
}

/**
 * Whether an indexed lookup shows the file must be kept: it was registered less
 * than {@link UPLOAD_EXPIRY_MS} ago (a form may still be holding its id), its
 * lot or ticket refers to it, or it is a registration document.
 *
 * @param ctx - Mutation context.
 * @param candidate - The file.
 * @param rows - The file's registry rows.
 * @returns True when the file must be kept.
 */
async function isProtectedByIndex(
  ctx: MutationCtx,
  candidate: SweepCandidate,
  rows: Doc<"uploads">[]
): Promise<boolean> {
  const expiredBefore = Date.now() - UPLOAD_EXPIRY_MS;
  for (const row of rows) {
    if (row.createdAt >= expiredBefore) return true;
    if (await isOnItsOwner(ctx, row, keysOf(candidate))) return true;
  }
  const document = await ctx.db
    .query("registrationDocuments")
    .withIndex("by_storageId", (q) => q.eq("storageId", candidate.storageId))
    .first();
  return document !== null;
}

const walkValidator = v.union(v.literal("unattached"), v.literal("all"));
type UploadWalk = typeof walkValidator.type;

const walkPositionValidator = v.object({
  walk: walkValidator,
  after: v.number(),
});
type WalkPosition = typeof walkPositionValidator.type;

/**
 * The next batch of expired registry rows of one walk, oldest first.
 *
 * `unattached` covers rows with no lot and no ticket, so an abandoned upload is
 * not queued behind every attached one. `all` covers every row, to catch files
 * a lot has since dropped, or whose lot or ticket is gone. Both start again
 * from the oldest once they reach the end.
 *
 * @param ctx - Query context.
 * @param walk - Which walk.
 * @returns The rows, and the new position when it has moved.
 */
async function walkExpiredUploads(
  ctx: QueryCtx,
  walk: UploadWalk
): Promise<{ rows: Doc<"uploads">[]; next: WalkPosition | null }> {
  const state = await ctx.db
    .query("storageSweepState")
    .withIndex("by_walk", (q) => q.eq("walk", walk))
    .unique();
  const after = state?.after ?? 0;
  const before = Date.now() - UPLOAD_EXPIRY_MS;
  const query =
    walk === "unattached"
      ? ctx.db
          .query("uploads")
          .withIndex("by_lotId_and_ticketId", (q) =>
            q
              .eq("lotId", undefined)
              .eq("ticketId", undefined)
              .gt("_creationTime", after)
              .lt("_creationTime", before)
          )
      : ctx.db
          .query("uploads")
          .withIndex("by_creation_time", (q) =>
            q.gt("_creationTime", after).lt("_creationTime", before)
          );
  const rows = await query.take(STORAGE_SWEEP_UPLOAD_BATCH_SIZE);
  const end =
    rows.length < STORAGE_SWEEP_UPLOAD_BATCH_SIZE
      ? 0
      : rows[rows.length - 1]._creationTime;
  return { rows, next: end === after ? null : { walk, after: end } };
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
    throw new Error("Orphan sweep aborted: unknown storage URL format.");
  }
  return { storageId, urlKey };
}

const candidateValidator = v.object({
  storageId: v.id("_storage"),
  urlKey: v.union(v.string(), v.null()),
});

interface SweepCandidate {
  storageId: Id<"_storage">;
  urlKey: string | null;
}

/**
 * The strings that would count as a reference to a candidate.
 *
 * @param candidate - The file.
 * @returns Its id, and its URL tail when it has one.
 */
function keysOf(candidate: SweepCandidate): string[] {
  const { storageId, urlKey } = candidate;
  return urlKey === null ? [storageId] : [storageId, urlKey];
}

/** Result of one orphan sweep run. */
export interface SweepResult {
  scanned: number;
  deleted: number;
}

/** Tunables, overridable so tests can exercise pagination with tiny pages. */
export interface SweepOptions {
  referencePageSize?: number;
  maxPagesPerTable?: number;
}

/**
 * Reports which wanted keys ONE page of a reference table mentions, plus the
 * cursor needed to continue.
 *
 * Read-only: callers are responsible for paging until `isDone`.
 */
export const findReferencesPage = internalQuery({
  args: {
    table: referenceTableValidator,
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
    keys: v.array(v.string()),
  },
  returns: v.object({
    found: v.array(v.string()),
    continueCursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const table: ReferenceTable = args.table;
    const page = await ctx.db
      .query(table)
      .paginate({ numItems: args.numItems, cursor: args.cursor });
    const wanted = new Set(args.keys);
    const found = new Set<string>();
    for (const row of page.page) collectReferences(row, wanted, found);
    return {
      found: [...found],
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Lists the files to check this run: those already on the candidate list
 * (longest waiting first), the newest `_storage` files inside the moving
 * lookback window that are older than the minimum age, and the files of the
 * next expired registry rows (any age). Unregistered files older than the
 * window that were never listed (legacy files) are never examined.
 *
 * Also returns where the registry walks got to, to be saved only once the run
 * has succeeded.
 */
export const listSweepCandidates = internalQuery({
  args: {},
  returns: v.object({
    candidates: v.array(candidateValidator),
    advance: v.array(walkPositionValidator),
  }),
  handler: async (ctx) => {
    const cutoff = Date.now() - STORAGE_SWEEP_MIN_AGE_MS;
    const windowStart = cutoff - STORAGE_SWEEP_LOOKBACK_MS;
    const recorded = await ctx.db
      .query("storageSweepCandidates")
      .withIndex("by_firstSeenAt")
      .take(STORAGE_SWEEP_BATCH_SIZE);
    const files = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) =>
        q.gte("_creationTime", windowStart).lt("_creationTime", cutoff)
      )
      .order("desc")
      .take(STORAGE_SWEEP_BATCH_SIZE);
    const ids = new Set([
      ...recorded.map((row) => row.storageId),
      ...files.map((file) => file._id),
    ]);
    const advance: WalkPosition[] = [];
    for (const walk of walkValidator.members.map((member) => member.value)) {
      const { rows, next } = await walkExpiredUploads(ctx, walk);
      if (next) advance.push(next);
      for (const row of rows) {
        // Files plainly still on their lot or ticket need no full scan.
        if (!(await isOnItsOwner(ctx, row, [row.storageId]))) {
          ids.add(row.storageId);
        }
      }
    }
    // One at a time: Convex caps concurrent operations per function.
    const candidates: SweepCandidate[] = [];
    for (const id of ids) candidates.push(await describeCandidate(ctx, id));
    return { candidates, advance };
  },
});

/** Saves where the registry walks got to, after a successful run. */
export const saveWalkPositions = internalMutation({
  args: { positions: v.array(walkPositionValidator) },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const { walk, after } of args.positions) {
      const state = await ctx.db
        .query("storageSweepState")
        .withIndex("by_walk", (q) => q.eq("walk", walk))
        .unique();
      if (state) {
        await ctx.db.patch("storageSweepState", state._id, { after });
      } else {
        await ctx.db.insert("storageSweepState", { walk, after });
      }
    }
    return null;
  },
});

/**
 * Applies one completed scan to a chunk of files.
 *
 * Referenced files come off the candidate list. An unreferenced file is put on
 * the list the first time (if it is inside the lookback window or has an
 * expired registry row), and deleted only when a later scan, at least
 * {@link STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS} on, still finds it unused.
 *
 * Race guard: the scan spans many transactions. Here, in ONE transaction, rows
 * of the reference tables created at or after `scanStartedAt` are re-read (for
 * ids and URLs), and uploads (with their lot or ticket) and registration
 * documents are looked up by id. If more than
 * {@link RECHECK_ROW_CAP} new rows exist in any table the re-check cannot
 * finish, so nothing changes.
 *
 * @returns The number of files deleted, or null when the re-check could not
 *   finish.
 */
export const applySweepResults = internalMutation({
  args: {
    orphans: v.array(candidateValidator),
    referencedIds: v.array(v.id("_storage")),
    scanStartedAt: v.number(),
  },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, args) => {
    const wanted = new Set<string>(args.orphans.flatMap(keysOf));
    const fresh = new Set<string>();
    for (const table of REFERENCE_TABLES) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_creation_time", (q) =>
          q.gte("_creationTime", args.scanStartedAt)
        )
        .take(RECHECK_ROW_CAP + 1);
      if (rows.length > RECHECK_ROW_CAP) return null;
      for (const row of rows) collectReferences(row, wanted, fresh);
    }

    const forget = async (storageId: Id<"_storage">): Promise<void> => {
      const rows = await ctx.db
        .query("storageSweepCandidates")
        .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
        .collect();
      for (const row of rows) {
        await ctx.db.delete("storageSweepCandidates", row._id);
      }
    };
    for (const storageId of args.referencedIds) await forget(storageId);

    const now = Date.now();
    const cutoff = now - STORAGE_SWEEP_MIN_AGE_MS;
    const windowStart = cutoff - STORAGE_SWEEP_LOOKBACK_MS;
    let deleted = 0;
    for (const candidate of args.orphans) {
      const { storageId } = candidate;
      const file = await ctx.db.system.get("_storage", storageId);
      const uploads = await ctx.db
        .query("uploads")
        .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
        .collect();
      if (
        !file ||
        keysOf(candidate).some((key) => fresh.has(key)) ||
        (await isProtectedByIndex(ctx, candidate, uploads))
      ) {
        // A row whose file is gone has nothing left to own.
        if (!file) {
          for (const row of uploads) await ctx.db.delete("uploads", row._id);
        }
        await forget(storageId);
        continue;
      }
      // Defence in depth: never touch a young file, even a listed one.
      if (file._creationTime >= cutoff) continue;
      const listed = await ctx.db
        .query("storageSweepCandidates")
        .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
        .first();
      if (!listed) {
        // Any registry row left here has expired.
        if (file._creationTime >= windowStart || uploads.length > 0) {
          await ctx.db.insert("storageSweepCandidates", {
            storageId,
            firstSeenAt: now,
          });
        }
        continue;
      }
      if (now - listed.firstSeenAt < STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS) {
        continue;
      }
      try {
        await ctx.storage.delete(storageId);
      } catch (error) {
        // Stays listed, so a later run retries it.
        console.warn(`Failed to delete orphaned upload: ${storageId}`, error);
        continue;
      }
      for (const row of uploads) await ctx.db.delete("uploads", row._id);
      await forget(storageId);
      deleted++;
    }
    return deleted;
  },
});

/**
 * Orphaned-upload sweep orchestrator.
 *
 * Invariant: a file is deleted ONLY if two complete scans, at least
 * {@link STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS} apart, both found no reference to
 * it in any of {@link REFERENCE_TABLES}. Each table is paged to completion
 * through {@link findReferencesPage}. If any query throws, or a table needs
 * more than `maxPagesPerTable` pages, the error propagates BEFORE anything is
 * written, so nothing is listed or deleted.
 *
 * Remaining (accepted) window: on the second run, an EXISTING row edited after
 * its table was scanned to point at a file that has been unused for a day.
 * That needs a client to hold the id of such a file for that long and save it
 * within the seconds the scan takes. Registered uploads are protected for
 * {@link UPLOAD_EXPIRY_MS}, and after that a save onto the lot or ticket the
 * registry names is still seen.
 *
 * With nothing to check, no reference table is read.
 *
 * @param ctx - Any context able to run queries and mutations.
 * @param options - Optional page-size / page-count overrides.
 * @returns The number of candidates examined and files deleted.
 */
export async function runOrphanSweep(
  ctx: Pick<ActionCtx, "runQuery" | "runMutation">,
  options: SweepOptions = {}
): Promise<SweepResult> {
  const numItems =
    options.referencePageSize ?? STORAGE_SWEEP_REFERENCE_BATCH_SIZE;
  const maxPages =
    options.maxPagesPerTable ?? STORAGE_SWEEP_MAX_REFERENCE_PAGES;
  if (!Number.isInteger(numItems) || numItems < 1) {
    throw new Error("Orphan sweep: referencePageSize must be an integer >= 1.");
  }
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new Error("Orphan sweep: maxPagesPerTable must be an integer >= 1.");
  }
  // 60s margin so clock skew between the action and mutation runtimes can
  // never hide a row created at the very start of the scan.
  const scanStartedAt = Date.now() - 60_000;

  const {
    candidates,
    advance,
  }: { candidates: SweepCandidate[]; advance: WalkPosition[] } =
    await ctx.runQuery(internal.storageCleanup.listSweepCandidates, {});
  const keys = candidates.flatMap(keysOf);
  const found = new Set<string>();

  for (const table of keys.length > 0 ? REFERENCE_TABLES : []) {
    let cursor: string | null = null;
    let done = false;
    for (let pageCount = 0; pageCount < maxPages && !done; pageCount++) {
      const page: {
        found: string[];
        continueCursor: string;
        isDone: boolean;
      } = await ctx.runQuery(internal.storageCleanup.findReferencesPage, {
        table,
        cursor,
        numItems,
        keys,
      });
      for (const key of page.found) found.add(key);
      done = page.isDone;
      cursor = page.continueCursor;
    }
    if (!done) {
      throw new Error(
        `Orphan sweep aborted: could not finish scanning "${table}" within ${maxPages.toString()} pages; nothing deleted.`
      );
    }
  }

  const orphans: SweepCandidate[] = [];
  const referencedIds: Id<"_storage">[] = [];
  for (const candidate of candidates) {
    if (keysOf(candidate).some((key) => found.has(key))) {
      referencedIds.push(candidate.storageId);
    } else {
      orphans.push(candidate);
    }
  }

  let deleted = 0;
  let complete = true;
  for (let i = 0; i < candidates.length; i += APPLY_CHUNK_SIZE) {
    const count: number | null = await ctx.runMutation(
      internal.storageCleanup.applySweepResults,
      {
        orphans: orphans.slice(i, i + APPLY_CHUNK_SIZE),
        referencedIds: referencedIds.slice(i, i + APPLY_CHUNK_SIZE),
        scanStartedAt,
      }
    );
    if (count === null) complete = false;
    else deleted += count;
  }

  // A chunk that changed nothing must be offered again, so stay put.
  if (complete && advance.length > 0) {
    await ctx.runMutation(internal.storageCleanup.saveWalkPositions, {
      positions: advance,
    });
  }

  console.warn(
    `Orphaned-upload sweep: scanned ${candidates.length.toString()} file(s), deleted ${deleted.toString()}.`
  );
  return { scanned: candidates.length, deleted };
}

/**
 * Internal (ungated) action that runs the sweep once. The gated cron wrapper
 * lives in `cronJobs.ts`; the optional overrides exist for tests.
 */
export const sweepOrphanedUploads = internalAction({
  args: {
    referencePageSize: v.optional(v.number()),
    maxPagesPerTable: v.optional(v.number()),
  },
  returns: v.object({ scanned: v.number(), deleted: v.number() }),
  handler: async (ctx, args) => await runOrphanSweep(ctx, args),
});
