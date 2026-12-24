/**
 * Imports the webuytractors.shop catalogue into a Convex deployment for the
 * demo. Run with bun:
 *
 *   bun scripts/import-wbt.ts <path-to-wbt-data.json>
 *   bun scripts/import-wbt.ts <path> --retire-old-demo          (dry run)
 *   bun scripts/import-wbt.ts <path> --retire-old-demo --apply  (deletes)
 *
 * Environment (never printed):
 *   CONVEX_URL        deployment URL (required; VITE_CONVEX_URL is ignored)
 *   CONVEX_ADMIN_KEY  that deployment's admin key
 *
 * It calls only `internal` functions in `convex/wbtImport.ts`, which are
 * reachable with the admin key and nothing else. It is idempotent: sales and
 * lots are keyed on `seedId`, and photos are only downloaded and uploaded for
 * lots that do not already have them. Each new photo also gets its small WebP
 * versions. See docs/runbooks/import-wbt.md.
 */
import { readFile } from "node:fs/promises";

import sharp from "sharp";

import {
  MAX_PHOTOS_PER_LOT,
  assignLotNumbers,
  buildLotInput,
  isEquipmentLot,
  lotSeedId,
  selectSales,
  usablePhotos,
  type LotInput,
  type RawData,
  type SelectedSale,
} from "../convex/lib/wbtImport.ts";

import {
  ConvexAdmin,
  downloadBytes,
  requireEnv,
  safeMessage,
} from "./lib/convexAdmin";
import { attachImportedSizes, pool, type SizeBytes } from "./lib/photoBackfill";
import { makePhotoSizes } from "./lib/photoSizes";

/** The longest edge of a stored photo (px). */
const MAX_EDGE_PX = 1600;

/** Lots per `upsertLots` call (the backend caps it at 10). */
const LOTS_PER_CALL = 10;

/** Photos downloaded and uploaded in parallel. */
const PHOTO_CONCURRENCY = 6;

/** Counts reported at the end. */
interface Stats {
  sales: number;
  lotsCreated: number;
  lotsUpdated: number;
  lotsSkippedNoPhoto: number;
  filteredOut: number;
  photosUploaded: number;
  photosFailed: number;
  photosSized: number;
  /** Photos imported without small versions: the backfill can add them. */
  sizesFailed: number;
  /** Versions the lot would not take; the backfill can retry. */
  sizesRefused: number;
  lotsWithExistingPhotos: number;
}

/**
 * Downloads a photo and resizes it to at most {@link MAX_EDGE_PX} px as JPEG.
 *
 * @param url - The photo URL
 * @returns The JPEG bytes
 */
