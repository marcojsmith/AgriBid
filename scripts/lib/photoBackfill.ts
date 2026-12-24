/**
 * The loop that gives lot photos their small versions, over the functions in
 * `convex/photoBackfill.ts`. Used by `scripts/backfill-photo-sizes.ts` and the
 * importer. Downloading, resizing and the deployment are passed in.
 */

/** Longest edge of each small version (matches the browser's upload). */
export const PHOTO_SIZE_EDGES = { thumb: 160, small: 320, large: 640 } as const;

/** The three versions of one photo, as image bytes. */
export type SizeBytes = Record<keyof typeof PHOTO_SIZE_EDGES, Uint8Array>;

/** How the script reaches the deployment. */
export interface Backend {
  /** Calls an internal query. */
  query: <T>(path: string, args: Record<string, unknown>) => Promise<T>;
  /** Calls an internal mutation. */
  mutation: <T>(path: string, args: Record<string, unknown>) => Promise<T>;
  /** Stores one WebP file and returns its storage id. */
  upload: (bytes: Uint8Array) => Promise<string>;
}

/** A lot as `photoBackfill:listPage` returns it. */
export interface LotPhotos {
  lotId: string;
  seedId?: string;
  photos: { ref: string; url: string }[];
  alreadySized: number;
  skipped: number;
  demo: boolean;
}

/** Counts printed at the end of a run. */
export interface BackfillTotals {
  lots: number;
  demoLots: number;
  photosAlreadySized: number;
  photosToDo: number;
  photosDone: number;
  photosSkipped: number;
  photosFailed: number;
  bytesAdded: number;
}

/** Lots read per page. */
const PAGE_SIZE = 20;

/** Photos in flight at once. */
const CONCURRENCY = 4;

/**
 * Runs `task` over `items` with at most `limit` in flight.
 *
 * @param items - Work items
 * @param limit - Concurrency
 * @param task - The async task
 * @returns Results in item order
 */
export async function pool<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await task(items[index], index);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

/**
 * Uploads one photo's versions, registering each as soon as it is stored, and
 * attaches them. When anything fails, the ones registered are removed; a file
 * that could not be registered is left to the orphan sweep.
 *
 * @param backend - The deployment
 * @param photo - What to attach
 * @param photo.lotId - The lot
 * @param photo.ref - The photo's ref
 * @param photo.sizes - The versions
 * @returns False when the lot no longer takes them
 * @throws Error when a call fails
 */
export async function attachPhotoSizes(
  backend: Backend,
  photo: { lotId: string; ref: string; sizes: SizeBytes }
): Promise<boolean> {
  const { lotId, ref, sizes } = photo;
  const registered: string[] = [];
  const discard = async (): Promise<void> => {
    if (registered.length === 0) return;
    await backend.mutation("photoBackfill:discard", {
      lotId,
      storageIds: registered,
    });
  };
  try {
    let groupRowId: string | undefined;
    const add = async (bytes: Uint8Array): Promise<string | null> => {
      const storageId = await backend.upload(bytes);
      const rowId = await backend.mutation<string | null>(
        "photoBackfill:addVersion",
        { lotId, ref, storageId, ...(groupRowId && { groupRowId }) }
      );
      if (rowId === null) return null;
      groupRowId ??= rowId;
      registered.push(storageId);
      return storageId;
    };
    const thumb = await add(sizes.thumb);
    const small = thumb && (await add(sizes.small));
    const large = small && (await add(sizes.large));
    if (!thumb || !small || !large) {
      await discard();
      return false;
    }
    const result = await backend.mutation<string>("photoBackfill:attach", {
      lotId,
      ref,
      sizes: { thumb, small, large },
    });
    return result === "attached";
  } catch (error) {
    // The first error is the one worth reporting. Versions that did reach the
    // lot are kept by the backend.
    await discard().catch(() => undefined);
    throw error;
  }
}