async function fetchResized(url: string): Promise<Uint8Array> {
  return await sharp(await downloadBytes(url), { failOn: "none" })
    .rotate()
    .resize({
      width: MAX_EDGE_PX,
      height: MAX_EDGE_PX,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();
}

/**
 * Imports one sale: upserts it, uploads missing photos, upserts its lots.
 *
 * @param admin - The admin client
 * @param sale - The selected sale
 * @param existing - seedId -> stored photo count
 * @param stats - Counters to update
 */
async function importSale(
  admin: ConvexAdmin,
  sale: SelectedSale,
  existing: Map<string, number>,
  stats: Stats
): Promise<void> {
  const raws = sale.lots.filter(isEquipmentLot);
  stats.filteredOut += sale.lots.length - raws.length;
  const auctionId = await admin.mutation<string>("wbtImport:upsertSale", {
    seedId: sale.seedId,
    role: sale.role,
    closedOrder: sale.closedOrder,
    title: sale.title,
    description: sale.description,
  });
  stats.sales++;
  const numbers = assignLotNumbers(raws);
  const sizes = new Map<string, SizeBytes>();

  const inputs = await pool(raws, PHOTO_CONCURRENCY, async (raw, index) => {
    const seedId = lotSeedId(raw, sale.seedId);
    const urls = usablePhotos(raw).slice(0, MAX_PHOTOS_PER_LOT);
    const wanted = urls.length;
    const stored = existing.get(seedId) ?? 0;
    let photos: string[] = [];
    if (stored >= wanted && stored > 0) {
      stats.lotsWithExistingPhotos++;
    } else {
      for (const url of urls) {
        try {
          const photo = await fetchResized(url);
          const ref = await admin.uploadFile(photo, "image/jpeg");
          photos.push(ref);
          stats.photosUploaded++;
          try {
            sizes.set(ref, await makePhotoSizes(photo));
          } catch (error) {
            stats.sizesFailed++;
            console.warn(
              `  no small versions (${raw.title}): ${safeMessage(error)}`
            );
          }
        } catch (error) {
          stats.photosFailed++;
          console.warn(`  photo skipped (${raw.title}): ${safeMessage(error)}`);
        }
      }
      if (photos.length === 0 && stored === 0) {
        stats.lotsSkippedNoPhoto++;
        photos = [];
        return null;
      }
    }
    return buildLotInput(raw, sale, index, raws.length, numbers[index], photos);
  });

  const ready = inputs.filter((input): input is LotInput => input !== null);
  for (let i = 0; i < ready.length; i += LOTS_PER_CALL) {
    const chunk = ready.slice(i, i + LOTS_PER_CALL);
    const result = await admin.mutation<{ created: number; updated: number }>(
      "wbtImport:upsertLots",
      { auctionId, lots: chunk }
    );
    stats.lotsCreated += result.created;
    stats.lotsUpdated += result.updated;
    const sized = await attachImportedSizes(
      admin,
      chunk.map((lot) => lot.seedId),
      sizes,
      (message) => {
        console.warn(`  ${safeMessage(message)}`);
      }
    );
    stats.photosSized += sized.done;
    stats.sizesFailed += sized.failed;
    stats.sizesRefused += sized.refused;
  }
  console.log(
    `${sale.role} sale "${sale.title}": ${ready.length.toString()} lots`
  );
}

/** Entry point. */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const path = args.find((arg) => !arg.startsWith("--"));
  const retire = args.includes("--retire-old-demo");
  const apply = args.includes("--apply");
  // Required explicitly: bun auto-loads .env.local, whose VITE_CONVEX_URL is a
  // dev deployment and must never silently pair with a production admin key.
  const admin = new ConvexAdmin(
    requireEnv("CONVEX_URL"),
    requireEnv("CONVEX_ADMIN_KEY")
  );

  if (retire) {
    const report = await admin.mutation<{
      applied: boolean;
      rows: { kind: string; id: string; title: string; seedId?: string }[];
    }>("wbtImport:retireOldDemo", { apply });
    for (const row of report.rows) {
      console.log(
        `${report.applied ? "deleted" : "would delete"} ${row.kind}: ${row.title}${row.seedId ? ` [${row.seedId}]` : ""}`
      );
    }
    console.log(
      report.applied
        ? `Deleted ${report.rows.length.toString()} rows.`
        : `Dry run: ${report.rows.length.toString()} rows. Re-run with --apply to delete.`
    );
    return;
  }

  if (!path)
    throw new Error("Usage: bun scripts/import-wbt.ts <wbt-data.json>");
  const data = JSON.parse(await readFile(path, "utf8")) as RawData;
  const sales = selectSales(data);
  const stats: Stats = {
    sales: 0,
    lotsCreated: 0,
    lotsUpdated: 0,
    lotsSkippedNoPhoto: 0,
    filteredOut: 0,
    photosUploaded: 0,
    photosFailed: 0,
    photosSized: 0,
    sizesFailed: 0,
    sizesRefused: 0,
    lotsWithExistingPhotos: 0,
  };

  await admin.mutation<string>("wbtImport:ensureSeller", {});
  const rows = await admin.query<{ seedId: string; photoCount: number }[]>(
    "wbtImport:listImportedLots",
    {}
  );
  const existing = new Map(rows.map((row) => [row.seedId, row.photoCount]));

  for (const sale of sales) {
    await importSale(admin, sale, existing, stats);
  }
  await admin.mutation<null>("wbtImport:finalizeImport", {});
  console.log(JSON.stringify(stats, null, 2));
}

main().catch((error: unknown) => {
  console.error(safeMessage(error));
  process.exit(1);
});