/**
 * Gives every lot photo without versions its three, one page of lots at a
 * time. A photo that fails is reported and the run goes on; running again
 * picks up what is left.
 *
 * @param options - How to run
 * @param options.backend - The deployment
 * @param options.download - Fetches a photo
 * @param options.makeSizes - Resizes it
 * @param options.apply - False only counts what there is to do
 * @param options.log - Where failures are reported
 * @param options.pageSize - Lots per page
 * @param options.concurrency - Photos in flight
 * @returns The totals
 */
export async function runBackfill(options: {
  backend: Backend;
  download: (url: string) => Promise<Uint8Array>;
  makeSizes: (photo: Uint8Array) => Promise<SizeBytes>;
  apply: boolean;
  log: (message: string) => void;
  pageSize?: number;
  concurrency?: number;
}): Promise<BackfillTotals> {
  const { backend, apply, log } = options;
  const totals: BackfillTotals = {
    lots: 0,
    demoLots: 0,
    photosAlreadySized: 0,
    photosToDo: 0,
    photosDone: 0,
    photosSkipped: 0,
    photosFailed: 0,
    bytesAdded: 0,
  };
  let cursor: string | null = null;
  for (;;) {
    const page: {
      lots: LotPhotos[];
      continueCursor: string;
      isDone: boolean;
    } = await backend.query("photoBackfill:listPage", {
      cursor,
      numItems: options.pageSize ?? PAGE_SIZE,
    });
    for (const lot of page.lots) {
      totals.lots++;
      if (lot.demo) totals.demoLots++;
      totals.photosAlreadySized += lot.alreadySized;
      totals.photosSkipped += lot.skipped;
      totals.photosToDo += lot.photos.length;
    }
    const work = page.lots.flatMap(({ lotId, photos }) =>
      photos.map((photo) => ({ lotId, ...photo }))
    );
    await pool(
      apply ? work : [],
      options.concurrency ?? CONCURRENCY,
      async ({ lotId, ref, url }) => {
        try {
          const sizes = await options.makeSizes(await options.download(url));
          if (await attachPhotoSizes(backend, { lotId, ref, sizes })) {
            totals.photosDone++;
            totals.bytesAdded +=
              sizes.thumb.length + sizes.small.length + sizes.large.length;
          } else {
            totals.photosSkipped++;
            log(`lot ${lotId} photo ${ref}: changed during the run, skipped`);
          }
        } catch (error) {
          totals.photosFailed++;
          log(
            `lot ${lotId} photo ${ref}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    );
    if (page.isDone) return totals;
    cursor = page.continueCursor;
  }
}

/**
 * Attaches the versions the importer made while it downloaded new photos, the
 * same way the backfill does. A photo that fails or is refused (its lot no
 * longer takes versions) is left for the backfill.
 *
 * @param backend - The deployment
 * @param seedIds - The lots just written
 * @param sizes - Versions by the photo's ref
 * @param log - Where failures and refusals are reported
 * @returns How many photos got versions, how many failed and how many were
 * refused
 */
export async function attachImportedSizes(
  backend: Backend,
  seedIds: string[],
  sizes: ReadonlyMap<string, SizeBytes>,
  log: (message: string) => void
): Promise<{ done: number; failed: number; refused: number }> {
  const lots = await backend.query<LotPhotos[]>("photoBackfill:listForSeeds", {
    seedIds,
  });
  const work = lots.flatMap(({ lotId, photos }) =>
    photos.flatMap(({ ref }) => {
      const made = sizes.get(ref);
      return made ? [{ lotId, ref, sizes: made }] : [];
    })
  );
  let done = 0;
  let failed = 0;
  let refused = 0;
  await pool(work, CONCURRENCY, async (photo) => {
    try {
      if (await attachPhotoSizes(backend, photo)) {
        done++;
      } else {
        refused++;
        log(`lot ${photo.lotId} photo ${photo.ref}: versions refused`);
      }
    } catch (error) {
      failed++;
      log(
        `lot ${photo.lotId} photo ${photo.ref}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  });
  return { done, failed, refused };
}
